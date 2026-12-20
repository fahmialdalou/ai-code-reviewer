import type { ReviewResult } from '../review/pipeline.js';

export function renderJson(result: ReviewResult): string {
  return `${JSON.stringify(result, null, 2)}\n`;
}
