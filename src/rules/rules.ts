import ts from 'typescript';
import { findSecrets } from '../core/secrets.js';
import type { Rule, RuleHit } from './types.js';
import { calleeName, isFunctionBoundary, isInside, isLoop, isTestFile, receiverText, walk } from './walk.js';

const isAsyncFunction = (node: ts.Node | undefined): boolean =>
  !!node &&
  (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
  !!node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword);

const asyncForEach: Rule = {
  id: 'async-foreach',
  title: 'Async callback passed to forEach',
  category: 'correctness',
  severity: 'high',
  description:
    'forEach ignores returned promises: failures become unhandled rejections and the caller continues before the work is done.',
  check({ source, lineOf }) {
    const hits: RuleHit[] = [];
    walk(source, (node) => {
      if (ts.isCallExpression(node) && calleeName(node) === 'forEach' && isAsyncFunction(node.arguments[0])) {
        hits.push({
          line: lineOf(node),
          message:
            'The async callback returns a promise that forEach discards. Errors are not caught by the surrounding try/catch and the function returns before the iterations finish.',
          suggestion: {
            description:
              'Use for...of for sequential work, or Promise.all for independent work with bounded concurrency.',
            code: `for (const item of ${receiverText(node) ?? 'items'}) {\n  await handle(item);\n}\n\n// or, when iterations are independent:\nawait Promise.all(${receiverText(node) ?? 'items'}.map((item) => handle(item)));`,
          },
        });
      }
    });
    return hits;
  },
};

const asyncUseEffect: Rule = {
  id: 'async-use-effect',
  title: 'Async function passed to useEffect',
  category: 'correctness',
  severity: 'high',
  description:
    'useEffect expects a cleanup function or nothing; an async callback returns a promise and cannot clean up.',
  check({ source, lineOf }) {
    const hits: RuleHit[] = [];
    walk(source, (node) => {
      if (ts.isCallExpression(node) && calleeName(node) === 'useEffect' && isAsyncFunction(node.arguments[0])) {
        hits.push({
          line: lineOf(node),
          message:
            'React ignores the returned promise, so there is no cleanup: a slow request can resolve after unmount or after a newer request and overwrite fresh state.',
          suggestion: {
            description: 'Run the async work inside the effect and cancel it in the cleanup.',
            code: `useEffect(() => {\n  const controller = new AbortController();\n  load(controller.signal).catch(handleError);\n  return () => controller.abort();\n}, [deps]);`,
          },
        });
      }
    });
    return hits;
  },
};

const emptyCatch: Rule = {
  id: 'empty-catch',
  title: 'Error swallowed by empty catch',
  category: 'defensive',
  severity: 'medium',
  description: 'An empty catch hides failures from callers, logs and monitoring.',
  check({ source, lineOf, textOf }) {
    const hits: RuleHit[] = [];
    walk(source, (node) => {
      if (ts.isCatchClause(node) && node.block.statements.length === 0) {
        const text = textOf(node.block);
        if (/\/\/|\/\*/.test(text)) return;
        hits.push({
          line: lineOf(node),
          message:
            'The error is discarded without logging or handling, so this failure will be invisible in production.',
          suggestion: {
            description: 'Handle the specific error you expect, log anything else with context, or let it propagate.',
            code: `} catch (error) {\n  logger.warn({ err: error }, 'describe what failed');\n  throw error;\n}`,
          },
        });
      }
    });
    return hits;
  },
};

const SQL_KEYWORDS = /\b(select\s.+\sfrom|insert\s+into|update\s+\S+\s+set|delete\s+from|\swhere\s)/i;
const QUERY_METHODS = new Set(['query', 'execute', 'raw', '$queryRawUnsafe', '$executeRawUnsafe', 'unsafe', 'exec']);

function interpolatedSql(node: ts.Expression): boolean {
  if (ts.isTemplateExpression(node)) {
    const literal = node.head.text + node.templateSpans.map((span) => span.literal.text).join(' ');
    return SQL_KEYWORDS.test(literal);
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const text = node.getText();
    return SQL_KEYWORDS.test(text) && !(ts.isStringLiteral(node.left) && ts.isStringLiteral(node.right));
  }
  return false;
}

const sqlInterpolation: Rule = {
  id: 'sql-interpolation',
  title: 'SQL built with string interpolation',
  category: 'security',
  severity: 'critical',
  description: 'Values interpolated into SQL text allow SQL injection.',
  check({ source, lineOf }) {
    const hits: RuleHit[] = [];
    walk(source, (node) => {
      if (!ts.isCallExpression(node)) return;
      const name = calleeName(node);
      const first = node.arguments[0];
      if (!name || !QUERY_METHODS.has(name) || !first || !interpolatedSql(first)) return;
      hits.push({
        line: lineOf(node),
        message:
          'User-controlled values in this query text can change the query itself. Pass them as parameters instead.',
        suggestion: {
          description:
            'Use placeholders and a values array (or a tagged template from your driver that parameterises).',
          code: `await db.query('SELECT * FROM orders WHERE customer_id = $1 AND status = $2', [customerId, status]);`,
        },
      });
    });
    return hits;
  },
};

const unsafeHtml: Rule = {
  id: 'unsafe-html',
  title: 'Unsanitised HTML injection',
  category: 'security',
  severity: 'high',
  description: 'Rendering HTML from data without sanitisation enables cross-site scripting.',
  check({ source, lineOf, textOf }) {
    const hits: RuleHit[] = [];
    const sanitised = (text: string) => /sanitiz|DOMPurify|escapeHtml/i.test(text);
    const hit = (node: ts.Node) =>
      hits.push({
        line: lineOf(node),
        message:
          "This renders a string as HTML. If any part of it comes from users, a CMS or an API, it can execute script in the visitor's session.",
        suggestion: {
          description: 'Render as text, or sanitise with an allowlist-based sanitiser before rendering.',
          code: `import DOMPurify from 'dompurify';\n\n<div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(html) }} />`,
        },
      });
    walk(source, (node) => {
      if (ts.isJsxAttribute(node) && node.name.getText() === 'dangerouslySetInnerHTML' && !sanitised(textOf(node)))
        hit(node);
      if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(node.left) &&
        ['innerHTML', 'outerHTML'].includes(node.left.name.text) &&
        !ts.isStringLiteral(node.right) &&
        !ts.isNoSubstitutionTemplateLiteral(node.right) &&
        !sanitised(textOf(node.right))
      ) {
        hit(node);
      }
      if (ts.isCallExpression(node) && calleeName(node) === 'insertAdjacentHTML' && !sanitised(textOf(node))) hit(node);
    });
    return hits;
  },
};

const explicitAny: Rule = {
  id: 'explicit-any',
  title: 'Explicit any',
  category: 'maintainability',
  severity: 'low',
  description: '`any` switches off type checking for everything it touches.',
  check({ source, lineOf }) {
    const lines = new Set<number>();
    walk(source, (node) => {
      if (node.kind === ts.SyntaxKind.AnyKeyword) lines.add(lineOf(node));
    });
    return [...lines].map((line) => ({
      line,
      message: '`any` hides type errors here and in every caller that uses this value.',
      suggestion: {
        description: 'Use `unknown` and narrow it, or describe the shape with a type or a schema (e.g. Zod).',
      },
    }));
  },
};

const awaitInLoop: Rule = {
  id: 'await-in-loop',
  title: 'Sequential await inside a loop',
  category: 'performance',
  severity: 'low',
  description: 'Awaiting inside a loop serialises work that may be independent.',
  check({ source, lineOf }) {
    const hits: RuleHit[] = [];
    const reportedLoops = new Set<ts.Node>();
    walk(source, (node) => {
      if (!ts.isAwaitExpression(node)) return;
      let current = node.parent as ts.Node | undefined;
      while (current && !isFunctionBoundary(current)) {
        if (isLoop(current)) {
          if (ts.isForOfStatement(current) && current.awaitModifier) return;
          if (reportedLoops.has(current)) return;
          reportedLoops.add(current);
          hits.push({
            line: lineOf(node),
            message:
              'Each iteration waits for the previous one. If iterations are independent (for example one query per id), total latency grows linearly with the list size.',
            suggestion: {
              description: 'Batch the lookup into one query, or run iterations concurrently with a concurrency limit.',
              code: `const rows = await db.order.findMany({ where: { id: { in: ids } } });\n\n// or\nawait Promise.all(ids.map((id) => limit(() => load(id))));`,
            },
          });
          return;
        }
        current = current.parent;
      }
    });
    return hits;
  },
};

const unguardedJsonParse: Rule = {
  id: 'unguarded-json-parse',
  title: 'JSON.parse without error handling',
  category: 'defensive',
  severity: 'medium',
  description: 'JSON.parse throws on malformed input.',
  check({ source, lineOf }) {
    const hits: RuleHit[] = [];
    walk(source, (node) => {
      if (
        !ts.isCallExpression(node) ||
        node.expression.getText() !== 'JSON.parse' ||
        (node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]))
      ) {
        return;
      }
      const guarded = isInside(
        node,
        (ancestor) =>
          // A SourceFile has no parent at runtime even though the compiler API types it as present.
          (ancestor.parent as ts.Node | undefined) !== undefined &&
          ts.isTryStatement(ancestor.parent) &&
          ancestor.parent.tryBlock === ancestor,
        isFunctionBoundary,
      );
      if (guarded) return;
      hits.push({
        line: lineOf(node),
        message:
          'Malformed or truncated input throws a SyntaxError here, which surfaces as a 500 or a crashed job instead of a clear validation error.',
        suggestion: {
          description: 'Parse inside try/catch and validate the result before using it.',
          code: `let payload: unknown;\ntry {\n  payload = JSON.parse(raw);\n} catch {\n  throw new BadRequestError('Body is not valid JSON');\n}\nconst event = EventSchema.parse(payload);`,
        },
      });
    });
    return hits;
  },
};

const hardcodedSecret: Rule = {
  id: 'hardcoded-secret',
  title: 'Credential committed in source',
  category: 'security',
  severity: 'critical',
  description: 'Secrets in source code end up in every clone, fork, build log and backup.',
  check({ source, lineOf, path }) {
    if (isTestFile(path)) return [];
    const hits: RuleHit[] = [];
    walk(source, (node) => {
      if (!ts.isStringLiteralLike(node)) return;
      const [secret] = findSecrets(node.text);
      if (!secret) return;
      hits.push({
        line: lineOf(node),
        message: `This looks like a ${secret.name}. Once pushed it must be considered leaked, even if the commit is reverted.`,
        suggestion: {
          description: 'Revoke and rotate the credential, then read it from the environment or a secret manager.',
          code: `const apiKey = requireEnv('PAYMENTS_API_KEY');`,
        },
      });
    });
    return hits;
  },
};

const consoleLog: Rule = {
  id: 'console-log',
  title: 'Leftover console logging',
  category: 'maintainability',
  severity: 'info',
  description: 'console.log in application code is usually debugging output that bypasses structured logging.',
  check({ source, lineOf, path }) {
    if (isTestFile(path) || /(^|\/)(scripts|bin)\//.test(path)) return [];
    const hits: RuleHit[] = [];
    walk(source, (node) => {
      if (ts.isCallExpression(node) && ['console.log', 'console.debug'].includes(node.expression.getText())) {
        hits.push({
          line: lineOf(node),
          message: 'Debug output in application code is unstructured, unredacted and easy to forget.',
          suggestion: { description: 'Remove it, or use the application logger with a level and context.' },
        });
      }
    });
    return hits;
  },
};

const fetchWithoutTimeout: Rule = {
  id: 'fetch-without-timeout',
  title: 'fetch without a timeout',
  category: 'defensive',
  severity: 'medium',
  description: 'fetch has no default timeout; a hanging upstream holds the request (and its resources) indefinitely.',
  check({ source, lineOf }) {
    const hits: RuleHit[] = [];
    walk(source, (node) => {
      if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression) || node.expression.text !== 'fetch') return;
      const options = node.arguments[1];
      if (options && !ts.isObjectLiteralExpression(options)) return;
      const hasSignal = options?.properties.some((property) => property.name?.getText() === 'signal') ?? false;
      if (hasSignal) return;
      hits.push({
        line: lineOf(node),
        message: 'If the upstream service stops responding, this call waits forever and ties up the caller.',
        suggestion: {
          description: "Pass an AbortSignal with a timeout that fits the caller's latency budget.",
          code: `const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });`,
        },
      });
    });
    return hits;
  },
};

export const RULES: Rule[] = [
  sqlInterpolation,
  hardcodedSecret,
  unsafeHtml,
  asyncForEach,
  asyncUseEffect,
  emptyCatch,
  unguardedJsonParse,
  fetchWithoutTimeout,
  awaitInLoop,
  explicitAny,
  consoleLog,
];
