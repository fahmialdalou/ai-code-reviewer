import { parseUnifiedDiff } from '../src/diff/parse.js';
import type { ChangeSet, ChangedFile } from '../src/diff/types.js';

/** Builds a ChangedFile where every line of `content` listed in `added` (1-based) is an added line. */
export function fileWithAdded(path: string, content: string, added: number[] | 'all' = 'all'): ChangedFile {
  const lines = content.split('\n');
  const addedSet = new Set(added === 'all' ? lines.map((_, index) => index + 1) : added);
  return {
    path,
    status: 'modified',
    binary: false,
    content,
    hunks: [
      {
        oldStart: 1,
        oldLines: lines.length - addedSet.size,
        newStart: 1,
        newLines: lines.length,
        header: '',
        lines: lines.map((text, index) =>
          addedSet.has(index + 1)
            ? { kind: 'add' as const, text, newLine: index + 1 }
            : { kind: 'context' as const, text, oldLine: index + 1, newLine: index + 1 },
        ),
      },
    ],
  };
}

export function changeSet(files: ChangedFile[], overrides: Partial<ChangeSet> = {}): ChangeSet {
  return {
    title: 'Test change',
    description: '',
    origin: { kind: 'example', label: 'test' },
    files,
    ...overrides,
  };
}

export const parse = parseUnifiedDiff;
