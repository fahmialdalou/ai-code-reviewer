import { SEVERITIES, type Severity } from '../core/types.js';
import type { ReviewResult } from '../review/pipeline.js';

const COLORS: Record<Severity, string> = { critical: '31;1', high: '31', medium: '33', low: '36', info: '90' };

export function renderTerminal(result: ReviewResult, color = process.stdout.isTTY): string {
  const paint = (code: string, text: string) => (color ? `\u001b[${code}m${text}\u001b[0m` : text);
  const lines: string[] = [];
  lines.push(paint('1', result.meta.title), paint('90', result.meta.origin.label), '');
  for (const finding of result.findings) {
    lines.push(
      `${paint(COLORS[finding.severity], finding.severity.toUpperCase().padEnd(8))} ${finding.path}:${String(finding.line)}  ${finding.title} ${paint('90', `[${finding.ruleId}]`)}`,
    );
  }
  if (result.findings.length === 0) lines.push('No findings.');
  lines.push(
    '',
    SEVERITIES.map(
      (severity) => `${severity}: ${String(result.findings.filter((finding) => finding.severity === severity).length)}`,
    ).join('  '),
  );
  for (const notice of result.notices) lines.push(paint('90', `note: ${notice}`));
  lines.push(
    result.verdict === 'pass'
      ? paint('32', `PASS (fail-on: ${result.meta.failOn})`)
      : paint('31;1', `FAIL (fail-on: ${result.meta.failOn})`),
  );
  return lines.join('\n');
}
