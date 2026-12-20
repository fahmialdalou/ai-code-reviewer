import { estimateTokens } from '../budget.js';
import type { ModelFinding, ProviderResult, ReviewProvider, ReviewRequest } from '../types.js';

type Heuristic = (
  line: string,
  context: { lines: Map<number, string>; lineNumber: number },
) => Omit<ModelFinding, 'path' | 'line'> | undefined;

const heuristics: Heuristic[] = [
  (line) =>
    /\b(TODO|FIXME|HACK|XXX)\b/.test(line)
      ? {
          severity: 'low',
          category: 'maintainability',
          title: 'Unresolved TODO in new code',
          explanation: 'New code ships with a known gap. Without a ticket reference it tends to stay forever.',
          suggestion: 'Resolve it in this change or link it to a tracked issue.',
          suggested_code: null,
        }
      : undefined,
  (line) =>
    /\b(req|request|ctx\.request)\.(body|query|params)\.\w+/.test(line) &&
    !/parse|validate|schema|safeParse/i.test(line)
      ? {
          severity: 'medium',
          category: 'defensive',
          title: 'Request input used without validation',
          explanation:
            'Fields from the request are used directly. Missing or wrongly typed values flow into business logic and produce confusing errors or unsafe behaviour.',
          suggestion: 'Validate the request with a schema at the boundary and use the parsed result.',
          suggested_code: 'const input = RefundRequest.parse(req.body);',
        }
      : undefined,
  (line) =>
    /\?[^:?]+:[^:?]+\?[^:]+:/.test(line)
      ? {
          severity: 'low',
          category: 'maintainability',
          title: 'Nested ternary',
          explanation: 'Nested conditional expressions are hard to read and easy to get wrong when modified.',
          suggestion: 'Use an if/else chain or a lookup table.',
          suggested_code: null,
        }
      : undefined,
  (line) =>
    /\.then\(/.test(line) && !/\.catch\(|await/.test(line)
      ? {
          severity: 'low',
          category: 'defensive',
          title: 'Promise chain without error handling',
          explanation: 'If this promise rejects, the rejection is unhandled.',
          suggestion: 'Await it inside a try/catch, or add a .catch that handles or reports the error.',
          suggested_code: null,
        }
      : undefined,
  (line) => {
    const match = /(?<![\w.])(\d{4,})(?![\w.])/.exec(line);
    if (!match || /const [A-Z_]+\s*=|\b(19|20)\d{2}\b|port|timeout|_\d/i.test(line)) return undefined;
    return {
      severity: 'info',
      category: 'maintainability',
      title: 'Unexplained numeric literal',
      explanation: `The value ${match[1] ?? ''} has no name, so its meaning and unit are not obvious to the next reader.`,
      suggestion: 'Extract it into a named constant that states the unit.',
      suggested_code: null,
    };
  },
];

/**
 * Deterministic, offline stand-in for a model. It runs simple line heuristics and returns them in
 * the same JSON shape a real provider must produce, so the whole pipeline (budgeting, schema
 * validation, grounding, reports) runs without API keys. It is not a substitute for a model's judgement.
 */
export function mockProvider(): ReviewProvider {
  return {
    name: 'mock',
    model: 'deterministic-heuristics',
    external: false,
    review(request: ReviewRequest): Promise<ProviderResult> {
      const findings: ModelFinding[] = [];
      for (const file of request.files) {
        for (const [lineNumber, line] of [...file.addedLines].sort((a, b) => a[0] - b[0])) {
          for (const heuristic of heuristics) {
            const result = heuristic(line, { lines: file.addedLines, lineNumber });
            if (result) findings.push({ path: file.path, line: lineNumber, ...result });
          }
        }
      }
      const categories = [...new Set(findings.map((finding) => finding.category))].sort();
      const summary =
        findings.length === 0
          ? `Reviewed ${String(request.files.length)} file(s) with offline heuristics and found nothing beyond the rule findings.`
          : `Reviewed ${String(request.files.length)} file(s) with offline heuristics: ${String(findings.length)} observation(s) (${categories.join(', ')}).`;
      const raw = JSON.stringify({ summary, findings });
      return Promise.resolve({
        raw,
        usage: { inputTokens: estimateTokens(request.system + request.user), outputTokens: estimateTokens(raw) },
      });
    },
  };
}
