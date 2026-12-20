import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';

const exec = promisify(execFile);
const out = mkdtempSync(join(tmpdir(), 'ai-review-cli-'));
const tsx = join(process.cwd(), 'node_modules/.bin/tsx');
const run = (args: string[]) =>
  exec(tsx, ['src/cli.ts', ...args], { cwd: process.cwd() }).then(
    (result) => ({ code: 0, ...result }),
    (error: unknown) => ({
      code: (error as { code: number }).code,
      stdout: (error as { stdout: string }).stdout,
      stderr: (error as { stderr: string }).stderr,
    }),
  );

afterAll(() => rmSync(out, { recursive: true, force: true }));

describe('cli', () => {
  it('runs the offline demo and writes every report format', async () => {
    const result = await run(['demo', '--out', out]);
    expect(result.code).toBe(0);
    expect(readdirSync(out).sort()).toEqual(
      ['bulk-refunds', 'csv-import', 'product-description'].flatMap((name) => [
        `${name}.html`,
        `${name}.json`,
        `${name}.md`,
      ]),
    );
    const json = JSON.parse(readFileSync(join(out, 'bulk-refunds.json'), 'utf8')) as {
      findings: Array<{ ruleId: string }>;
    };
    expect(json.findings.map((finding) => finding.ruleId)).toContain('sql-interpolation');
  }, 60_000);

  it('lists rules', async () => {
    const result = await run(['rules']);
    expect(result.stdout).toContain('sql-interpolation');
  });

  it('exits with 2 and a clear message on invalid config', async () => {
    const result = await run(['demo', '--config', 'does-not-exist.yml', '--out', out]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('Cannot read config file does-not-exist.yml');
  });

  it('refuses to send code to an external provider without permission', async () => {
    const result = await exec(tsx, ['src/cli.ts', 'demo', '--provider', 'anthropic', '--out', out], {
      env: { ...process.env, ANTHROPIC_API_KEY: 'test-key-not-used' },
    }).catch((error: unknown) => error);
    expect((result as { code: number }).code).toBe(2);
    expect((result as { stderr: string }).stderr).toContain('allowExternalProviders');
  });
});
