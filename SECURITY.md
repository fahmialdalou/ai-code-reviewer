# Security

## Reporting

Please report vulnerabilities privately through [GitHub security advisories](https://github.com/fahmialdalou/ai-code-reviewer/security/advisories/new), not in public issues. Expect a first response within a week.

## Design summary

- **Code leaves the machine only with consent.** The default provider runs locally. External providers need `privacy.allowExternalProviders`, and private repositories or local changes also need `privacy.allowPrivateRepositories` ([ADR 3](docs/decisions/0003-privacy-gate.md)).
- **Secrets are redacted** from prompts using known token formats. This reduces exposure; it is not a guarantee.
- **Pull request content is untrusted.** It is fenced in prompts with a random delimiter, scanned for instructions aimed at reviewers, and model output is schema-validated and grounded to added lines ([ADR 2](docs/decisions/0002-untrusted-diff-and-grounding.md)).
- **Reports escape everything.** The HTML report ships a `default-src 'none'` Content Security Policy with nonces; Markdown output escapes HTML and neutralises `@mentions`.
- **A pull request cannot relax its own review.** The action reads `.ai-review.yml` from the base commit, not from the pull request's checkout.
- **Least privilege.** The action needs `contents: read`, plus `pull-requests: write` only when publishing. It never approves or requests changes.
- **Use `pull_request`, not `pull_request_target`.** The latter runs with a write token and secrets on code from forks.

## Known limitations

- Injection detection is heuristic. The structural defences (fencing, schema, grounding, verdict from severities) are what limit impact.
- The model providers' own data retention policies apply to anything you choose to send them.
