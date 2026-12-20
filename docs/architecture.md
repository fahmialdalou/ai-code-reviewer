# Architecture

## Pipeline

```mermaid
flowchart TD
    subgraph Sources
        GH[GitHub pull request<br/>Octokit: metadata, patches, head content]
        LOCAL[Local branch<br/>git merge-base diff]
        EX[Bundled examples<br/>before/ and after/ directories]
    end
    GH & LOCAL & EX --> CS[ChangeSet<br/>files, hunks, added lines, content]
    CS --> EXC[Exclusions<br/>globs, binary, deleted, size]
    EXC --> GATE{Privacy gate}
    GATE -- external provider not allowed --> STOP[PrivacyError, exit 2]
    GATE --> RULES[AST rules<br/>TypeScript compiler API]
    GATE --> GUARD[Injection guard<br/>added lines and PR text]
    GATE --> PREP[Redact secrets<br/>render, fence]
    PREP --> PLAN[Budget planner<br/>risk order, token and cost caps]
    PLAN --> LLM[Provider<br/>mock · Anthropic · OpenAI · Gemini]
    LLM --> VAL[zod schema validation]
    VAL --> GROUND[Grounding<br/>known file, added line, per-file cap]
    RULES & GUARD & GROUND --> MERGE[Merge and dedupe<br/>model yields to rules]
    MERGE --> RESULT[ReviewResult<br/>verdict from severities only]
    RESULT --> HTML[HTML report] & MD[Markdown] & JSON[JSON] & TERM[Terminal]
    RESULT -- opt-in --> PUB[Publish<br/>upserted summary + new inline comments]
```

## Modules

| Path                          | Responsibility                                                                                                   |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `src/sources/`                | Turn a GitHub pull request, a local branch or two directories into a `ChangeSet`.                                |
| `src/diff/`                   | Unified diff parsing. Tracks old and new line numbers and which lines were added.                                |
| `src/rules/`                  | AST rules. Each rule receives a parsed `SourceFile` and returns hits; the engine keeps hits on added lines only. |
| `src/llm/`                    | Prompt rendering and fencing, injection guard, budget planning, providers, response schema and grounding.        |
| `src/review/pipeline.ts`      | Orchestration, privacy gate, dedupe, severity filter, verdict. Pure apart from provider calls.                   |
| `src/report/`                 | HTML, Markdown, JSON and terminal renderers. All untrusted text is escaped here.                                 |
| `src/github/publish.ts`       | Idempotent comment publishing.                                                                                   |
| `src/cli.ts`, `src/action.ts` | Entry points. The action is bundled into `dist/action.js` with esbuild.                                          |

## Trust boundaries

| Input                                        | Trusted?                                         | Handling                                                                                                 |
| -------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Config file (`.ai-review.yml`)               | Yes, but only from the base commit in the action | Strict zod schema; unknown keys rejected.                                                                |
| Diff, file content, PR title and description | **No**                                           | Fenced in prompts, scanned by the guard, escaped in every report.                                        |
| Model output                                 | **No**                                           | Schema-validated, grounded to added lines, escaped. Cannot affect the verdict beyond its own severities. |
| Provider API keys                            | Secret                                           | Read from the environment only; never logged; not included in error messages.                            |

In GitHub Actions the workspace contains the pull request's own changes, so a config read from it could switch off the very check it is subject to (`failOn: never`, or `allowExternalProviders: true`). The action therefore fetches the config from the pull request's **base commit** through the API, including when the workflow names an explicit `config` path. With `pull_request` (not `pull_request_target`), a fork's run also has a read-only token and no secrets.

## Failure handling

| Failure                                                     | Behaviour                                                                                            |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Model request fails (network, 5xx, timeout)                 | Retried twice with backoff for 429/5xx; then a notice in the report. Rule findings are unaffected.   |
| Model returns invalid JSON or schema violations             | Chunk discarded, notice added, run continues.                                                        |
| Model output truncated (`max_tokens`, `length`, non-`STOP`) | Treated as a failure, never parsed partially.                                                        |
| API key missing in the action                               | Falls back to rules only with a notice (fork pull requests). The CLI fails with exit code 2 instead. |
| Fork pull request with `publish: true`                      | Comments are skipped with a notice (read-only token); verdict, outputs and job summary still work.   |
| Publishing fails (e.g. missing permission)                  | Warning; the verdict and outputs are unaffected.                                                     |
| Invalid action input (`fail-on: hgih`)                      | Exit code 2. A typo must not silently disable the gate.                                              |
| A rule throws on unusual syntax                             | Notice for that rule and file; other rules still run.                                                |
| File content unavailable from GitHub                        | Notice; the file is still reviewed by the model from its patch.                                      |
| Cost estimate over `maxCostUsd`                             | Model step skipped before any request.                                                               |

## Exit codes

`0` pass · `1` findings at or above `failOn` · `2` configuration, privacy or provider error.

## What it deliberately does not do

- No cross-file or type-aware analysis. Rules see one file's syntax tree, which keeps them fast and dependency-free but misses data flow across modules.
- No auto-fix commits. Suggestions are text for a person to apply.
- No approval or request-changes reviews (see [ADR 5](decisions/0005-comment-not-approve.md)).
