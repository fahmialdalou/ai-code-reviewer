import type { Category, Severity } from '../core/types.js';

export type PromptFile = {
  path: string;
  /** Diff hunks rendered with new-file line numbers; this is all the model sees of the file. */
  rendered: string;
  addedLines: Map<number, string>;
};

export type ReviewRequest = {
  system: string;
  user: string;
  files: PromptFile[];
  maxOutputTokens: number;
};

export type ModelFinding = {
  path: string;
  line: number;
  severity: Severity;
  category: Category;
  title: string;
  explanation: string;
  suggestion: string | null;
  suggested_code: string | null;
};

export type ModelResponse = { summary: string; findings: ModelFinding[] };

export type Usage = { inputTokens: number; outputTokens: number };

export type ProviderResult = { raw: unknown; usage: Usage };

export interface ReviewProvider {
  readonly name: string;
  readonly model: string;
  /** True when code leaves the machine. Used by the privacy gate. */
  readonly external: boolean;
  review(request: ReviewRequest, signal: AbortSignal): Promise<ProviderResult>;
}
