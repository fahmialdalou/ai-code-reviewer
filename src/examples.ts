import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { ChangeSet } from './diff/types.js';
import { directoryChangeSet } from './sources/git.js';

export const EXAMPLES_DIR = fileURLToPath(new URL('../examples', import.meta.url));

const metaSchema = z.object({ title: z.string(), description: z.string() });

export async function listExamples(root = EXAMPLES_DIR): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory() && entry.name !== 'output')
    .map((entry) => entry.name)
    .sort();
}

export async function exampleChangeSet(name: string, root = EXAMPLES_DIR): Promise<ChangeSet> {
  const dir = join(root, name);
  const meta = metaSchema.parse(JSON.parse(await readFile(join(dir, 'pull-request.json'), 'utf8')));
  return directoryChangeSet({
    beforeDir: join(dir, 'before'),
    afterDir: join(dir, 'after'),
    title: meta.title,
    description: meta.description,
    label: `examples/${name}`,
  });
}
