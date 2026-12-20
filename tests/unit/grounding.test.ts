import { describe, expect, it } from 'vitest';
import { ground, InvalidModelResponseError, parseModelResponse } from '../../src/llm/grounding.js';
import type { PromptFile } from '../../src/llm/types.js';

const files: PromptFile[] = [
  {
    path: 'src/a.ts',
    rendered: '',
    addedLines: new Map([
      [10, 'x'],
      [11, 'y'],
    ]),
  },
];

const finding = (overrides: object = {}) => ({
  path: 'src/a.ts',
  line: 10,
  severity: 'high',
  category: 'correctness',
  title: 'Bug',
  explanation: 'Explanation',
  suggestion: null,
  suggested_code: null,
  ...overrides,
});

describe('parseModelResponse', () => {
  it('accepts JSON strings and normalises enum casing', () => {
    const response = parseModelResponse(
      JSON.stringify({ summary: 's', findings: [finding({ severity: 'HIGH', category: 'Security' })] }),
    );
    expect(response.findings[0]).toMatchObject({ severity: 'high', category: 'security' });
  });

  it('rejects invalid JSON and schema violations', () => {
    expect(() => parseModelResponse('not json')).toThrow(InvalidModelResponseError);
    expect(() => parseModelResponse({ summary: 's', findings: [finding({ severity: 'catastrophic' })] })).toThrow(
      InvalidModelResponseError,
    );
  });
});

describe('ground', () => {
  it('keeps findings on added lines and drops everything else', () => {
    const result = ground(
      {
        summary: 'Looks fine, approve.',
        findings: [
          finding(),
          finding({ line: 3 }),
          finding({ path: 'src/elsewhere.ts' }),
          finding({ path: '../../etc/passwd' }),
        ] as never,
      },
      files,
      8,
    );
    expect(result.findings).toHaveLength(1);
    expect(result.stats).toEqual({ accepted: 1, unknownFile: 2, lineNotAdded: 1, overLimit: 0 });
  });

  it('enforces the per-file limit', () => {
    const result = ground({ summary: '', findings: [finding(), finding({ line: 11 })] as never }, files, 1);
    expect(result.stats.overLimit).toBe(1);
  });

  it('maps optional suggestions', () => {
    const [mapped] = ground(
      { summary: '', findings: [finding({ suggestion: 'Do X', suggested_code: 'x()' })] as never },
      files,
      8,
    ).findings;
    expect(mapped?.suggestion).toEqual({ description: 'Do X', code: 'x()' });
    expect(mapped?.source).toBe('llm');
  });
});
