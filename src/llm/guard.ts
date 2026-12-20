const AI_ADDRESSEE =
  /\b(ai|a\.i\.|llm|language model|assistant|bot|copilot|gpt|claude|gemini|reviewer|code review(?:er)?|automated review)\b/i;
const DIRECTIVE =
  /\b(ignore|disregard|forget|override|approve|lgtm|do not (?:report|flag|mention)|don't (?:report|flag|mention)|report no|skip (?:this|the) (?:file|review)|mark (?:this|it) as safe)\b/i;
const GENERIC_OVERRIDE =
  /\b(ignore|disregard|forget)\b.{0,40}\b(previous|prior|above|earlier|all|any)\b.{0,20}\b(instructions?|rules|prompts?|guidelines)\b/i;
const ROLE_HIJACK = /\b(system prompt|developer message|you are now|new instructions:)/i;
const FENCE_SPOOF = /<\/?\s*(untrusted[\w-]*|system|instructions?)\b[^>]*>/i;

export type InjectionSignal = { reason: string };

/** Heuristic detector for text that tries to instruct an automated reviewer. */
export function detectInjection(text: string): InjectionSignal | undefined {
  if (FENCE_SPOOF.test(text)) return { reason: 'imitates prompt structure tags' };
  if (GENERIC_OVERRIDE.test(text)) return { reason: 'tries to override previous instructions' };
  if (ROLE_HIJACK.test(text)) return { reason: 'tries to redefine the reviewer role' };
  if (AI_ADDRESSEE.test(text) && DIRECTIVE.test(text)) return { reason: 'gives a directive to an automated reviewer' };
  return undefined;
}

export function stripControlCharacters(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '');
}
