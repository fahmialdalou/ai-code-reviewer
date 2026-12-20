# Contributing

```bash
pnpm install
pnpm demo           # offline review of the examples
pnpm test           # unit tests
pnpm build          # tsc + bundled action
pnpm test:integration
pnpm lint && pnpm typecheck && pnpm format:check
```

## Adding a rule

1. Add it to `src/rules/rules.ts` with an id, category, default severity, message and a concrete suggestion.
2. Add positive **and** negative cases to `tests/unit/rules.test.ts`. A rule without negative cases will be noisy.
3. Run `pnpm examples:render` if the examples are affected and commit the updated output.

## Adding a provider

Implement `ReviewProvider` in `src/llm/providers/`, return the raw text and token usage, and treat truncated output as an error. Add contract tests with a fake `fetch` in `tests/unit/providers.test.ts`. Set `external: true` for anything that sends data off the machine.

## Commits

Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `ci:`, `chore:`). Rebuild and commit `dist/action.js` whenever `src/` changes; CI checks it is current.
