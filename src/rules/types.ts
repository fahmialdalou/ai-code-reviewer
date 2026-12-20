import type ts from 'typescript';
import type { Category, Severity } from '../core/types.js';

export type RuleContext = {
  path: string;
  source: ts.SourceFile;
  lineOf: (node: ts.Node) => number;
  /** First and last line of a node, for problems that may sit anywhere inside a multi-line expression. */
  spanOf: (node: ts.Node) => { line: number; endLine: number };
  textOf: (node: ts.Node) => string;
};

export type RuleHit = {
  line: number;
  /** When set, the hit counts if any line from `line` to `endLine` was added. */
  endLine?: number;
  message: string;
  suggestion?: { description: string; code?: string };
};

export type Rule = {
  id: string;
  title: string;
  category: Category;
  severity: Severity;
  description: string;
  check(context: RuleContext): RuleHit[];
};
