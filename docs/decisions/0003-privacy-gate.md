# 3. Code does not leave the machine without two explicit opt-ins

Status: accepted

## Context

Sending source code to a third-party model provider is a data-processing decision, often subject to employer policy or contracts. A tool that defaults to sending code makes that decision for its users.

## Decision

- The default provider is `mock`: deterministic heuristics that run locally.
- An external provider requires `privacy.allowExternalProviders: true`.
- Private repositories and local changes also require `privacy.allowPrivateRepositories: true`. Local changes count as private because the tool cannot know otherwise.
- Without both, the pipeline throws a `PrivacyError` before building a prompt, and the CLI exits with code 2.
- Known credential formats are redacted before a prompt is built, and the number of redactions is reported.

## Consequences

- First use never leaks code. Turning on a real provider takes a config change a reviewer can see in the diff.
- Secret redaction is pattern-based. It catches common token formats, not arbitrary passwords, so it reduces exposure without making it safe to send secrets.
