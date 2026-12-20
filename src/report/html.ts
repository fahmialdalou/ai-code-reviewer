import { randomBytes } from 'node:crypto';
import { CATEGORIES, SEVERITIES, type Finding } from '../core/types.js';
import type { ChangeSet } from '../diff/types.js';
import type { ReviewResult } from '../review/pipeline.js';
import { excerpt } from './context.js';

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const SOURCE_LABEL: Record<Finding['source'], string> = { rule: 'AST rule', llm: 'Model', guard: 'Injection guard' };

function excerptHtml(changeSet: ChangeSet, finding: Finding): string {
  const lines = excerpt(changeSet, finding.path, finding.line);
  if (lines.length === 0) return '';
  const rows = lines
    .map(
      (line) =>
        `<tr class="${line.target ? 'target' : ''}${line.added ? ' added' : ''}"><td class="ln">${String(line.number)}</td><td class="mk">${line.added ? '+' : ''}</td><td class="code">${escapeHtml(line.text) || '&nbsp;'}</td></tr>`,
    )
    .join('');
  return `<div class="excerpt"><div class="excerpt-label">Current code</div><table>${rows}</table></div>`;
}

function findingHtml(changeSet: ChangeSet, finding: Finding): string {
  const suggestion = finding.suggestion
    ? `<div class="suggestion"><div class="excerpt-label">Suggested improvement</div><p>${escapeHtml(finding.suggestion.description)}</p>${
        finding.suggestion.code ? `<pre><code>${escapeHtml(finding.suggestion.code)}</code></pre>` : ''
      }</div>`
    : '';
  const search = escapeHtml(`${finding.title} ${finding.message} ${finding.path} ${finding.ruleId}`.toLowerCase());
  return `<article class="finding" data-severity="${finding.severity}" data-source="${finding.source}" data-search="${search}">
  <header>
    <span class="sev sev-${finding.severity}">${finding.severity}</span>
    <h4>${escapeHtml(finding.title)}</h4>
    <span class="loc">line ${String(finding.line)}</span>
  </header>
  <div class="tags"><span>${finding.category}</span><span>${SOURCE_LABEL[finding.source]}</span><code>${escapeHtml(finding.ruleId)}</code></div>
  <p class="message">${escapeHtml(finding.message)}</p>
  <div class="compare">${excerptHtml(changeSet, finding)}${suggestion}</div>
</article>`;
}

export function renderHtml(result: ReviewResult, changeSet: ChangeSet): string {
  const nonce = randomBytes(16).toString('base64');
  const count = (severity: Finding['severity']) =>
    result.findings.filter((finding) => finding.severity === severity).length;
  const byFile = new Map<string, Finding[]>();
  for (const finding of result.findings) byFile.set(finding.path, [...(byFile.get(finding.path) ?? []), finding]);

  const worst = (path: string) =>
    Math.max(0, ...(byFile.get(path) ?? []).map((finding) => SEVERITIES.length - SEVERITIES.indexOf(finding.severity)));
  const fileSections = [...result.files]
    .sort((a, b) => worst(b.path) - worst(a.path) || a.path.localeCompare(b.path))
    .map((file) => {
      const findings = byFile.get(file.path) ?? [];
      const coverage =
        [file.reviewedByRules ? 'AST rules' : null, file.reviewedByLlm ? 'model' : null].filter(Boolean).join(' + ') ||
        'diff only';
      return `<section class="file" data-count="${String(findings.length)}">
  <div class="file-head">
    <code class="path">${escapeHtml(file.path)}</code>
    <span class="status status-${file.status}">${file.status}</span>
    <span class="delta"><span class="plus">+${String(file.additions)}</span> <span class="minus">−${String(file.deletions)}</span></span>
    <span class="coverage">${escapeHtml(coverage)}</span>
  </div>
  ${findings.length === 0 ? '<p class="clean">No findings in this file.</p>' : findings.map((finding) => findingHtml(changeSet, finding)).join('\n')}
</section>`;
    })
    .join('\n');

  const severityCards = SEVERITIES.map(
    (severity) =>
      `<button type="button" class="card sev-card sev-border-${severity}" data-filter="${severity}" aria-pressed="true"><span class="n">${String(count(severity))}</span><span class="l">${severity}</span></button>`,
  ).join('');

  // Widths go in the nonce'd stylesheet because the CSP blocks inline style attributes.
  const categoryCss: string[] = [];
  const categoryRows = CATEGORIES.map((category) => {
    const n = result.findings.filter((finding) => finding.category === category).length;
    const width = result.findings.length === 0 ? 0 : Math.round((n / result.findings.length) * 100);
    categoryCss.push(`.w-${category}{width:${String(width)}%}`);
    return `<div class="bar"><span class="bar-label">${category}</span><span class="bar-track"><span class="bar-fill w-${category}"></span></span><span class="bar-n">${String(n)}</span></div>`;
  }).join('');

  const { grounding, redactions, injectionSignals, duplicatesMerged, belowThreshold } = result.stats;
  const dropped = grounding.unknownFile + grounding.lineNotAdded + grounding.overLimit;
  const provider = result.meta.provider;
  const providerLabel = provider
    ? `${provider.name} · ${provider.model}${provider.external ? '' : ' · offline'}`
    : 'AST rules only';
  const verdictText =
    result.verdict === 'pass'
      ? `No findings at or above <strong>${escapeHtml(result.meta.failOn)}</strong>`
      : `Blocking findings at or above <strong>${escapeHtml(result.meta.failOn)}</strong>`;

  const notices = result.notices.length
    ? `<details class="notices"><summary>${String(result.notices.length)} note(s) from this run</summary><ul>${result.notices.map((notice) => `<li>${escapeHtml(notice)}</li>`).join('')}</ul></details>`
    : '';
  const excluded = result.excluded.length
    ? `<details class="notices"><summary>${String(result.excluded.length)} file(s) not reviewed</summary><ul>${result.excluded.map((entry) => `<li><code>${escapeHtml(entry.path)}</code> — ${escapeHtml(entry.reason)}</li>`).join('')}</ul></details>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src data:">
<title>Code review · ${escapeHtml(result.meta.title)}</title>
<style nonce="${nonce}">
:root{--bg:#f7f7f5;--panel:#fff;--ink:#1d1d1f;--muted:#6b6b70;--line:#e4e4e0;--code-bg:#f2f2ef;--added:#e9f6ec;--target:#fff4d6;--accent:#2b59c3;
--critical:#b42318;--high:#c4520a;--medium:#a37a00;--low:#2b59c3;--info:#6b6b70;--pass:#1f7a3a;--fail:#b42318;
font-family:ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#121214;--panel:#1b1b1f;--ink:#ececef;--muted:#9a9aa3;--line:#2c2c33;--code-bg:#232329;--added:#17301f;--target:#3a3116;--accent:#7aa2ff;
--critical:#ff6b5e;--high:#ff9a4d;--medium:#e6c04a;--low:#7aa2ff;--info:#9a9aa3;--pass:#4cc47a;--fail:#ff6b5e}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);line-height:1.5}
.wrap{max-width:1080px;margin:0 auto;padding:40px 24px 80px}
.eyebrow{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:0 0 8px}
h1{font-size:28px;line-height:1.25;margin:0 0 6px;font-weight:650}
.meta{color:var(--muted);font-size:14px;margin:0 0 24px}
.verdict{display:flex;align-items:center;gap:12px;padding:14px 18px;border-radius:10px;background:var(--panel);border:1px solid var(--line);border-left:4px solid var(--pass);margin-bottom:20px}
.verdict.fail{border-left-color:var(--fail)}.verdict .dot{width:10px;height:10px;border-radius:50%;background:var(--pass)}.verdict.fail .dot{background:var(--fail)}
.grid{display:grid;grid-template-columns:repeat(5,1fr);gap:10px;margin-bottom:20px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px;text-align:left;color:inherit;font:inherit;cursor:pointer}
.card[aria-pressed=false]{opacity:.4}.card .n{display:block;font-size:26px;font-weight:650}.card .l{font-size:13px;color:var(--muted);text-transform:capitalize}
${SEVERITIES.map((s) => `.sev-border-${s}{border-top:3px solid var(--${s})}`).join('')}
.two{display:grid;grid-template-columns:1.4fr 1fr;gap:16px;margin-bottom:28px}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:18px}
.panel h3{margin:0 0 10px;font-size:14px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);font-weight:600}
.bar{display:grid;grid-template-columns:120px 1fr 28px;align-items:center;gap:10px;font-size:13px;margin:6px 0}
.bar-track{height:6px;background:var(--code-bg);border-radius:3px;overflow:hidden}.bar-fill{display:block;height:100%;background:var(--accent)}
.bar-n{text-align:right;color:var(--muted)}.bar-label{text-transform:capitalize}
dl{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;margin:0;font-size:13px}dt{color:var(--muted)}dd{margin:0}
.toolbar{display:flex;gap:10px;align-items:center;margin:0 0 14px;flex-wrap:wrap}
.toolbar input[type=search]{flex:1;min-width:220px;padding:9px 12px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:inherit;font:inherit}
.toolbar label{font-size:13px;color:var(--muted);display:flex;gap:6px;align-items:center;white-space:nowrap}
.file{background:var(--panel);border:1px solid var(--line);border-radius:10px;margin-bottom:14px;overflow:hidden}
.file-head{display:flex;gap:12px;align-items:center;padding:12px 16px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.path{font-weight:600;font-size:14px}.status,.coverage{font-size:12px;color:var(--muted)}.coverage{margin-left:auto}
.delta{font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}.plus{color:var(--pass)}.minus{color:var(--fail)}
.clean{padding:4px 16px 12px;color:var(--muted);font-size:14px}
.finding{padding:16px;border-top:1px solid var(--line)}.finding:first-of-type{border-top:0}
.finding header{display:flex;align-items:baseline;gap:10px}.finding h4{margin:0;font-size:16px;font-weight:620}
.loc{margin-left:auto;font-size:12px;color:var(--muted);font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.sev{font-size:11px;text-transform:uppercase;letter-spacing:.06em;font-weight:700;padding:2px 8px;border-radius:999px;border:1px solid currentColor}
${SEVERITIES.map((s) => `.sev-${s}{color:var(--${s})}`).join('')}
.tags{display:flex;gap:8px;margin:6px 0 8px;font-size:12px;color:var(--muted)}.tags span{text-transform:capitalize}.tags span+span::before,.tags code::before{content:"· ";}
.message{margin:0 0 12px;max-width:75ch}
.compare{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:14px;align-items:start}
.excerpt-label{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin-bottom:6px}
.excerpt table{width:100%;border-collapse:collapse;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;background:var(--code-bg);border-radius:8px;overflow:hidden}
.excerpt td{padding:1px 8px;vertical-align:top;white-space:pre-wrap;word-break:break-word}.excerpt .ln{color:var(--muted);text-align:right;width:1%;white-space:nowrap;user-select:none;padding-right:4px}.excerpt .mk{width:1%;white-space:nowrap;color:var(--pass);padding:1px 4px}
.excerpt tr.added{background:var(--added)}.excerpt tr.target{background:var(--target)}
.suggestion p{margin:0 0 8px;font-size:14px}
pre{margin:0;background:var(--code-bg);border-radius:8px;padding:10px 12px;overflow:auto;font-size:12.5px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.notices{margin:0 0 10px;font-size:14px}.notices summary{cursor:pointer;color:var(--muted)}
footer{margin-top:28px;font-size:12px;color:var(--muted)}
.hidden{display:none}
${categoryCss.join('')}
@media (max-width:760px){.grid{grid-template-columns:repeat(3,1fr)}.two,.compare{grid-template-columns:1fr}}
</style>
</head>
<body>
<main class="wrap">
  <p class="eyebrow">ai-code-reviewer · ${escapeHtml(result.meta.origin.label)}</p>
  <h1>${escapeHtml(result.meta.title)}</h1>
  <p class="meta">${String(result.files.length)} file(s) reviewed · ${String(result.findings.length)} finding(s) · ${escapeHtml(providerLabel)} · ${escapeHtml(result.meta.generatedAt.replace('T', ' ').slice(0, 16))} UTC</p>

  <div class="verdict ${result.verdict}"><span class="dot"></span><span>${verdictText}</span></div>

  <div class="grid" role="group" aria-label="Filter by severity">${severityCards}</div>

  <div class="two">
    <div class="panel">
      <h3>Summary</h3>
      <p>${result.summary ? escapeHtml(result.summary) : 'No model summary for this run.'}</p>
      ${notices}${excluded}
    </div>
    <div class="panel">
      <h3>By category</h3>
      ${categoryRows}
    </div>
  </div>

  <div class="toolbar">
    <input id="q" type="search" placeholder="Filter findings by text, file or rule" aria-label="Filter findings">
    <label><input type="checkbox" data-source="rule" checked> AST rules</label>
    <label><input type="checkbox" data-source="llm" checked> Model</label>
    <label><input type="checkbox" data-source="guard" checked> Injection guard</label>
  </div>

  ${fileSections}

  <div class="panel">
    <h3>Run details</h3>
    <dl>
      <dt>Provider</dt><dd>${escapeHtml(providerLabel)}</dd>
      <dt>Model findings</dt><dd>${String(grounding.accepted)} kept, ${String(dropped)} dropped by grounding (${String(grounding.lineNotAdded)} not on an added line, ${String(grounding.unknownFile)} unknown file, ${String(grounding.overLimit)} over limit)</dd>
      <dt>Injection signals</dt><dd>${String(injectionSignals)}</dd>
      <dt>Secrets redacted</dt><dd>${String(redactions)}</dd>
      <dt>Merged duplicates</dt><dd>${String(duplicatesMerged)}</dd>
      <dt>Below threshold</dt><dd>${String(belowThreshold)} (minimum severity: ${result.meta.minSeverity})</dd>
      <dt>Requests</dt><dd>${String(result.usage.requests)} (${String(result.usage.failedRequests)} failed)</dd>
      <dt>Tokens</dt><dd>${String(result.usage.inputTokens)} in / ${String(result.usage.outputTokens)} out${result.usage.costUsd === undefined ? '' : ` · $${result.usage.costUsd.toFixed(4)}`}</dd>
    </dl>
  </div>
  <footer>Generated by ai-code-reviewer. Findings are suggestions for a human reviewer, not a merge decision.</footer>
</main>
<script nonce="${nonce}">
(() => {
  const severities = new Set(${JSON.stringify(SEVERITIES)});
  const sources = new Set(["rule", "llm", "guard"]);
  const q = document.getElementById("q");
  const apply = () => {
    const text = q.value.trim().toLowerCase();
    for (const el of document.querySelectorAll(".finding")) {
      const visible = severities.has(el.dataset.severity) && sources.has(el.dataset.source) && (!text || el.dataset.search.includes(text));
      el.classList.toggle("hidden", !visible);
    }
  };
  for (const card of document.querySelectorAll("[data-filter]")) {
    card.addEventListener("click", () => {
      const s = card.dataset.filter;
      const on = card.getAttribute("aria-pressed") === "true";
      card.setAttribute("aria-pressed", String(!on));
      on ? severities.delete(s) : severities.add(s);
      apply();
    });
  }
  for (const box of document.querySelectorAll("input[data-source]")) {
    box.addEventListener("change", () => { box.checked ? sources.add(box.dataset.source) : sources.delete(box.dataset.source); apply(); });
  }
  q.addEventListener("input", apply);
})();
</script>
</body>
</html>
`;
}
