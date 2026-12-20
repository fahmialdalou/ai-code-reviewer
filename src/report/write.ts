import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChangeSet } from '../diff/types.js';
import type { ReviewResult } from '../review/pipeline.js';
import { renderHtml } from './html.js';
import { renderJson } from './json.js';
import { renderMarkdown } from './markdown.js';

export const FORMATS = ['html', 'md', 'json'] as const;
export type Format = (typeof FORMATS)[number];

export async function writeReports(
  result: ReviewResult,
  changeSet: ChangeSet,
  outDir: string,
  formats: Format[],
  name = 'review',
): Promise<string[]> {
  await mkdir(outDir, { recursive: true });
  const written: string[] = [];
  for (const format of formats) {
    const path = join(outDir, `${name}.${format}`);
    const content =
      format === 'html' ? renderHtml(result, changeSet) : format === 'md' ? renderMarkdown(result) : renderJson(result);
    await writeFile(path, content);
    written.push(path);
  }
  return written;
}
