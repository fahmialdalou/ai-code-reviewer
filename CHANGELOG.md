# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-20

### Added

- Review pipeline combining 11 TypeScript AST rules, an injection guard and an optional model layer.
- Providers: offline deterministic `mock` (default), Anthropic, OpenAI and Gemini.
- Prompt fencing with random delimiters, strict JSON schema output, and grounding of model findings to added lines.
- Privacy gate for external providers and private code; secret redaction before prompting.
- Token and cost budget with risk-ordered file selection.
- HTML (light/dark, filterable, CSP-locked), Markdown, JSON and terminal reports.
- CLI commands `demo`, `local`, `github` (dry run by default) and `rules`.
- GitHub Action that reads its config from the pull request's base commit, with job summary, report artifact, opt-in idempotent comments, and rules-only fallback for forks.
- Hardening from an independent review: whole private-key blocks and PR metadata are redacted, rule hits anywhere in a multi-line expression are caught, model text cannot forge Markdown, comment markers are trusted only from the tool's own login, action inputs are validated, and finding ids survive unrelated line shifts.
- Three example pull requests with committed outputs and screenshots.
