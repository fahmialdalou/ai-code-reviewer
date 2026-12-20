export type DiffLine = { kind: 'add' | 'del' | 'context'; text: string; oldLine?: number; newLine?: number };

export type Hunk = {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  header: string;
  lines: DiffLine[];
};

export type FileStatus = 'added' | 'modified' | 'deleted' | 'renamed';

export type DiffFile = {
  path: string;
  oldPath?: string;
  status: FileStatus;
  binary: boolean;
  hunks: Hunk[];
};

export type ChangedFile = DiffFile & {
  /** Post-change file content, when the source can provide it. Needed for AST rules. */
  content?: string;
};

export type ChangeSet = {
  title: string;
  description: string;
  origin: { kind: 'local' | 'github' | 'example'; label: string; private?: boolean };
  files: ChangedFile[];
  /** Problems found while collecting the change, surfaced in the report. */
  notices?: string[];
};

export function addedLines(file: DiffFile): Map<number, string> {
  const lines = new Map<number, string>();
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.kind === 'add' && line.newLine !== undefined) lines.set(line.newLine, line.text);
    }
  }
  return lines;
}

export function countChanges(file: DiffFile): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.kind === 'add') additions += 1;
      if (line.kind === 'del') deletions += 1;
    }
  }
  return { additions, deletions };
}
