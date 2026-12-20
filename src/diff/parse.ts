import type { DiffFile, Hunk } from './types.js';

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

/** Parses hunks only, as found in a GitHub `pulls.listFiles` patch. */
export function parseHunks(patch: string): Hunk[] {
  const hunks: Hunk[] = [];
  let current: Hunk | undefined;
  let oldLine = 0;
  let newLine = 0;
  let oldRemaining = 0;
  let newRemaining = 0;

  for (const raw of patch.split('\n')) {
    const header = HUNK_HEADER.exec(raw);
    if (header) {
      current = {
        oldStart: Number(header[1]),
        oldLines: header[2] === undefined ? 1 : Number(header[2]),
        newStart: Number(header[3]),
        newLines: header[4] === undefined ? 1 : Number(header[4]),
        header: (header[5] ?? '').trim(),
        lines: [],
      };
      oldLine = current.oldStart;
      newLine = current.newStart;
      oldRemaining = current.oldLines;
      newRemaining = current.newLines;
      hunks.push(current);
      continue;
    }
    // Hunk headers state exact line counts; anything after them (trailing newline, next file) is not hunk content.
    if (!current || raw.startsWith('\\') || (oldRemaining <= 0 && newRemaining <= 0)) continue;
    const marker = raw[0];
    const text = raw.slice(1);
    if (marker === '+') {
      current.lines.push({ kind: 'add', text, newLine });
      newLine += 1;
      newRemaining -= 1;
    } else if (marker === '-') {
      current.lines.push({ kind: 'del', text, oldLine });
      oldLine += 1;
      oldRemaining -= 1;
    } else if (marker === ' ' || raw === '') {
      current.lines.push({ kind: 'context', text, oldLine, newLine });
      oldLine += 1;
      newLine += 1;
      oldRemaining -= 1;
      newRemaining -= 1;
    }
  }
  return hunks;
}

function stripPrefix(path: string): string {
  return path.replace(/^[ab]\//, '');
}

/** Parses a multi-file unified diff as produced by `git diff`. */
export function parseUnifiedDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = [];
  const sections = diff.split(/^(?=diff --git )/m).filter((section) => section.startsWith('diff --git '));

  for (const section of sections) {
    const lines = section.split('\n');
    const header = /^diff --git (?:"?a\/(.+?)"?) (?:"?b\/(.+?)"?)$/.exec(lines[0] ?? '');
    let oldPath = header?.[1];
    let newPath = header?.[2];
    let status: DiffFile['status'] = 'modified';
    let binary = false;
    const hunkStart = lines.findIndex((line) => line.startsWith('@@'));
    const meta = hunkStart === -1 ? lines : lines.slice(0, hunkStart);

    for (const line of meta) {
      if (line.startsWith('new file mode')) status = 'added';
      else if (line.startsWith('deleted file mode')) status = 'deleted';
      else if (line.startsWith('rename from ')) {
        status = 'renamed';
        oldPath = line.slice('rename from '.length);
      } else if (line.startsWith('rename to ')) newPath = line.slice('rename to '.length);
      else if (line.startsWith('Binary files') || line.startsWith('GIT binary patch')) binary = true;
      else if (line.startsWith('--- ') && line !== '--- /dev/null') oldPath = stripPrefix(line.slice(4));
      else if (line.startsWith('+++ ') && line !== '+++ /dev/null') newPath = stripPrefix(line.slice(4));
    }

    const path = status === 'deleted' ? oldPath : newPath;
    if (!path) continue;
    const file: DiffFile = {
      path,
      status,
      binary,
      hunks: hunkStart === -1 ? [] : parseHunks(lines.slice(hunkStart).join('\n')),
    };
    if (status === 'renamed' && oldPath) file.oldPath = oldPath;
    files.push(file);
  }
  return files;
}
