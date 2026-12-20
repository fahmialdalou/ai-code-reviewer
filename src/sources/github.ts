import type { Octokit } from '@octokit/rest';
import { parseHunks } from '../diff/parse.js';
import type { ChangeSet, ChangedFile, FileStatus } from '../diff/types.js';
import { scriptKind } from '../rules/engine.js';

const STATUS: Record<string, FileStatus> = {
  added: 'added',
  removed: 'deleted',
  modified: 'modified',
  renamed: 'renamed',
  changed: 'modified',
  copied: 'added',
  unchanged: 'modified',
};

const MAX_CONTENT_FETCHES = 60;

export async function githubChangeSet(
  octokit: Octokit,
  target: { owner: string; repo: string; pullNumber: number },
): Promise<ChangeSet & { headSha: string }> {
  const { owner, repo, pullNumber } = target;
  const { data: pull } = await octokit.rest.pulls.get({ owner, repo, pull_number: pullNumber });
  const listed = await octokit.paginate(octokit.rest.pulls.listFiles, {
    owner,
    repo,
    pull_number: pullNumber,
    per_page: 100,
  });

  // GitHub returns a null head repository when the fork behind the pull request was deleted.
  const headRepo = pull.head.repo as typeof pull.head.repo | null;
  const notices: string[] = [];
  let fetches = 0;

  const files: ChangedFile[] = await Promise.all(
    listed.map(async (entry) => {
      const status = STATUS[entry.status] ?? 'modified';
      const file: ChangedFile = {
        path: entry.filename,
        status,
        binary: entry.patch === undefined && entry.changes > 0,
        hunks: entry.patch ? parseHunks(entry.patch) : [],
      };
      if (entry.previous_filename) file.oldPath = entry.previous_filename;
      if (status === 'deleted' || file.binary || !headRepo || scriptKind(entry.filename) === undefined) return file;
      if (fetches >= MAX_CONTENT_FETCHES) return file;
      fetches += 1;
      try {
        const response = await octokit.rest.repos.getContent({
          owner: headRepo.owner.login,
          repo: headRepo.name,
          path: entry.filename,
          ref: pull.head.sha,
          mediaType: { format: 'raw' },
        });
        if (typeof response.data === 'string') file.content = response.data;
      } catch (error) {
        const status = error instanceof Error && 'status' in error ? ` (HTTP ${String(error.status)})` : '';
        notices.push(`Could not fetch ${entry.filename}${status}; AST rules skipped it, the model still saw the diff.`);
      }
      return file;
    }),
  );

  return {
    title: pull.title,
    description: pull.body ?? '',
    origin: { kind: 'github', label: `${owner}/${repo}#${String(pullNumber)}`, private: pull.base.repo.private },
    files,
    notices,
    headSha: pull.head.sha,
  };
}
