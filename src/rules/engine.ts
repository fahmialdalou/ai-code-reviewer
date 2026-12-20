import ts from 'typescript';
import type { Severity } from '../core/types.js';
import type { ChangedFile } from '../diff/types.js';
import { addedLines } from '../diff/types.js';
import { RULES } from './rules.js';
import type { Rule, RuleHit } from './types.js';

const SCRIPT_KINDS: Record<string, ts.ScriptKind> = {
  '.ts': ts.ScriptKind.TS,
  '.mts': ts.ScriptKind.TS,
  '.cts': ts.ScriptKind.TS,
  '.tsx': ts.ScriptKind.TSX,
  '.js': ts.ScriptKind.JS,
  '.mjs': ts.ScriptKind.JS,
  '.cjs': ts.ScriptKind.JS,
  '.jsx': ts.ScriptKind.JSX,
};

export function scriptKind(path: string): ts.ScriptKind | undefined {
  const extension = /\.[cm]?[jt]sx?$/.exec(path)?.[0];
  return extension ? SCRIPT_KINDS[extension] : undefined;
}

export type RuleSettings = Record<string, { enabled: boolean; severity?: Severity | undefined }>;

export type RuleResult = { rule: Rule; path: string; hit: RuleHit };

/**
 * Runs AST rules over the post-change file and keeps only hits on added lines, so a review
 * comments on what the pull request changed rather than on pre-existing code.
 */
export function runRules(
  file: ChangedFile,
  settings: RuleSettings = {},
  rules: Rule[] = RULES,
  onError: (ruleId: string, error: unknown) => void = () => undefined,
): RuleResult[] {
  const kind = scriptKind(file.path);
  if (kind === undefined || file.content === undefined || file.status === 'deleted') return [];

  const source = ts.createSourceFile(file.path, file.content, ts.ScriptTarget.Latest, true, kind);
  const changed = addedLines(file);
  const lineOf = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const textOf = (node: ts.Node) => node.getText(source);
  const spanOf = (node: ts.Node) => ({
    line: lineOf(node),
    endLine: source.getLineAndCharacterOfPosition(node.getEnd()).line + 1,
  });

  const results: RuleResult[] = [];
  for (const rule of rules) {
    if (settings[rule.id]?.enabled === false) continue;
    let hits: RuleHit[];
    try {
      hits = rule.check({ path: file.path, source, lineOf, spanOf, textOf });
    } catch (error) {
      onError(rule.id, error);
      continue;
    }
    for (const hit of hits) {
      // A multi-line expression may change on any of its lines; anchor the finding on the first changed one.
      let anchor: number | undefined;
      for (let line = hit.line; line <= (hit.endLine ?? hit.line); line++) {
        if (changed.has(line)) {
          anchor = line;
          break;
        }
      }
      if (anchor !== undefined) results.push({ rule, path: file.path, hit: { ...hit, line: anchor } });
    }
  }
  return results;
}
