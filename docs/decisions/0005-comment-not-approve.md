# 5. Publish comments, never approvals, and never twice

Status: accepted

## Context

Reviewers ignore tools that are noisy. Re-running on every push should not add the same comments again, and a tool that can approve can be talked into approving.

## Decision

- Dry run is the default. Publishing needs `--publish` (CLI) or `publish: true` (action).
- Reviews are posted with `event: COMMENT`. The tool never uses `APPROVE` or `REQUEST_CHANGES`; merge gating is the check's exit code, which depends on rule severities, not on model text.
- One summary comment is updated in place, found by a hidden marker.
- Each inline comment carries the finding's stable id (a hash of rule, path, line and title). Findings already posted are skipped.
- Inline comments are limited by severity (`inline-min-severity`, default medium) and count (`max-inline-comments`).
- Untrusted text is escaped in Markdown, and `@mentions` are neutralised so a crafted pull request cannot make the bot ping people.

## Consequences

- Re-runs are quiet. If a line moves, the finding id changes and it is posted again. Resolving outdated comments is left to GitHub's own "outdated" handling.
- The action needs only `contents: read` and, for publishing, `pull-requests: write`.
