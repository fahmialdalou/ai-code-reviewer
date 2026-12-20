#!/usr/bin/env node
import { Octokit } from '@octokit/rest';
import { Command, InvalidArgumentError, Option } from 'commander';
import { ConfigError, loadConfig, type Config } from './core/config.js';
import { SEVERITIES } from './core/types.js';
import { exampleChangeSet, listExamples } from './examples.js';
import { publishReview, resolveLogin } from './github/publish.js';
import { ProviderError } from './llm/providers/http.js';
import { renderTerminal } from './report/terminal.js';
import { FORMATS, writeReports, type Format } from './report/write.js';
import { PrivacyError } from './review/pipeline.js';
import { RULES } from './rules/rules.js';
import { runReview } from './run.js';
import { githubChangeSet } from './sources/github.js';
import { localChangeSet } from './sources/git.js';

const PROVIDERS = ['none', 'mock', 'openai', 'anthropic', 'gemini'] as const;

type CommonOptions = {
  config?: string;
  provider?: Config['llm']['provider'];
  out: string;
  format: Format[];
  failOn?: Config['failOn'];
};

const parseFormats = (value: string): Format[] => {
  const formats = value.split(',').map((item) => item.trim());
  for (const format of formats) {
    if (!(FORMATS as readonly string[]).includes(format))
      throw new InvalidArgumentError(`Unknown format "${format}". Use ${FORMATS.join(', ')}.`);
  }
  return formats as Format[];
};

const withCommon = (command: Command) =>
  command
    .option('-c, --config <path>', 'config file (default: .ai-review.yml if present)')
    .addOption(new Option('-p, --provider <name>', 'override the configured provider').choices(PROVIDERS))
    .option('-o, --out <dir>', 'directory for reports', 'review-output')
    .option('-f, --format <list>', `comma-separated report formats (${FORMATS.join(', ')})`, parseFormats, [
      'html',
      'md',
      'json',
    ] as Format[])
    .addOption(
      new Option('--fail-on <severity>', 'exit with code 1 when a finding reaches this severity').choices([
        ...SEVERITIES,
        'never',
      ]),
    );

async function resolveConfig(options: CommonOptions): Promise<Config> {
  const config = await loadConfig(options.config);
  if (options.provider) config.llm.provider = options.provider;
  if (options.failOn) config.failOn = options.failOn;
  return config;
}

const program = new Command()
  .name('ai-review')
  .description('Pull request review: deterministic AST rules plus grounded, injection-resistant model analysis.')
  .version('0.1.0');

withCommon(program.command('demo').description('review the bundled example pull requests offline')).action(
  async (options: CommonOptions) => {
    const config = await resolveConfig({ ...options, provider: options.provider ?? 'mock' });
    for (const name of await listExamples()) {
      const changeSet = await exampleChangeSet(name);
      const result = await runReview(changeSet, { config });
      console.log(renderTerminal(result));
      const written = await writeReports(result, changeSet, options.out, options.format, name);
      console.log(`reports: ${written.join(', ')}\n`);
    }
  },
);

withCommon(
  program
    .command('local')
    .description('review local changes against a base branch')
    .option('-b, --base <ref>', 'base ref', 'main')
    .option('--head <ref>', 'head ref (default: working tree)'),
).action(async (options: CommonOptions & { base: string; head?: string }) => {
  const config = await resolveConfig(options);
  const changeSet = await localChangeSet({ cwd: process.cwd(), base: options.base, head: options.head });
  const result = await runReview(changeSet, { config });
  console.log(renderTerminal(result));
  console.log(`reports: ${(await writeReports(result, changeSet, options.out, options.format)).join(', ')}`);
  process.exitCode = result.verdict === 'fail' ? 1 : 0;
});

withCommon(
  program
    .command('github')
    .description('review a GitHub pull request (dry run unless --publish)')
    .requiredOption('-r, --repo <owner/name>', 'repository')
    .requiredOption('--pr <number>', 'pull request number', (value) => {
      const number = Number(value);
      if (!Number.isInteger(number) || number <= 0) throw new InvalidArgumentError('Must be a positive integer.');
      return number;
    })
    .option('--publish', 'post the summary and inline comments to the pull request', false),
).action(async (options: CommonOptions & { repo: string; pr: number; publish: boolean }) => {
  const [owner, repo] = options.repo.split('/');
  if (!owner || !repo) throw new InvalidArgumentError('--repo must be owner/name');
  const token = process.env['GITHUB_TOKEN'] ?? process.env['GH_TOKEN'];
  if (!token) throw new ConfigError('Set GITHUB_TOKEN (read access; pull-requests: write only for --publish).');
  const config = await resolveConfig(options);
  const octokit = new Octokit({ auth: token, userAgent: 'ai-code-reviewer' });
  const changeSet = await githubChangeSet(octokit, { owner, repo, pullNumber: options.pr });
  const result = await runReview(changeSet, { config });
  console.log(renderTerminal(result));
  console.log(`reports: ${(await writeReports(result, changeSet, options.out, options.format)).join(', ')}`);
  if (options.publish) {
    const published = await publishReview(
      octokit,
      { owner, repo, pullNumber: options.pr, headSha: changeSet.headSha },
      result,
      await resolveLogin(octokit),
    );
    console.log(`published: summary ${published.summary}, ${String(published.inlineCreated)} inline comment(s)`);
  } else {
    console.log('dry run: nothing was posted (use --publish to comment on the pull request)');
  }
  process.exitCode = result.verdict === 'fail' ? 1 : 0;
});

program
  .command('rules')
  .description('list the built-in AST rules')
  .action(() => {
    for (const rule of RULES)
      console.log(`${rule.id.padEnd(24)} ${rule.severity.padEnd(9)} ${rule.category.padEnd(16)} ${rule.description}`);
  });

try {
  await program.parseAsync();
} catch (error) {
  const known =
    error instanceof ConfigError ||
    error instanceof PrivacyError ||
    error instanceof ProviderError ||
    error instanceof InvalidArgumentError;
  console.error(`ai-review: ${error instanceof Error ? error.message : String(error)}`);
  if (!known && error instanceof Error && error.stack) console.error(error.stack);
  process.exitCode = 2;
}
