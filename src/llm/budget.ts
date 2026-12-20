import type { Config } from '../core/config.js';
import type { PromptFile } from './types.js';

/**
 * Rough token estimate. Code tokenises denser than prose (symbols, short identifiers), so three
 * characters per token errs towards over-counting. Actual usage reported by the provider is
 * shown separately; this number only decides what is sent.
 */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 3);

const RISKY_PATH =
  /(auth|login|session|token|secret|crypt|payment|billing|checkout|order|webhook|sql|db|database|migration|permission|admin|security|api)/i;

export function riskScore(file: PromptFile, ruleHits: number): number {
  return file.addedLines.size + (RISKY_PATH.test(file.path) ? 200 : 0) + ruleHits * 50;
}

export type Chunk = { files: PromptFile[]; estimatedInputTokens: number };

export type BudgetPlan = {
  chunks: Chunk[];
  skipped: Array<{ path: string; reason: string }>;
  estimatedInputTokens: number;
  estimatedMaxCostUsd: number | undefined;
};

export function planBudget(
  files: Array<{ file: PromptFile; score: number }>,
  budget: Config['budget'],
  overheadTokens: number,
): BudgetPlan {
  const ordered = [...files].sort((a, b) => b.score - a.score || a.file.path.localeCompare(b.file.path));
  const chunks: Chunk[] = [];
  const skipped: BudgetPlan['skipped'] = [];
  let total = 0;
  let current: Chunk | undefined;

  for (const { file } of ordered) {
    const tokens = estimateTokens(file.rendered) + 40;
    if (tokens + overheadTokens > budget.maxInputTokensPerRequest) {
      skipped.push({ path: file.path, reason: `diff too large for one request (~${String(tokens)} tokens)` });
      continue;
    }
    const needsNewChunk = !current || current.estimatedInputTokens + tokens > budget.maxInputTokensPerRequest;
    if (total + tokens + (needsNewChunk ? overheadTokens : 0) > budget.maxTotalInputTokens) {
      skipped.push({ path: file.path, reason: 'total token budget reached' });
      continue;
    }
    if (needsNewChunk || !current) {
      if (chunks.length >= budget.maxRequests) {
        skipped.push({ path: file.path, reason: 'request budget reached' });
        continue;
      }
      current = { files: [], estimatedInputTokens: overheadTokens };
      chunks.push(current);
      total += overheadTokens;
    }
    current.files.push(file);
    current.estimatedInputTokens += tokens;
    total += tokens;
  }

  const pricing = budget.pricing;
  const estimatedMaxCostUsd = pricing
    ? (total * pricing.inputPerMillionTokens +
        chunks.length * budget.maxOutputTokensPerRequest * pricing.outputPerMillionTokens) /
      1_000_000
    : undefined;

  return { chunks, skipped, estimatedInputTokens: total, estimatedMaxCostUsd };
}

export function actualCostUsd(
  usage: { inputTokens: number; outputTokens: number },
  pricing: Config['budget']['pricing'],
): number | undefined {
  if (!pricing) return undefined;
  return (
    (usage.inputTokens * pricing.inputPerMillionTokens + usage.outputTokens * pricing.outputPerMillionTokens) /
    1_000_000
  );
}
