import { describe, expect, it } from 'vitest';
import { parseHunks, parseUnifiedDiff } from '../../src/diff/parse.js';
import { addedLines, countChanges } from '../../src/diff/types.js';

const diff = `diff --git a/src/a.ts b/src/a.ts
index 111..222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,4 +1,5 @@ export function a() {
 const x = 1;
-const y = 2;
+const y = 3;
+const z = 4;
 return x;
 }
\\ No newline at end of file
diff --git a/src/new.ts b/src/new.ts
new file mode 100644
index 000..333
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,2 @@
+export const created = true;
+export default created;
diff --git a/src/gone.ts b/src/gone.ts
deleted file mode 100644
--- a/src/gone.ts
+++ /dev/null
@@ -1 +0,0 @@
-export {};
diff --git a/old/name.ts b/new/name.ts
similarity index 90%
rename from old/name.ts
rename to new/name.ts
diff --git a/logo.png b/logo.png
Binary files a/logo.png and b/logo.png differ
`;

describe('parseUnifiedDiff', () => {
  const files = parseUnifiedDiff(diff);

  it('finds every file with its status', () => {
    expect(files.map((file) => [file.path, file.status, file.binary])).toEqual([
      ['src/a.ts', 'modified', false],
      ['src/new.ts', 'added', false],
      ['src/gone.ts', 'deleted', false],
      ['new/name.ts', 'renamed', false],
      ['logo.png', 'modified', true],
    ]);
    expect(files[3]?.oldPath).toBe('old/name.ts');
  });

  it('maps added lines to their new line numbers', () => {
    const [modified, created] = files;
    expect([...addedLines(modified!)]).toEqual([
      [2, 'const y = 3;'],
      [3, 'const z = 4;'],
    ]);
    expect([...addedLines(created!).keys()]).toEqual([1, 2]);
    expect(countChanges(modified!)).toEqual({ additions: 2, deletions: 1 });
  });

  it('tracks context line numbers across removed lines', () => {
    const context = files[0]!.hunks[0]!.lines.filter((line) => line.kind === 'context');
    expect(context.map((line) => [line.oldLine, line.newLine])).toEqual([
      [1, 1],
      [3, 4],
      [4, 5],
    ]);
  });
});

describe('parseHunks', () => {
  it('parses a GitHub file patch with several hunks', () => {
    const hunks = parseHunks('@@ -1,2 +1,2 @@\n-a\n+b\n c\n@@ -10 +10,2 @@ fn\n x\n+y');
    expect(hunks).toHaveLength(2);
    expect(hunks[1]?.header).toBe('fn');
    expect(hunks[1]?.lines.find((line) => line.kind === 'add')?.newLine).toBe(11);
  });
});
