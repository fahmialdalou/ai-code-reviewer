export type SecretPattern = { name: string; pattern: RegExp };

// Patterns for credentials with a recognisable shape. Deliberately specific: a noisy secret
// detector trains people to ignore it.
const PRIVATE_KEY_BEGIN = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g;
const PRIVATE_KEY_END = /-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_MATERIAL = /[A-Za-z0-9+/=]{16,}/g;

export const SECRET_PATTERNS: SecretPattern[] = [
  { name: 'AWS access key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: 'GitHub token', pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/g },
  { name: 'Stripe live key', pattern: /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b/g },
  { name: 'Slack token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  { name: 'Anthropic API key', pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'OpenAI API key', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/g },
  { name: 'Google API key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: 'Private key', pattern: PRIVATE_KEY_BEGIN },
];

export function findSecrets(text: string): Array<{ name: string; index: number }> {
  const hits: Array<{ name: string; index: number }> = [];
  for (const { name, pattern } of SECRET_PATTERNS) {
    for (const match of text.matchAll(pattern)) hits.push({ name, index: match.index });
  }
  return hits;
}

/**
 * Key bodies span many lines, and the text may carry per-line prefixes (diff markers, line
 * numbers), so blocks are redacted line by line between the BEGIN and END markers.
 */
function redactKeyBlocks(text: string): { text: string; redactions: number } {
  let redactions = 0;
  let inside = false;
  const lines = text.split('\n').map((line) => {
    if (!inside && new RegExp(PRIVATE_KEY_BEGIN.source).test(line)) {
      inside = true;
      redactions += 1;
      return PRIVATE_KEY_END.test(line) ? ((inside = false), line.replace(KEY_MATERIAL, '[REDACTED]')) : line;
    }
    if (!inside) return line;
    if (PRIVATE_KEY_END.test(line)) inside = false;
    return line.replace(KEY_MATERIAL, '[REDACTED]');
  });
  return { text: lines.join('\n'), redactions };
}

export function redactSecrets(text: string): { text: string; redactions: number } {
  const blocks = redactKeyBlocks(text);
  let redactions = blocks.redactions;
  let result = blocks.text;
  for (const { pattern } of SECRET_PATTERNS) {
    if (pattern === PRIVATE_KEY_BEGIN) continue;
    result = result.replace(pattern, () => {
      redactions += 1;
      return '[REDACTED]';
    });
  }
  return { text: result, redactions };
}
