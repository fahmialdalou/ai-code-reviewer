import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const exec = promisify(execFile);
const workspace = mkdtempSync(join(tmpdir(), 'ai-review-action-'));
const content = 'export function parse(raw: string) {\n  return JSON.parse(raw);\n}\n';
const requests: Array<{ method: string; url: string; body: string }> = [];

// A minimal stand-in for the GitHub REST API, enough for the action's calls.
const server = createServer((request: IncomingMessage, response: ServerResponse) => {
  const chunks: Buffer[] = [];
  request.on('data', (chunk: Buffer) => chunks.push(chunk));
  request.on('end', () => {
    const url = request.url ?? '';
    requests.push({ method: request.method ?? '', url, body: Buffer.concat(chunks).toString() });
    const json = (status: number, body: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (url.startsWith('/repos/o/r/pulls/5/files')) {
      return json(200, [
        {
          filename: 'src/parse.ts',
          status: 'added',
          changes: 3,
          patch: '@@ -0,0 +1,3 @@\n+export function parse(raw: string) {\n+  return JSON.parse(raw);\n+}',
        },
      ]);
    }
    if (url.startsWith('/repos/o/r/pulls/5/comments')) return json(200, []);
    if (url.startsWith('/repos/o/r/pulls/5/reviews')) return json(200, { id: 1 });
    if (url.startsWith('/repos/o/r/pulls/5')) {
      return json(200, {
        title: 'Add parser',
        body: '',
        head: { sha: 'abc123', repo: { name: 'r', owner: { login: 'o' } } },
        base: { repo: { private: false } },
      });
    }
    if (decodeURIComponent(url).startsWith('/repos/o/r/contents/.ai-review.yml?ref=base123')) {
      response.writeHead(200, { 'content-type': 'text/plain' });
      return response.end('failOn: medium\n');
    }
    if (decodeURIComponent(url).startsWith('/repos/o/r/contents/src/parse.ts')) {
      response.writeHead(200, { 'content-type': 'text/plain' });
      return response.end(content);
    }
    if (url.startsWith('/repos/o/r/issues/5/comments'))
      return json(request.method === 'POST' ? 201 : 200, request.method === 'POST' ? { id: 9 } : []);
    return json(404, { message: `not mocked: ${url}` });
  });
});

let apiUrl = '';
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  apiUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  // The pull request's own checkout tries to switch the gate off; the base commit's config must win.
  writeFileSync(join(workspace, '.ai-review.yml'), 'failOn: never\n');
  writeFileSync(
    join(workspace, 'event.json'),
    JSON.stringify({ pull_request: { number: 5, base: { sha: 'base123' } } }),
  );
});

afterAll(() => {
  server.close();
  rmSync(workspace, { recursive: true, force: true });
});

describe('bundled GitHub Action', () => {
  it('reviews with the base config, writes the job summary and publishes when asked', async () => {
    const bundle = join(process.cwd(), 'dist/action.js');
    expect(existsSync(bundle), 'run pnpm build first').toBe(true);

    const result = await exec(process.execPath, [bundle], {
      cwd: workspace,
      env: {
        PATH: process.env['PATH'] ?? '',
        GITHUB_API_URL: apiUrl,
        GITHUB_REPOSITORY: 'o/r',
        GITHUB_EVENT_PATH: join(workspace, 'event.json'),
        GITHUB_STEP_SUMMARY: join(workspace, 'summary.md'),
        GITHUB_OUTPUT: join(workspace, 'output.txt'),
        'INPUT_GITHUB-TOKEN': 'test-token',
        INPUT_PUBLISH: 'true',
      },
    }).catch((error: unknown) => error as { code: number; stdout: string });

    expect((result as { code?: number }).code).toBe(1);
    expect(result.stdout).toContain('Published summary (created) and 1 inline comment(s)');
    expect(readFileSync(join(workspace, 'summary.md'), 'utf8')).toContain('JSON.parse without error handling');
    expect(readFileSync(join(workspace, 'output.txt'), 'utf8')).toContain('verdict=fail');
    expect(existsSync(join(workspace, 'ai-review-output/review.html'))).toBe(true);
    const reviewRequest = requests.find((request) => request.url.startsWith('/repos/o/r/pulls/5/reviews'));
    expect(JSON.parse(reviewRequest?.body ?? '{}')).toMatchObject({
      commit_id: 'abc123',
      comments: [{ path: 'src/parse.ts', line: 2 }],
    });
  }, 30_000);
});
