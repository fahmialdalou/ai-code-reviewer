import { SEVERITIES, type Finding } from '../core/types.js';
import type { ReviewResult } from '../review/pipeline.js';

export const COMMENT_MARKER = '<!-- ai-code-reviewer:summary -->';

const ICON: Record<Finding['severity'], string> = { critical: '🔴', high: '🟠', medium: '🟡', low: '🔵', info: '⚪' };

/** Model and PR text is untrusted: neutralise HTML, mentions and closing code fences before posting. */
export function safeMarkdown(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/@(?=[\w-])/g, '@\u200b');
}

/**
 * For model-written and other free text: one line, with Markdown syntax escaped, so it cannot
 * fake headings, verdict lines or links inside the posted comment.
 */
export function safeInline(text: string): string {
  return safeMarkdown(text.replace(/\s+/g, ' ').trim()).replace(/[\\`*_[\]()#|!~]/g, (char) => `\\${char}`);
}

const safeCode = (code: string) => code.replace(/```/g, '`\u200b``');

export function findingMarkdown(finding: Finding): string {
  const text = finding.source === 'llm' ? safeInline : safeMarkdown;
  const lines = [
    `${ICON[finding.severity]} **${safeInline(finding.title)}** · ${finding.severity} · ${finding.category} · \`${finding.ruleId}\``,
    '',
    text(finding.message),
  ];
  if (finding.suggestion) {
    lines.push('', `**Suggestion:** ${text(finding.suggestion.description)}`);
    if (finding.suggestion.code) lines.push('', '```ts', safeCode(finding.suggestion.code), '```');
  }
  return lines.join('\n');
}

export function renderMarkdown(result: ReviewResult): string {
  const counts = SEVERITIES.map(
    (severity) =>
      `${ICON[severity]} ${String(result.findings.filter((finding) => finding.severity === severity).length)} ${severity}`,
  );
  const verdict =
    result.verdict === 'pass'
      ? '✅ No findings at or above the failure threshold'
      : `❌ Findings at or above **${result.meta.failOn}**`;
  const provider = result.meta.provider ? `${result.meta.provider.name} (${result.meta.provider.model})` : 'rules only';

  const out = [
    COMMENT_MARKER,
    '## Code review',
    '',
    `${verdict} · ${counts.join(' · ')}`,
    '',
    `Reviewed ${String(result.files.length)} file(s) with AST rules and ${provider}.`,
  ];
  if (result.summary) out.push('', `> ${safeInline(result.summary)}`);

  const byFile = new Map<string, Finding[]>();
  for (const finding of result.findings) byFile.set(finding.path, [...(byFile.get(finding.path) ?? []), finding]);
  for (const [path, findings] of byFile) {
    out.push(
      '',
      `<details${findings.some((finding) => finding.severity === 'critical' || finding.severity === 'high') ? ' open' : ''}>`,
    );
    out.push(
      `<summary><code>${safeMarkdown(path.replace(/\s+/g, ' '))}</code> — ${String(findings.length)} finding(s)</summary>`,
      '',
    );
    for (const finding of findings) out.push(`**Line ${String(finding.line)}**`, '', findingMarkdown(finding), '');
    out.push('</details>');
  }

  if (result.notices.length > 0) {
    out.push('', '<details><summary>Notes</summary>', '');
    for (const notice of result.notices) out.push(`- ${safeInline(notice)}`);
    out.push('', '</details>');
  }
  const { grounding, injectionSignals } = result.stats;
  const dropped = grounding.unknownFile + grounding.lineNotAdded + grounding.overLimit;
  out.push(
    '',
    `<sub>Model findings kept after grounding: ${String(grounding.accepted)}, dropped: ${String(dropped)}. Injection signals: ${String(injectionSignals)}. Tokens: ${String(result.usage.inputTokens)} in / ${String(result.usage.outputTokens)} out${result.usage.costUsd === undefined ? '' : `, about $${result.usage.costUsd.toFixed(4)}`}.</sub>`,
  );
  return out.join('\n');
}
