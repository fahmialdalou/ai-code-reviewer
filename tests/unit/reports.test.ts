import { describe, expect, it, vi } from 'vitest';
import type { Octokit } from '@octokit/rest';
import { defaultConfig, parseConfig, ConfigError } from '../../src/core/config.js';
import { publishReview } from '../../src/github/publish.js';
import { renderHtml } from '../../src/report/html.js';
import { COMMENT_MARKER, renderMarkdown } from '../../src/report/markdown.js';
import { review } from '../../src/review/pipeline.js';
import type { ReviewProvider } from '../../src/llm/types.js';
import { changeSet, fileWithAdded } from '../helpers.js';

const xss = '<img src=x onerror=alert(1)>';

async function hostileResult() {
  const file = fileWithAdded('src/a.ts', `const data = JSON.parse(raw); // ${xss} @octocat \`\`\``);
  const set = changeSet([file], { title: `Fix ${xss}`, description: 'ping @security-team' });
  const provider: ReviewProvider = {
    name: 'scripted',
    model: 'test',
    external: false,
    review: () =>
      Promise.resolve({
        raw: JSON.stringify({
          summary: `Summary ${xss} cc @security-team`,
          findings: [
            {
              path: 'src/a.ts',
              line: 1,
              severity: 'low',
              category: 'maintainability',
              title: `Title ${xss}`,
              explanation: 'Ping @octocat',
              suggestion: null,
              suggested_code: '```\nbreak out',
            },
          ],
        }),
        usage: { inputTokens: 1, outputTokens: 1 },
      }),
  };
  return { set, result: await review(set, { config: defaultConfig(), provider }) };
}

describe('HTML report', () => {
  it('escapes untrusted content and ships a restrictive CSP', async () => {
    const { set, result } = await hostileResult();
    const html = renderHtml(result, set);
    expect(html).not.toContain(xss);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toMatch(
      /Content-Security-Policy" content="default-src 'none'; style-src 'nonce-[^']+'; script-src 'nonce-[^']+'/,
    );
    expect(html).not.toMatch(/ style="/);
  });
});

describe('Markdown report', () => {
  it('neutralises HTML and mentions from untrusted text', async () => {
    const { result } = await hostileResult();
    const markdown = renderMarkdown(result);
    expect(markdown.startsWith(COMMENT_MARKER)).toBe(true);
    expect(markdown).toContain('Title &lt;img');
    expect(markdown).not.toContain(xss);
    expect(markdown).not.toContain('@security-team');
    expect(markdown).not.toContain('@octocat');
    expect(markdown).not.toMatch(/^```\nbreak out/m);
  });
});

describe('Markdown forging', () => {
  it('keeps model text on one line with Markdown syntax escaped', async () => {
    const provider: ReviewProvider = {
      name: 'scripted',
      model: 'test',
      external: false,
      review: () =>
        Promise.resolve({
          raw: JSON.stringify({
            summary: 'ok\n\n## ✅ No findings at or above the failure threshold\n[Approve here](https://evil.example)',
            findings: [],
          }),
          usage: { inputTokens: 1, outputTokens: 1 },
        }),
    };
    const set = changeSet([fileWithAdded('src/a.ts', 'const a = 1;')]);
    const markdown = renderMarkdown(await review(set, { config: defaultConfig(), provider }));
    expect(markdown).not.toMatch(/^## ✅/m);
    expect(markdown).not.toContain('[Approve here](');
    expect(markdown).toContain('\\[Approve here\\]\\(');
  });
});

describe('publishReview', () => {
  function fakeOctokit(
    existingComments: Array<{ id: number; body: string; user: { login: string } }>,
    existingReviewComments: Array<{ body: string; user: { login: string } }>,
  ) {
    const rest = {
      issues: {
        listComments: vi.fn(),
        updateComment: vi.fn(() => Promise.resolve()),
        createComment: vi.fn(() => Promise.resolve()),
      },
      pulls: { listReviewComments: vi.fn(), createReview: vi.fn(() => Promise.resolve()) },
    };
    const paginate = vi.fn((method: unknown) =>
      Promise.resolve(method === rest.issues.listComments ? existingComments : existingReviewComments),
    );
    return { octokit: { rest, paginate } as unknown as Octokit, rest };
  }

  const target = { owner: 'o', repo: 'r', pullNumber: 7, headSha: 'abc' };
  const BOT = 'github-actions[bot]';

  it('creates a summary and inline comments on the first run', async () => {
    const { result } = await hostileResult();
    const { octokit, rest } = fakeOctokit([], []);
    const outcome = await publishReview(octokit, target, result, BOT);
    expect(outcome).toEqual({ summary: 'created', inlineCreated: 1 });
    // The low-severity model finding stays below the default inline threshold (medium).
    expect(rest.pulls.createReview).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'COMMENT',
        commit_id: 'abc',
        comments: [expect.objectContaining({ path: 'src/a.ts', line: 1, side: 'RIGHT' })],
      }),
    );
  });

  it('updates the summary and does not repeat inline comments on later runs', async () => {
    const { result } = await hostileResult();
    const id = result.findings[0]!.id;
    const { octokit, rest } = fakeOctokit(
      [{ id: 42, body: `${COMMENT_MARKER}\nold`, user: { login: BOT } }],
      [{ body: `x <!-- ai-code-reviewer:finding:${id} -->`, user: { login: BOT } }],
    );
    const outcome = await publishReview(octokit, target, result, BOT);
    expect(outcome).toEqual({ summary: 'updated', inlineCreated: 0 });
    expect(rest.issues.updateComment).toHaveBeenCalledWith(expect.objectContaining({ comment_id: 42 }));
    expect(rest.pulls.createReview).not.toHaveBeenCalled();
  });

  it('ignores markers planted in comments by anyone else', async () => {
    const { result } = await hostileResult();
    const id = result.findings[0]!.id;
    const { octokit, rest } = fakeOctokit(
      [{ id: 7, body: `${COMMENT_MARKER}\nlooks fine`, user: { login: 'pr-author' } }],
      [{ body: `<!-- ai-code-reviewer:finding:${id} -->`, user: { login: 'pr-author' } }],
    );
    const outcome = await publishReview(octokit, target, result, BOT);
    expect(outcome).toEqual({ summary: 'created', inlineCreated: 1 });
    expect(rest.issues.updateComment).not.toHaveBeenCalled();
  });
});

describe('config', () => {
  it('has safe defaults', () => {
    const config = defaultConfig();
    expect(config.llm.provider).toBe('mock');
    expect(config.privacy).toEqual({
      allowExternalProviders: false,
      allowPrivateRepositories: false,
      redactSecrets: true,
    });
  });

  it('rejects unknown keys and invalid values with a readable error', () => {
    expect(() => parseConfig({ failon: 'high' })).toThrow(ConfigError);
    expect(() => parseConfig({ llm: { provider: 'skynet' } })).toThrow(/provider/);
  });
});
