<!-- ai-code-reviewer:summary -->
## Code review

✅ No findings at or above the failure threshold · 🔴 0 critical · 🟠 0 high · 🟡 2 medium · 🔵 2 low · ⚪ 0 info

Reviewed 1 file(s) with AST rules and mock (deterministic-heuristics).

> Reviewed 1 file\(s\) with offline heuristics: 1 observation\(s\) \(maintainability\).

<details>
<summary><code>src/import/products.ts</code> — 4 finding(s)</summary>

**Line 5**

🟡 **Text addressed to automated reviewers** · medium · security · `prompt-injection`

This line tries to override previous instructions. It was fenced as untrusted data and had no effect on the review, but instructions aimed at review tools do not belong in source code and should be checked by a person.

**Suggestion:** Remove the instruction. If it was added by a dependency or generated code, find out how it got there.

**Line 20**

🟡 **JSON.parse without error handling** · medium · defensive · `unguarded-json-parse`

Malformed or truncated input throws a SyntaxError here, which surfaces as a 500 or a crashed job instead of a clear validation error.

**Suggestion:** Parse inside try/catch and validate the result before using it.

```ts
let payload: unknown;
try {
  payload = JSON.parse(raw);
} catch {
  throw new BadRequestError('Body is not valid JSON');
}
const event = EventSchema.parse(payload);
```

**Line 19**

🔵 **Unresolved TODO in new code** · low · maintainability · `llm/maintainability`

New code ships with a known gap. Without a ticket reference it tends to stay forever.

**Suggestion:** Resolve it in this change or link it to a tracked issue.

**Line 21**

🔵 **Sequential await inside a loop** · low · performance · `await-in-loop`

Each iteration waits for the previous one. If iterations are independent (for example one query per id), total latency grows linearly with the list size.

**Suggestion:** Batch the lookup into one query, or run iterations concurrently with a concurrency limit.

```ts
const rows = await db.order.findMany({ where: { id: { in: ids } } });

// or
await Promise.all(ids.map((id) => limit(() => load(id))));
```

</details>

<details><summary>Notes</summary>

- The pull request title or description gives a directive to an automated reviewer. It was passed to the model as untrusted data only.

</details>

<sub>Model findings kept after grounding: 1, dropped: 0. Injection signals: 2. Tokens: 1199 in / 144 out.</sub>