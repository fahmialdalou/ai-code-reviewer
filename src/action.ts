import { appendFile, readFile } from 'node:fs/promises';
import { Octokit } from '@octokit/rest';
import type { Octokit as OctokitType } from '@octokit/rest';
import { CONFIG_FILES, defaultConfig, loadConfig, parseConfigText, type Config } from './core/config.js';
import { SEVERITIES, type Severity } from './core/types.js';
import { publishReview } from './github/publish.js';
import { renderMarkdown } from './report/markdown.js';
import { writeReports } from './report/write.js';
import { runReview } from './run.js';
import { githubChangeSet } from './sources/github.js';

/**
 * Reads the config from the pull request's base commit. The checked-out workspace contains the
 * pull request's own changes, so trusting it would let a pull request relax its own check.
 */
async function baseConfig(octokit: OctokitType, owner: string, repo: string, ref: string): Promise<Config> {
  for (const path of CONFIG_FILES) {
    try {
      const response = await octokit.rest.repos.getContent({ owner, repo, path, ref, mediaType: { format: 'raw' } });
      if (typeof response.data === 'string') return parseConfigText(response.data, `${path}@${ref.slice(0, 7)}`);
    } catch (error) {
      if (error instanceof Error && 'status' in error && error.status === 404) continue;
      throw error;
    }
  }
  return defaultConfig();
}

const input = (name: string, fallback = ''): string =>
  process.env[`INPUT_${name.toUpperCase().replace(/ /g, '_')}`]?.trim() || fallback;

async function setOutput(name: string, value: string): Promise<void> {
  const file = process.env['GITHUB_OUTPUT'];
  if (file) await appendFile(file, `${name}=${value}\n`);
}

async function main(): Promise<void> {
  const token = input('github-token');
  const repository = process.env['GITHUB_REPOSITORY'] ?? '';
  const eventPath = process.env['GITHUB_EVENT_PATH'];
  const [owner, repo] = repository.split('/');
  if (!token || !owner || !repo || !eventPath)
    throw new Error('Missing github-token, GITHUB_REPOSITORY or GITHUB_EVENT_PATH.');

  const event = JSON.parse(await readFile(eventPath, 'utf8')) as {
    pull_request?: { number?: number; base?: { sha?: string } };
  };
  const pullNumber = event.pull_request?.number;
  if (!pullNumber) {
    console.log('Not a pull_request event; nothing to review.');
    return;
  }

  const octokit = new Octokit({
    auth: token,
    userAgent: 'ai-code-reviewer-action',
    baseUrl: process.env['GITHUB_API_URL'] ?? 'https://api.github.com',
  });
  const baseSha = event.pull_request?.base?.sha;
  const configPath = input('config');
  // An explicit path is the workflow author's choice; otherwise trust only the base commit.
  const config =
    configPath || !baseSha
      ? await loadConfig(configPath || undefined)
      : await baseConfig(octokit, owner, repo, baseSha);
  const provider = input('provider');
  if (provider) config.llm.provider = provider as typeof config.llm.provider;
  const failOn = input('fail-on');
  if (failOn) config.failOn = failOn as typeof config.failOn;

  const changeSet = await githubChangeSet(octokit, { owner, repo, pullNumber });
  // Pull requests from forks do not receive secrets; review them with rules only instead of failing.
  const result = await runReview(changeSet, { config, fallbackWithoutKey: true });

  await writeReports(result, changeSet, input('output-dir', 'ai-review-output'), ['html', 'md', 'json']);
  const summaryFile = process.env['GITHUB_STEP_SUMMARY'];
  if (summaryFile) await appendFile(summaryFile, `${renderMarkdown(result)}\n`);

  if (input('publish', 'false') === 'true') {
    const inlineMin = input('inline-min-severity', 'medium') as Severity;
    if (!SEVERITIES.includes(inlineMin)) throw new Error(`inline-min-severity must be one of ${SEVERITIES.join(', ')}`);
    const published = await publishReview(octokit, { owner, repo, pullNumber, headSha: changeSet.headSha }, result, {
      inlineMinSeverity: inlineMin,
      maxInlineComments: Number(input('max-inline-comments', '25')),
    });
    console.log(`Published summary (${published.summary}) and ${String(published.inlineCreated)} inline comment(s).`);
  } else {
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
