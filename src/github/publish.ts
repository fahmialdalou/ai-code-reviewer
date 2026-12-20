import type { Octokit } from '@octokit/rest';
import { atLeast, type Severity } from '../core/types.js';
import { COMMENT_MARKER, findingMarkdown, renderMarkdown } from '../report/markdown.js';
import type { ReviewResult } from '../review/pipeline.js';

export type PublishTarget = { owner: string; repo: string; pullNumber: number; headSha: string };

export type PublishOptions = { inlineMinSeverity: Severity; maxInlineComments: number };

/** The login that comments are posted as. The default GITHUB_TOKEN cannot call GET /user and posts as github-actions[bot]. */
export async function resolveLogin(octokit: Octokit): Promise<string> {
  try {
    return (await octokit.rest.users.getAuthenticated()).data.login;
  } catch {
    return 'github-actions[bot]';
  }
}

const findingMarker = (id: string) => `<!-- ai-code-reviewer:finding:${id} -->`;

/**
 * Posts (or updates) one summary comment and adds inline comments for new findings only, so
 * re-running on every push does not flood the pull request with duplicates. Markers are only
 * trusted on comments written by `login`: anyone can paste a marker into their own comment.
 */
export async function publishReview(
  octokit: Octokit,
  target: PublishTarget,
  result: ReviewResult,
  login: string,
  options: PublishOptions = { inlineMinSeverity: 'medium', maxInlineComments: 25 },
): Promise<{ summary: 'created' | 'updated'; inlineCreated: number }> {
  const { owner, repo, pullNumber, headSha } = target;
  const body = renderMarkdown(result);

  const comments = await octokit.paginate(octokit.rest.issues.listComments, {
    owner,
    repo,
    issue_number: pullNumber,
    per_page: 100,
  });
  const existing = comments.find((comment) => comment.user?.login === login && comment.body?.includes(COMMENT_MARKER));
  if (existing) await octokit.rest.issues.updateComment({ owner, repo, comment_id: existing.id, body });
  else await octokit.rest.issues.createComment({ owner, repo, issue_number: pullNumber, body });

  const reviewComments = await octokit.paginate(octokit.rest.pulls.listReviewComments, {
    owner,
    repo,
    pull_number: pullNumber,
    per_page: 100,
  });
  const alreadyPosted = new Set(
    reviewComments
      .filter((comment) => comment.user.login === login)
      .flatMap((comment) =>
        [...comment.body.matchAll(/<!-- ai-code-reviewer:finding:([a-f0-9]+) -->/g)].map((match) => match[1]),
      ),
  );

  const inline = result.findings
    .filter((finding) => atLeast(finding.severity, options.inlineMinSeverity) && !alreadyPosted.has(finding.id))
    .slice(0, options.maxInlineComments)
    .map((finding) => ({
      path: finding.path,
      line: finding.line,
      side: 'RIGHT' as const,
      body: `${findingMarkdown(finding)}\n\n${findingMarker(finding.id)}`,
    }));

  if (inline.length > 0) {
    await octokit.rest.pulls.createReview({
      owner,
      repo,
      pull_number: pullNumber,
      commit_id: headSha,
      event: 'COMMENT',
      comments: inline,
    });
  }
  return { summary: existing ? 'updated' : 'created', inlineCreated: inline.length };
}
