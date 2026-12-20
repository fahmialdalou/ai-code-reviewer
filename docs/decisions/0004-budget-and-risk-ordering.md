# 4. Fixed token and cost budgets, spent on the riskiest files first

Status: accepted

## Context

Pull requests vary from five lines to five thousand. Without a limit, one large refactor or a committed lockfile can cost more than a month of normal use, and a large prompt also lowers answer quality.

## Decision

Before any request, the planner:

1. Scores every file by risk: sensitive paths (auth, payments, SQL, middleware), number of rule hits and size of the change.
2. Packs files greedily, highest risk first, into requests that stay under `maxInputTokensPerRequest`, up to `maxRequests` and `maxTotalInputTokens`.
3. Estimates worst-case cost when `pricing` is configured. If it exceeds `maxCostUsd`, the model step is skipped entirely, not partially.

Every skipped file is listed in the report with its reason. Token counts use a characters-divided-by-three estimate, which over-counts for most code, so the tool needs no tokenizer dependency per provider. Per-request overhead (system prompt, metadata) is counted against the total before a new request is opened. `maxCostUsd` without `pricing` is a configuration error, because the cap could not be enforced.

## Consequences

- Cost has a ceiling per run that is checked before anything is sent. It is an estimate: a tokenizer that counts higher than characters ÷ 3, or wrong `pricing`, can push real cost above it.
- The estimate is approximate. Actual usage reported by the provider is shown separately.
- Large pull requests get partial model coverage and full rule coverage, and the report says exactly which files the model did not see.
