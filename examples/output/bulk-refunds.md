<!-- ai-code-reviewer:summary -->
## Code review

❌ Findings at or above **high** · 🔴 1 critical · 🟠 1 high · 🟡 3 medium · 🔵 1 low · ⚪ 1 info

Reviewed 2 file(s) with AST rules and mock (deterministic-heuristics).

> Reviewed 2 file\(s\) with offline heuristics: 1 observation\(s\) \(defensive\).

<details open>
<summary><code>src/refunds/service.ts</code> — 5 finding(s)</summary>

**Line 23**

🔴 **SQL built with string interpolation** · critical · security · `sql-interpolation`

User-controlled values in this query text can change the query itself. Pass them as parameters instead.

**Suggestion:** Use placeholders and a values array (or a tagged template from your driver that parameterises).

```ts
await db.query('SELECT * FROM orders WHERE customer_id = $1 AND status = $2', [customerId, status]);
```

**Line 28**

🟠 **Async callback passed to forEach** · high · correctness · `async-foreach`

The async callback returns a promise that forEach discards. Errors are not caught by the surrounding try/catch and the function returns before the iterations finish.

**Suggestion:** Use for...of for sequential work, or Promise.all for independent work with bounded concurrency.

```ts
for (const item of rows) {
  await handle(item);
}

// or, when iterations are independent:
await Promise.all(rows.map((item) => handle(item)));
```

**Line 32**

🟡 **Error swallowed by empty catch** · medium · defensive · `empty-catch`

The error is discarded without logging or handling, so this failure will be invisible in production.

**Suggestion:** Handle the specific error you expect, log anything else with context, or let it propagate.

```ts
} catch (error) {
  logger.warn({ err: error }, 'describe what failed');
  throw error;
}
```

**Line 35**

🟡 **fetch without a timeout** · medium · defensive · `fetch-without-timeout`

If the upstream service stops responding, this call waits forever and ties up the caller.

**Suggestion:** Pass an AbortSignal with a timeout that fits the caller's latency budget.

```ts
const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
```

**Line 28**

🔵 **Explicit any** · low · maintainability · `explicit-any`

`any` hides type errors here and in every caller that uses this value.

**Suggestion:** Use `unknown` and narrow it, or describe the shape with a type or a schema (e.g. Zod).

</details>

<details>
<summary><code>src/refunds/routes.ts</code> — 2 finding(s)</summary>

**Line 18**

🟡 **Request input used without validation** · medium · defensive · `llm/defensive`

Fields from the request are used directly. Missing or wrongly typed values flow into business logic and produce confusing errors or unsafe behaviour.

**Suggestion:** Validate the request with a schema at the boundary and use the parsed result.

```ts
const input = RefundRequest.parse(req.body);
```

**Line 19**

⚪ **Leftover console logging** · info · maintainability · `console-log`

Debug output in application code is unstructured, unredacted and easy to forget.

**Suggestion:** Remove it, or use the application logger with a level and context.

</details>

<sub>Model findings kept after grounding: 1, dropped: 0. Injection signals: 0. Tokens: 1200 in / 186 out.</sub>