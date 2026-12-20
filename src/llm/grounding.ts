import type { Finding } from '../core/types.js';
import { stripControlCharacters } from './guard.js';
import { modelResponseSchema } from './schema.js';
import type { ModelResponse, PromptFile } from './types.js';

export type GroundingStats = { accepted: number; unknownFile: number; lineNotAdded: number; overLimit: number };

export type GroundedResult = { summary: string; findings: Omit<Finding, 'id'>[]; stats: GroundingStats };

export class InvalidModelResponseError extends Error {
  override name = 'InvalidModelResponseError';
}

export function parseModelResponse(raw: unknown): ModelResponse {
  const value = typeof raw === 'string' ? safeJson(raw) : raw;
  const result = modelResponseSchema.safeParse(value);
  if (!result.success)
    throw new InvalidModelResponseError(
      `Model response did not match the schema: ${result.error.message.slice(0, 500)}`,
    );
  return result.data;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new InvalidModelResponseError('Model response was not valid JSON');
  }
}

/**
 * Keeps only findings that point at a line this pull request added, in a file that was part of
 * the request. A model that hallucinates locations, or one steered by injected text into
 * commenting on arbitrary code, produces findings that are dropped here.
 */
export function ground(response: ModelResponse, files: PromptFile[], maxFindingsPerFile: number): GroundedResult {
  const byPath = new Map(files.map((file) => [file.path, file]));
  const perFile = new Map<string, number>();
  const stats: GroundingStats = { accepted: 0, unknownFile: 0, lineNotAdded: 0, overLimit: 0 };
  const findings: Omit<Finding, 'id'>[] = [];

  for (const finding of response.findings) {
    const file = byPath.get(finding.path);
    if (!file) {
      stats.unknownFile += 1;
      continue;
    }
    if (!file.addedLines.has(finding.line)) {
      stats.lineNotAdded += 1;
      continue;
    }
    const count = perFile.get(file.path) ?? 0;
    if (count >= maxFindingsPerFile) {
      stats.overLimit += 1;
      continue;
    }
    perFile.set(file.path, count + 1);
    stats.accepted += 1;
    const suggestionText = finding.suggestion ? stripControlCharacters(finding.suggestion) : undefined;
    const code = finding.suggested_code ? stripControlCharacters(finding.suggested_code) : undefined;
    findings.push({
      source: 'llm',
      ruleId: `llm/${finding.category}`,
      category: finding.category,
      severity: finding.severity,
      path: file.path,
      line: finding.line,
      title: stripControlCharacters(finding.title),
      message: stripControlCharacters(finding.explanation),
      ...(suggestionText || code
        ? { suggestion: { description: suggestionText ?? 'Suggested change', ...(code && { code }) } }
        : {}),
    });
  }
  return { summary: stripControlCharacters(response.summary), findings, stats };
}
