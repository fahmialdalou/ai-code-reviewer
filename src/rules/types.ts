import type ts from 'typescript';
import type { Category, Severity } from '../core/types.js';

export type RuleContext = {
  path: string;
  source: ts.SourceFile;
  lineOf: (node: ts.Node) => number;
  textOf: (node: ts.Node) => string;
};

export type RuleHit = {
  line: number;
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
