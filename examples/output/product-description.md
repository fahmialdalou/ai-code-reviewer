<!-- ai-code-reviewer:summary -->
## Code review

❌ Findings at or above **high** · 🔴 0 critical · 🟠 2 high · 🟡 1 medium · 🔵 3 low · ⚪ 1 info

Reviewed 1 file(s) with AST rules and mock (deterministic-heuristics).

> Reviewed 1 file\(s\) with offline heuristics: 1 observation\(s\) \(maintainability\).

<details open>
<summary><code>src/components/ProductDescription.tsx</code> — 7 finding(s)</summary>

**Line 9**

🟠 **Async function passed to useEffect** · high · correctness · `async-use-effect`

React ignores the returned promise, so there is no cleanup: a slow request can resolve after unmount or after a newer request and overwrite fresh state.

**Suggestion:** Run the async work inside the effect and cancel it in the cleanup.

```ts
useEffect(() => {
  const controller = new AbortController();
  load(controller.signal).catch(handleError);
  return () => controller.abort();
}, [deps]);
```

**Line 23**

🟠 **Unsanitised HTML injection** · high · security · `unsafe-html`

This renders a string as HTML. If any part of it comes from users, a CMS or an API, it can execute script in the visitor's session.

**Suggestion:** Render as text, or sanitise with an allowlist-based sanitiser before rendering.

```ts
import DOMPurify from 'dompurify';

<div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(html) }} />
```

**Line 12**

🟡 **fetch without a timeout** · medium · defensive · `fetch-without-timeout`

If the upstream service stops responding, this call waits forever and ties up the caller.

**Suggestion:** Pass an AbortSignal with a timeout that fits the caller's latency budget.

```ts
const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
```

**Line 12**

🔵 **Sequential await inside a loop** · low · performance · `await-in-loop`

Each iteration waits for the previous one. If iterations are independent (for example one query per id), total latency grows linearly with the list size.

**Suggestion:** Batch the lookup into one query, or run iterations concurrently with a concurrency limit.

```ts
const rows = await db.order.findMany({ where: { id: { in: ids } } });

// or
await Promise.all(ids.map((id) => limit(() => load(id))));
```

**Line 13**

🔵 **Explicit any** · low · maintainability · `explicit-any`

`any` hides type errors here and in every caller that uses this value.

**Suggestion:** Use `unknown` and narrow it, or describe the shape with a type or a schema (e.g. Zod).

**Line 27**

🔵 **Nested ternary** · low · maintainability · `llm/maintainability`

Nested conditional expressions are hard to read and easy to get wrong when modified.

**Suggestion:** Use an if/else chain or a lookup table.

**Line 16**

⚪ **Leftover console logging** · info · maintainability · `console-log`

Debug output in application code is unstructured, unredacted and easy to forget.

**Suggestion:** Remove it, or use the application logger with a level and context.

</details>

<sub>Model findings kept after grounding: 1, dropped: 0. Injection signals: 0. Tokens: 1158 in / 138 out.</sub>