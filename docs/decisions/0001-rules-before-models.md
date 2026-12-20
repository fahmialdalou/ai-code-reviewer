# 1. Deterministic AST rules first, the model second

Status: accepted

## Context

Most "AI code review" tools send the diff to a model and post whatever comes back. That is expensive per pull request, non-deterministic, and it fails silently: when the model is down, rate limited, or misses something, nothing tells you.

Many of the highest-value findings in TypeScript code do not need a model: an `async` callback passed to `forEach`, an interpolated SQL string, `dangerouslySetInnerHTML` with unsanitised input, an empty `catch`.

## Decision

Every review runs a set of AST rules built on the TypeScript compiler API. The model layer is optional and additive. Its findings are merged with rule findings, and when both report the same line and category the rule finding wins.

## Consequences

- A useful review exists with no API key, no network and no cost. This is also the fallback for fork pull requests, which do not receive secrets.
- Rule findings are reproducible, so they can gate merges (`failOn`). Model findings are advice.
- Rules need maintenance and only cover patterns someone wrote down. The model covers what they miss: intent, naming and missing validation.
- `typescript` is a runtime dependency, which is why the bundled action is about 4 MB.
