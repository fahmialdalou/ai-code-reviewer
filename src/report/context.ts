import type { ChangeSet } from '../diff/types.js';
import { addedLines } from '../diff/types.js';

export type ExcerptLine = { number: number; text: string; added: boolean; target: boolean };

/** A few lines around a finding, from the post-change file when available, otherwise from the diff. */
export function excerpt(changeSet: ChangeSet, path: string, line: number, radius = 3): ExcerptLine[] {
  const file = changeSet.files.find((candidate) => candidate.path === path);
  if (!file) return [];
  const added = addedLines(file);
  if (file.content !== undefined) {
    const lines = file.content.split('\n');
    const start = Math.max(1, line - radius);
    const end = Math.min(lines.length, line + radius);
    const result: ExcerptLine[] = [];
    for (let number = start; number <= end; number += 1) {
      result.push({ number, text: lines[number - 1] ?? '', added: added.has(number), target: number === line });
    }
    return result;
  }
  const known = new Map<number, string>();
  for (const hunk of file.hunks) {
    for (const diffLine of hunk.lines) if (diffLine.newLine !== undefined) known.set(diffLine.newLine, diffLine.text);
  }
  const result: ExcerptLine[] = [];
  for (let number = line - radius; number <= line + radius; number += 1) {
    const text = known.get(number);
    if (text !== undefined) result.push({ number, text, added: added.has(number), target: number === line });
  }
  return result;
}
