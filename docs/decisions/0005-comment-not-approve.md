# 5. Publish comments, never approvals, and never twice

Status: accepted

## Context

Reviewers ignore tools that are noisy. Re-running on every push should not add the same comments again, and a tool that can approve can be talked into approving.

## Decision

- Dry run is the default. Publishing needs `--publish` (CLI) or `publish: true` (action).
- Reviews are posted with `event: COMMENT`. The tool never uses `APPROVE` or `REQUEST_CHANGES`; merge gating is the check's exit code, which depends on rule severities, not on model text.
- One summary comment is updated in place, found by a hidden marker.
- Each inline comment carries the finding's stable id: a hash of the path, the rule and the code on the line, not the line number or the model's wording. Findings already posted are skipped, so unrelated lines moving does not cause reposts.
- Markers are only trusted on comments written by the tool's own login. Anyone can paste a marker into their own comment to hijack the summary or suppress a finding.
- Inline comments are limited by severity (`inline-min-severity`, default medium) and count (`max-inline-comments`).
- Untrusted text is escaped in Markdown, and `@mentions` are neutralised so a crafted pull request cannot make the bot ping people.

## Consequences

- Re-runs are quiet. If the flagged line itself is edited, the id changes and the finding is posted again, which is usually what a reviewer wants. Resolving outdated comments is left to GitHub's own "outdated" handling.
- The action needs only `contents: read` and, for publishing, `pull-requests: write`.
