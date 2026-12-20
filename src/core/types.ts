export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const CATEGORIES = ['correctness', 'security', 'performance', 'maintainability', 'defensive'] as const;
export type Category = (typeof CATEGORIES)[number];

export type FindingSource = 'rule' | 'llm' | 'guard';

export type Suggestion = {
  description: string;
  code?: string;
};

export type Finding = {
  id: string;
  source: FindingSource;
  ruleId: string;
  category: Category;
  severity: Severity;
  path: string;
  line: number;
  title: string;
  message: string;
  suggestion?: Suggestion;
};

export const severityRank = (severity: Severity): number => SEVERITIES.length - SEVERITIES.indexOf(severity);

export const atLeast = (severity: Severity, threshold: Severity): boolean =>
  severityRank(severity) >= severityRank(threshold);
