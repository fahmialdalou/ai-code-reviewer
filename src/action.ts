import { appendFile, readFile } from 'node:fs/promises';
import { Octokit } from '@octokit/rest';
import { z } from 'zod';
import { CONFIG_FILES, ConfigError, defaultConfig, parseConfigText, type Config } from './core/config.js';
import { SEVERITIES } from './core/types.js';
import { publishReview, resolveLogin } from './github/publish.js';
import { renderMarkdown } from './report/markdown.js';
import { writeReports } from './report/write.js';
import { runReview } from './run.js';
import { githubChangeSet } from './sources/github.js';

const PROVIDERS = ['none', 'mock', 'openai', 'anthropic', 'gemini'] as const;

/** Every input is validated: a typo such as `fail-on: hgih` must fail the job, not silently disable the gate. */
const inputsSchema = z.object({
  githubToken: z.string().min(1, 'github-token is required'),
  provider: z.enum(PROVIDERS).optional(),
  config: z.string().optional(),
  failOn: z.enum([...SEVERITIES, 'never']).optional(),
  publish: z.enum(['true', 'false']).transform((value) => value === 'true'),
  inlineMinSeverity: z.enum(SEVERITIES),
  maxInlineComments: z.coerce.number().int().min(0).max(100),
  outputDir: z.string().min(1),
});

const eventSchema = z.object({
  pull_request: z
    .object({
      number: z.number().int().positive(),
      base: z.object({ sha: z.string().min(7), repo: z.object({ full_name: z.string() }) }),
      head: z.object({ repo: z.object({ full_name: z.string() }).nullable() }),
    })
    .optional(),
});

const raw = (name: string): string | undefined => {
  const value = process.env[`INPUT_${name.toUpperCase().replace(/ /g, '_')}`]?.trim();
  return value === '' ? undefined : value;
};

function readInputs(): z.infer<typeof inputsSchema> {
  const parsed = inputsSchema.safeParse({
    githubToken: raw('github-token') ?? '',
    provider: raw('provider'),
    config: raw('config'),
    failOn: raw('fail-on'),
    publish: raw('publish') ?? 'false',
    inlineMinSeverity: raw('inline-min-severity') ?? 'medium',
    maxInlineComments: raw('max-inline-comments') ?? '25',
    outputDir: raw('output-dir') ?? 'ai-review-output',
  });
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
    throw new ConfigError(`Invalid action inputs: ${issues}`);
  }
  return parsed.data;
}

/**
 * Reads the config from the pull request's base commit, also for an explicit `config` path. The
 * checked-out workspace contains the pull request's own changes, so trusting it would let a pull
 * request relax its own check or add instructions to the system prompt.
 */
async function baseConfig(octokit: Octokit, owner: string, repo: string, ref: string, path?: string): Promise<Config> {
  for (const candidate of path ? [path] : CONFIG_FILES) {
    try {
      const response = await octokit.rest.repos.getContent({
        owner,
        repo,
        path: candidate,
        ref,
        mediaType: { format: 'raw' },
      });
      if (typeof response.data === 'string') return parseConfigText(response.data, `${candidate}@${ref.slice(0, 7)}`);
    } catch (error) {
      const notFound = error instanceof Error && 'status' in error && error.status === 404;
      if (notFound && !path) continue;
      if (notFound)
        throw new ConfigError(`Config file ${candidate} does not exist on the base commit ${ref.slice(0, 7)}.`);
      throw error;
    }
  }
  return defaultConfig();
}

async function setOutput(name: string, value: string): Promise<void> {
  const file = process.env['GITHUB_OUTPUT'];
  if (file) await appendFile(file, `${name}=${value}\n`);
}

async function main(): Promise<void> {
  const inputs = readInputs();
  const repository = process.env['GITHUB_REPOSITORY'] ?? '';
  const eventPath = process.env['GITHUB_EVENT_PATH'];
  const [owner, repo] = repository.split('/');
  if (!owner || !repo || !eventPath) throw new Error('Missing GITHUB_REPOSITORY or GITHUB_EVENT_PATH.');

  const pull = eventSchema.parse(JSON.parse(await readFile(eventPath, 'utf8'))).pull_request;
  if (!pull) {
    console.log('Not a pull_request event; nothing to review.');
    return;
  }

  const octokit = new Octokit({
    auth: inputs.githubToken,
    userAgent: 'ai-code-reviewer-action',
    baseUrl: process.env['GITHUB_API_URL'] ?? 'https://api.github.com',
  });
  const config = await baseConfig(octokit, owner, repo, pull.base.sha, inputs.config);
  if (inputs.provider) config.llm.provider = inputs.provider;
  if (inputs.failOn) config.failOn = inputs.failOn;

  const changeSet = await githubChangeSet(octokit, { owner, repo, pullNumber: pull.number });
  // Pull requests from forks do not receive secrets; review them with rules only instead of failing.
  const result = await runReview(changeSet, { config, fallbackWithoutKey: true });

  // A fork's token is read-only, so publishing would fail with 403. Report in the job summary instead.
  const fromFork = pull.head.repo?.full_name !== pull.base.repo.full_name;
  if (inputs.publish && fromFork) {
    result.notices.unshift('Pull request from a fork: comments were not posted because the token is read-only.');
  }

  await writeReports(result, changeSet, inputs.outputDir, ['html', 'md', 'json']);
  const summaryFile = process.env['GITHUB_STEP_SUMMARY'];
  if (summaryFile) await appendFile(summaryFile, `${renderMarkdown(result)}\n`);

  if (inputs.publish && !fromFork) {
    try {
      const login = await resolveLogin(octokit);
      const published = await publishReview(
        octokit,
        { owner, repo, pullNumber: pull.number, headSha: changeSet.headSha },
        result,
        login,
        { inlineMinSeverity: inputs.inlineMinSeverity, maxInlineComments: inputs.maxInlineComments },
      );
      console.log(`Published summary (${published.summary}) and ${String(published.inlineCreated)} inline comment(s).`);
    } catch (error) {
      // The review itself succeeded; a missing permission should not hide the verdict.
      console.log(`::warning::Could not publish comments: ${error instanceof Error ? error.message : String(error)}`);
    }
  } else if (!inputs.publish) {
    console.log('publish is false: results are in the job summary and the report artifact only.');
  }

  await setOutput('verdict', result.verdict);
  await setOutput('findings', String(result.findings.length));
  if (result.verdict === 'fail') {
    console.log(`::error::Findings at or above "${config.failOn}". See the job summary.`);
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.log(`::error::${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
});
