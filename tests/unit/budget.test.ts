import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../../src/core/config.js';
import { actualCostUsd, planBudget, riskScore } from '../../src/llm/budget.js';
import type { PromptFile } from '../../src/llm/types.js';

const file = (path: string, chars: number, added = 10): PromptFile => ({
  path,
  rendered: 'x'.repeat(chars),
  addedLines: new Map(Array.from({ length: added }, (_, index) => [index + 1, 'x'])),
});

describe('planBudget', () => {
  const budget = {
    ...defaultConfig().budget,
    maxInputTokensPerRequest: 2_000,
    maxTotalInputTokens: 5_000,
    maxRequests: 2,
  };

  it('packs files into requests in risk order and reports what was skipped', () => {
    const plan = planBudget(
      [
        { file: file('docs/readme.ts', 4_000), score: 10 },
        { file: file('src/payments/charge.ts', 4_000), score: 500 },
        { file: file('src/huge.ts', 40_000), score: 900 },
        { file: file('src/b.ts', 4_000), score: 50 },
      ],
      budget,
      200,
    );
    expect(plan.chunks.map((chunk) => chunk.files.map((entry) => entry.path))).toEqual([
      ['src/payments/charge.ts'],
      ['src/b.ts'],
    ]);
    expect(plan.skipped).toEqual([
      { path: 'src/huge.ts', reason: expect.stringContaining('too large') },
      { path: 'docs/readme.ts', reason: 'request budget reached' },
    ]);
  });

  it('estimates worst-case cost only when pricing is configured', () => {
    expect(planBudget([{ file: file('a.ts', 400), score: 1 }], budget, 100).estimatedMaxCostUsd).toBeUndefined();
    const priced = planBudget(
      [{ file: file('a.ts', 400), score: 1 }],
      { ...budget, pricing: { inputPerMillionTokens: 3, outputPerMillionTokens: 15 } },
      100,
    );
    expect(priced.estimatedInputTokens).toBe(100 + Math.ceil(400 / 3) + 40);
    expect(priced.estimatedMaxCostUsd).toBeCloseTo((priced.estimatedInputTokens * 3 + 4_000 * 15) / 1_000_000, 8);
  });

  it('counts per-request overhead against the total budget', () => {
    const tight = { ...budget, maxInputTokensPerRequest: 1_000, maxTotalInputTokens: 1_000, maxRequests: 5 };
    const plan = planBudget(
      [
        { file: file('a.ts', 1_500), score: 2 },
        { file: file('b.ts', 1_500), score: 1 },
      ],
      tight,
      300,
    );
    expect(plan.estimatedInputTokens).toBeLessThanOrEqual(1_000);
    expect(plan.skipped.map((entry) => entry.path)).toEqual(['b.ts']);
  });
});

describe('riskScore', () => {
  it('ranks sensitive paths and files with rule hits higher', () => {
    expect(riskScore(file('src/auth/session.ts', 10), 0)).toBeGreaterThan(riskScore(file('src/ui/button.ts', 10), 0));
    expect(riskScore(file('src/ui/a.ts', 10), 2)).toBeGreaterThan(riskScore(file('src/ui/b.ts', 10), 0));
  });
});

describe('actualCostUsd', () => {
  it('prices usage', () => {
    expect(
      actualCostUsd(
        { inputTokens: 1_000_000, outputTokens: 100_000 },
        { inputPerMillionTokens: 3, outputPerMillionTokens: 15 },
      ),
    ).toBe(4.5);
  });
});
