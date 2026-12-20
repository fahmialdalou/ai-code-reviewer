import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { parseUnifiedDiff } from '../diff/parse.js';
import type { ChangeSet, ChangedFile } from '../diff/types.js';

const exec = promisify(execFile);

async function git(args: string[], cwd: string, okExitCodes = [0]): Promise<string> {
  try {
    const { stdout } = await exec('git', args, { cwd, maxBuffer: 64 * 1024 * 1024 });
    return stdout;
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    if (failure.code !== undefined && okExitCodes.includes(failure.code) && failure.stdout !== undefined)
      return failure.stdout;
    throw new Error(`git ${args.join(' ')} failed: ${failure.stderr?.trim() ?? String(error)}`, { cause: error });
  }
}

const DIFF_FLAGS = ['--no-color', '--no-ext-diff', '--unified=3', '--find-renames'];

/** Reviews the working tree (or headRef) against the merge base with baseRef. */
export async function localChangeSet(options: {
  cwd: string;
  base: string;
  head?: string | undefined;
}): Promise<ChangeSet> {
  const { cwd, base, head } = options;
  const mergeBase = (await git(['merge-base', base, head ?? 'HEAD'], cwd)).trim();
  const diffArgs = head ? ['diff', ...DIFF_FLAGS, mergeBase, head] : ['diff', ...DIFF_FLAGS, mergeBase];
  const diff = await git(diffArgs, cwd);
  const subject = head ? (await git(['log', '-1', '--format=%s', head], cwd)).trim() : 'Local changes';

  const files: ChangedFile[] = await Promise.all(
    parseUnifiedDiff(diff).map(async (file) => {
      if (file.status === 'deleted' || file.binary) return file;
      const content = head
        ? await git(['show', `${head}:${file.path}`], cwd).catch(() => undefined)
        : await readFile(join(cwd, file.path), 'utf8').catch(() => undefined);
      return content === undefined ? file : { ...file, content };
    }),
  );

  return {
    title: subject,
    description: '',
    origin: { kind: 'local', label: `${base}...${head ?? 'working tree'}` },
    files,
  };
}

/** Builds a change set from two directories, used for the bundled example pull requests. */
export async function directoryChangeSet(options: {
  beforeDir: string;
  afterDir: string;
  title: string;
  description: string;
  label: string;
}): Promise<ChangeSet> {
  const { beforeDir, afterDir } = options;
  const diff = await git(['diff', '--no-index', ...DIFF_FLAGS, '--', beforeDir, afterDir], process.cwd(), [0, 1]);
  const strip = (path: string) =>
    path.replace(/^\/?/, '').replace(new RegExp(`^${escape(afterDir)}/|^${escape(beforeDir)}/`), '');
  const files: ChangedFile[] = await Promise.all(
    parseUnifiedDiff(diff).map(async (file) => {
      const path = strip(file.path);
      const normalised: ChangedFile = { ...file, path };
      if (file.oldPath) normalised.oldPath = strip(file.oldPath);
      if (file.status === 'deleted' || file.binary) return normalised;
      return { ...normalised, content: await readFile(join(afterDir, path), 'utf8') };
    }),
  );
  return {
    title: options.title,
    description: options.description,
    origin: { kind: 'example', label: options.label },
    files,
  };
}

function escape(value: string): string {
  return value.replace(/^\/?/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
