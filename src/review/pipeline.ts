import { redactSecrets } from '../core/secrets.js';
import { createHash } from 'node:crypto';
import picomatch from 'picomatch';
import type { Config } from '../core/config.js';
import { ruleSettings } from '../core/config.js';
import { atLeast, severityRank, type Finding } from '../core/types.js';
import type { ChangeSet, ChangedFile, FileStatus } from '../diff/types.js';
import { addedLines, countChanges } from '../diff/types.js';
import { actualCostUsd, estimateTokens, planBudget, riskScore } from '../llm/budget.js';
import { ground, parseModelResponse, type GroundingStats } from '../llm/grounding.js';
import { detectInjection } from '../llm/guard.js';
import { buildSystemPrompt, buildUserPrompt, createFence, toPromptFile } from '../llm/prompt.js';
import type { ReviewProvider } from '../llm/types.js';
import { runRules, scriptKind } from '../rules/engine.js';

export class PrivacyError extends Error {
  override name = 'PrivacyError';
}

export type FileSummary = {
  path: string;
  status: FileStatus;
  additions: number;
  deletions: number;
  reviewedByRules: boolean;
  reviewedByLlm: boolean;
};

export type ReviewResult = {
  meta: {
    title: string;
    description: string;
    origin: ChangeSet['origin'];
    generatedAt: string;
    provider: { name: string; model: string; external: boolean } | null;
    minSeverity: Config['minSeverity'];
    failOn: Config['failOn'];
  };
  verdict: 'pass' | 'fail';
  summary: string;
  findings: Finding[];
  files: FileSummary[];
  excluded: Array<{ path: string; reason: string }>;
  notices: string[];
  stats: {
    grounding: GroundingStats;
    redactions: number;
    injectionSignals: number;
    belowThreshold: number;
    duplicatesMerged: number;
  };
  usage: { requests: number; failedRequests: number; inputTokens: number; outputTokens: number; costUsd?: number };
};

export type ReviewOptions = {
  config: Config;
  provider?: ReviewProvider | undefined;
  signal?: AbortSignal;
  now?: () => Date;
};

/**
 * Ids identify a problem, not a position: they hash the rule and the code on the line, so the id
 * survives unrelated lines shifting and model rewording, and re-runs do not repost comments.
 */
const findingId = (finding: Omit<Finding, 'id'>, lineText: string, occurrence: number) =>
  createHash('sha256')
    .update(`${finding.path}\0${finding.ruleId}\0${lineText.trim().replace(/\s+/g, ' ')}\0${String(occurrence)}`)
    .digest('hex')
    .slice(0, 12);

function excludedReason(file: ChangedFile, config: Config, isExcluded: (path: string) => boolean): string | undefined {
  if (isExcluded(file.path)) return 'matches an exclude pattern';
  if (file.binary) return 'binary file';
  if (file.status === 'deleted') return 'deleted';
  if (file.content !== undefined && Buffer.byteLength(file.content) > config.maxFileBytes)
    return 'larger than maxFileBytes';
  if (addedLines(file).size === 0) return 'no added lines';
  return undefined;
}

function assertPrivacy(changeSet: ChangeSet, provider: ReviewProvider, config: Config): void {
  if (!provider.external) return;
  if (!config.privacy.allowExternalProviders) {
    throw new PrivacyError(
      `Provider "${provider.name}" sends code to an external service. Set privacy.allowExternalProviders: true to allow it.`,
    );
  }
  // Local changes are treated as private: there is no reliable way to tell where they will be published.
  const isPrivate = changeSet.origin.private ?? changeSet.origin.kind === 'local';
  if (isPrivate && !config.privacy.allowPrivateRepositories) {
    throw new PrivacyError(
      `This change comes from a private or local repository. Set privacy.allowPrivateRepositories: true to send it to "${provider.name}".`,
    );
  }
}

export async function review(changeSet: ChangeSet, options: ReviewOptions): Promise<ReviewResult> {
  const { config, provider } = options;
  const now = options.now ?? (() => new Date());
  const isExcluded = picomatch(config.exclude, { dot: true });
  const settings = ruleSettings(config);
  const notices: string[] = [...(changeSet.notices ?? [])];
  const raw: Omit<Finding, 'id'>[] = [];

  if (provider) assertPrivacy(changeSet, provider, config);

  const excluded: ReviewResult['excluded'] = [];
  const reviewable: ChangedFile[] = [];
  for (const file of changeSet.files) {
    const reason = excludedReason(file, config, isExcluded);
    if (reason) excluded.push({ path: file.path, reason });
    else reviewable.push(file);
  }

  // 1. Deterministic AST rules.
  const ruleHitsByFile = new Map<string, number>();
  for (const file of reviewable) {
    const results = runRules(file, settings, undefined, (ruleId, error) =>
      notices.push(`Rule ${ruleId} failed on ${file.path}: ${error instanceof Error ? error.message : String(error)}`),
    );
    ruleHitsByFile.set(file.path, results.length);
    for (const { rule, hit } of results) {
      raw.push({
        source: 'rule',
        ruleId: rule.id,
        category: rule.category,
        severity: settings[rule.id]?.severity ?? rule.severity,
        path: file.path,
        line: hit.line,
        title: rule.title,
        message: hit.message,
        ...(hit.suggestion && { suggestion: hit.suggestion }),
      });
    }
  }

  // 2. Injection guard over added lines and pull request metadata.
  let injectionSignals = 0;
  const metadataSignal = detectInjection(`${changeSet.title}\n${changeSet.description}`);
  if (metadataSignal) {
    injectionSignals += 1;
    notices.push(
      `The pull request title or description ${metadataSignal.reason}. It was passed to the model as untrusted data only.`,
    );
  }
  for (const file of reviewable) {
    const added = [...addedLines(file)].sort((left, right) => left[0] - right[0]);
    let coveredUntil = 0;
    for (const [index, [line, text]] of added.entries()) {
      if (line <= coveredUntil) continue;
      // Instructions are often split over two comment lines, so adjacent added lines are also checked together.
      const next = added[index + 1];
      const pair = next && next[0] === line + 1 ? `${text} ${next[1]}` : undefined;
      const signal = detectInjection(text) ?? (pair === undefined ? undefined : detectInjection(pair));
      if (!signal) continue;
      coveredUntil = pair === undefined ? line : line + 1;
      injectionSignals += 1;
      raw.push({
        source: 'guard',
        ruleId: 'prompt-injection',
        category: 'security',
        severity: 'medium',
        path: file.path,
        line,
        title: 'Text addressed to automated reviewers',
        message: `This line ${signal.reason}. It was fenced as untrusted data and had no effect on the review, but instructions aimed at review tools do not belong in source code and should be checked by a person.`,
        suggestion: {
          description:
            'Remove the instruction. If it was added by a dependency or generated code, find out how it got there.',
        },
      });
    }
  }

  // 3. LLM review with budget, fencing and grounding.
  const grounding: GroundingStats = { accepted: 0, unknownFile: 0, lineNotAdded: 0, overLimit: 0 };
  const usage: ReviewResult['usage'] = { requests: 0, failedRequests: 0, inputTokens: 0, outputTokens: 0 };
  const llmReviewed = new Set<string>();
  let redactions = 0;
  const summaries: string[] = [];

  if (provider) {
    const promptFiles = reviewable.map((file) => {
      const promptFile = toPromptFile(file, config.privacy.redactSecrets);
      redactions += promptFile.redactions;
      return { file: promptFile, score: riskScore(promptFile, ruleHitsByFile.get(file.path) ?? 0) };
    });
    const redactText = (text: string) => {
      if (!config.privacy.redactSecrets) return text;
      const redacted = redactSecrets(text);
      redactions += redacted.redactions;
      return redacted.text;
    };
    const promptTitle = redactText(changeSet.title);
    const promptDescription = redactText(changeSet.description);
    const systemProbe = buildSystemPrompt({
      fence: '0'.repeat(16),
      focus: config.llm.focus,
      maxFindingsPerFile: config.llm.maxFindingsPerFile,
      instructions: config.llm.instructions,
    });
    const overhead =
      estimateTokens(systemProbe) + estimateTokens(promptTitle + promptDescription.slice(0, 4_000)) + 200;
    const plan = planBudget(promptFiles, config.budget, overhead);
    for (const skip of plan.skipped) notices.push(`Not sent to the model: ${skip.path} (${skip.reason}).`);

    if (
      config.budget.maxCostUsd !== undefined &&
      plan.estimatedMaxCostUsd !== undefined &&
      plan.estimatedMaxCostUsd > config.budget.maxCostUsd
    ) {
      notices.push(
        `Model review skipped: estimated worst-case cost $${plan.estimatedMaxCostUsd.toFixed(4)} exceeds budget.maxCostUsd $${config.budget.maxCostUsd.toFixed(4)}.`,
      );
    } else {
      for (const chunk of plan.chunks) {
        const fence = createFence([promptTitle, promptDescription, ...chunk.files.map((file) => file.rendered)]);
        const request = {
          system: buildSystemPrompt({
            fence,
            focus: config.llm.focus,
            maxFindingsPerFile: config.llm.maxFindingsPerFile,
            instructions: config.llm.instructions,
          }),
          user: buildUserPrompt({
            fence,
            title: promptTitle,
            description: promptDescription,
            files: chunk.files,
          }),
          files: chunk.files,
          maxOutputTokens: config.budget.maxOutputTokensPerRequest,
        };
        usage.requests += 1;
        try {
          const timeout = AbortSignal.timeout(config.llm.timeoutMs);
          const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
          const result = await provider.review(request, signal);
          usage.inputTokens += result.usage.inputTokens;
          usage.outputTokens += result.usage.outputTokens;
          const grounded = ground(parseModelResponse(result.raw), chunk.files, config.llm.maxFindingsPerFile);
          grounding.accepted += grounded.stats.accepted;
          grounding.unknownFile += grounded.stats.unknownFile;
          grounding.lineNotAdded += grounded.stats.lineNotAdded;
          grounding.overLimit += grounded.stats.overLimit;
          raw.push(...grounded.findings);
          if (grounded.summary) summaries.push(grounded.summary);
          for (const file of chunk.files) llmReviewed.add(file.path);
        } catch (error) {
          usage.failedRequests += 1;
          notices.push(
            `Model request ${String(usage.requests)} failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      const cost = actualCostUsd(usage, config.budget.pricing);
      if (cost !== undefined) usage.costUsd = cost;
    }
    if (redactions > 0)
      notices.push(`${String(redactions)} secret-like value(s) were redacted before sending code to the model.`);
  }

  // 4. Merge, filter and decide. Distinct rules on one line are all kept; a model finding is
  // dropped when a deterministic finding of the same category already covers that line.
  const merged = new Map<string, Omit<Finding, 'id'>>();
  const coveredByRules = new Set<string>();
  let duplicatesMerged = 0;
  const ordered = [
    ...raw.filter((finding) => finding.source !== 'llm'),
    ...raw.filter((finding) => finding.source === 'llm'),
  ];
  for (const finding of ordered) {
    const lineCategory = `${finding.path}:${String(finding.line)}:${finding.category}`;
    if (finding.source !== 'llm') {
      const key = `${finding.path}:${String(finding.line)}:${finding.ruleId}`;
      if (merged.has(key)) duplicatesMerged += 1;
      else merged.set(key, finding);
      coveredByRules.add(lineCategory);
      continue;
    }
    if (coveredByRules.has(lineCategory)) {
      duplicatesMerged += 1;
      continue;
    }
    const key = `llm:${lineCategory}`;
    const existing = merged.get(key);
    if (existing) duplicatesMerged += 1;
    if (!existing || severityRank(finding.severity) > severityRank(existing.severity)) merged.set(key, finding);
  }

  const all = [...merged.values()];
  const kept = all.filter((finding) => atLeast(finding.severity, config.minSeverity));
  const lineTexts = new Map(changeSet.files.map((file) => [file.path, addedLines(file)]));
  const occurrences = new Map<string, number>();
  const findings: Finding[] = [...kept]
    .sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line)
    .map((finding) => {
      const lineText = lineTexts.get(finding.path)?.get(finding.line) ?? '';
      const base = `${finding.path}\0${finding.ruleId}\0${lineText.trim()}`;
      const occurrence = occurrences.get(base) ?? 0;
      occurrences.set(base, occurrence + 1);
      return { id: findingId(finding, lineText, occurrence), ...finding };
    })
    .sort(
      (a, b) => severityRank(b.severity) - severityRank(a.severity) || a.path.localeCompare(b.path) || a.line - b.line,
    );

  const failOn = config.failOn;
  const verdict = failOn !== 'never' && findings.some((finding) => atLeast(finding.severity, failOn)) ? 'fail' : 'pass';

  const files: FileSummary[] = changeSet.files
    .filter((file) => !excluded.some((entry) => entry.path === file.path))
    .map((file) => ({
      path: file.path,
      status: file.status,
      ...countChanges(file),
      reviewedByRules: scriptKind(file.path) !== undefined && file.content !== undefined,
      reviewedByLlm: llmReviewed.has(file.path),
    }));

  return {
    meta: {
      title: changeSet.title,
      description: changeSet.description,
      origin: changeSet.origin,
      generatedAt: now().toISOString(),
      provider: provider ? { name: provider.name, model: provider.model, external: provider.external } : null,
      minSeverity: config.minSeverity,
      failOn,
    },
    verdict,
    summary: summaries.join(' '),
    findings,
    files,
    excluded,
    notices,
    stats: { grounding, redactions, injectionSignals, belowThreshold: all.length - kept.length, duplicatesMerged },
    usage,
  };
}
