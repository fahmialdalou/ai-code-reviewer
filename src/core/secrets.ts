export type SecretPattern = { name: string; pattern: RegExp };

// Patterns for credentials with a recognisable shape. Deliberately specific: a noisy secret
// detector trains people to ignore it.
export const SECRET_PATTERNS: SecretPattern[] = [
  { name: 'AWS access key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: 'GitHub token', pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/g },
  { name: 'Stripe live key', pattern: /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b/g },
  { name: 'Slack token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  { name: 'Anthropic API key', pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'OpenAI API key', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/g },
  { name: 'Google API key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: 'Private key', pattern: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g },
];

export function findSecrets(text: string): Array<{ name: string; index: number }> {
  const hits: Array<{ name: string; index: number }> = [];
  for (const { name, pattern } of SECRET_PATTERNS) {
    for (const match of text.matchAll(pattern)) hits.push({ name, index: match.index });
  }
  return hits;
}

export function redactSecrets(text: string): { text: string; redactions: number } {
  let redactions = 0;
  let result = text;
  for (const { pattern } of SECRET_PATTERNS) {
    result = result.replace(pattern, () => {
      redactions += 1;
      return '[REDACTED]';
    });
  }
  return { text: result, redactions };
}
