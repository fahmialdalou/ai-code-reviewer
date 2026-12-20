import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultConfig } from '../../src/core/config.js';
import { review } from '../../src/review/pipeline.js';
import { localChangeSet } from '../../src/sources/git.js';

const repo = mkdtempSync(join(tmpdir(), 'ai-review-git-'));
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' }).toString();

beforeAll(() => {
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  mkdirSync(join(repo, 'src'));
  writeFileSync(
    join(repo, 'src/orders.ts'),
    'export function total(items: number[]) {\n  return items.reduce((a, b) => a + b, 0);\n}\n',
  );
  writeFileSync(join(repo, 'src/old.ts'), 'export const old = 1;\n');
  git('add', '.');
  git('commit', '-q', '-m', 'initial');
  git('checkout', '-q', '-b', 'feature');
  writeFileSync(
    join(repo, 'src/orders.ts'),
    'export function total(items: number[]) {\n  return items.reduce((a, b) => a + b, 0);\n}\n\nexport function parse(raw: string) {\n  return JSON.parse(raw);\n}\n',
  );
  git('rm', '-q', 'src/old.ts');
  git('commit', '-q', '-am', 'Add order parsing');
});

afterAll(() => rmSync(repo, { recursive: true, force: true }));

describe('local git source', () => {
  it('reviews a branch against its merge base using committed content', async () => {
    const set = await localChangeSet({ cwd: repo, base: 'main', head: 'feature' });
    expect(set.title).toBe('Add order parsing');
    expect(set.files.map((file) => [file.path, file.status])).toEqual([
      ['src/old.ts', 'deleted'],
      ['src/orders.ts', 'modified'],
    ]);

    const result = await review(set, { config: defaultConfig() });
    expect(result.findings.map((finding) => `${finding.ruleId}@${String(finding.line)}`)).toEqual([
      'unguarded-json-parse@6',
    ]);
    expect(result.excluded).toEqual([{ path: 'src/old.ts', reason: 'deleted' }]);
  });

  it('reviews uncommitted working tree changes', async () => {
    git('checkout', '-q', 'main');
    writeFileSync(
      join(repo, 'src/orders.ts'),
      'export async function load(ids: string[]) {\n  ids.forEach(async (id) => fetchOrder(id));\n}\n',
    );
    const set = await localChangeSet({ cwd: repo, base: 'main' });
    const result = await review(set, { config: defaultConfig() });
    expect(result.findings.map((finding) => finding.ruleId)).toEqual(['async-foreach']);
    git('checkout', '-q', '--', '.');
  });

  it('includes untracked files and paths with spaces or non-ASCII characters', async () => {
    writeFileSync(join(repo, 'src/new file.ts'), 'export const parse = (raw: string) => JSON.parse(raw);\n');
    writeFileSync(join(repo, 'src/café.ts'), 'export const x: any = 1;\n');
    const set = await localChangeSet({ cwd: repo, base: 'main' });
    expect(set.files.map((file) => [file.path, file.status, file.content !== undefined]).sort()).toEqual([
      ['src/café.ts', 'added', true],
      ['src/new file.ts', 'added', true],
    ]);
    const result = await review(set, { config: defaultConfig() });
    expect(result.findings.map((finding) => `${finding.path}:${finding.ruleId}`).sort()).toEqual([
      'src/café.ts:explicit-any',
      'src/new file.ts:unguarded-json-parse',
    ]);
    rmSync(join(repo, 'src/new file.ts'));
    rmSync(join(repo, 'src/café.ts'));
  });
});
