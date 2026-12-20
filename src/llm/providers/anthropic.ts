import { RESPONSE_JSON_SCHEMA } from '../schema.js';
import type { ProviderResult, ReviewProvider, ReviewRequest } from '../types.js';
import { ProviderError, postJson, type FetchLike } from './http.js';

type MessagesResponse = {
  stop_reason?: string;
  content?: Array<{ type: string; text?: string }>;
  usage?: { input_tokens?: number; output_tokens?: number };
};

export const ANTHROPIC_DEFAULT_MODEL = 'claude-sonnet-5-5';
export const ANTHROPIC_API_VERSION = '2026-10-21';

/**
 * Models that think by default count thinking against max_tokens, so a small review budget could
 * end in stop_reason=max_tokens before any JSON. A single-turn JSON review does not need it.
 * Claude Sonnet 5.5 turns up-front thinking off with `between_tools` (`disabled` is rejected).
 */
const UP_FRONT_THINKING_OFF: Record<string, { type: string }> = { 'claude-sonnet-5-5': { type: 'between_tools' } };

export function anthropicProvider(options: {
  apiKey: string;
  model?: string | undefined;
  baseUrl?: string;
  fetchImpl?: FetchLike;
}): ReviewProvider {
  const model = options.model ?? ANTHROPIC_DEFAULT_MODEL;
  const baseUrl = options.baseUrl ?? 'https://api.anthropic.com';
  return {
    name: 'anthropic',
    model,
    external: true,
    async review(request: ReviewRequest, signal: AbortSignal): Promise<ProviderResult> {
      const data = (await postJson(
        options.fetchImpl ?? fetch,
        `${baseUrl}/v1/messages`,
        { authorization: `Bearer ${options.apiKey}`, 'anthropic-version': ANTHROPIC_API_VERSION },
        {
          model,
          max_tokens: request.maxOutputTokens,
          system: request.system,
          messages: [{ role: 'user', content: request.user }],
          output_config: { format: { type: 'json_schema', schema: RESPONSE_JSON_SCHEMA } },
          ...(UP_FRONT_THINKING_OFF[model] ? { thinking: UP_FRONT_THINKING_OFF[model] } : {}),
        },
        signal,
      )) as MessagesResponse;

      // Structured output is only guaranteed when the model finished normally.
      if (data.stop_reason !== 'end_turn') {
        throw new ProviderError(`Anthropic response ended with stop_reason=${String(data.stop_reason)}`);
      }
      const text = data.content?.find((block) => block.type === 'text')?.text;
      if (text === undefined) throw new ProviderError('Anthropic response contained no text block');
      return {
        raw: text,
        usage: { inputTokens: data.usage?.input_tokens ?? 0, outputTokens: data.usage?.output_tokens ?? 0 },
      };
    },
  };
}
