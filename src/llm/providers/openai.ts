import { RESPONSE_JSON_SCHEMA } from '../schema.js';
import type { ProviderResult, ReviewProvider, ReviewRequest } from '../types.js';
import { ProviderError, postJson, type FetchLike } from './http.js';

type ChatResponse = {
  choices?: Array<{ finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
};

export function openAiProvider(options: {
  apiKey: string;
  model: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
}): ReviewProvider {
  const baseUrl = options.baseUrl ?? 'https://api.openai.com';
  return {
    name: 'openai',
    model: options.model,
    external: true,
    async review(request: ReviewRequest, signal: AbortSignal): Promise<ProviderResult> {
      const data = (await postJson(
        options.fetchImpl ?? fetch,
        `${baseUrl}/v1/chat/completions`,
        { authorization: `Bearer ${options.apiKey}` },
        {
          model: options.model,
          max_completion_tokens: request.maxOutputTokens,
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.user },
          ],
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'code_review', strict: true, schema: RESPONSE_JSON_SCHEMA },
          },
        },
        signal,
      )) as ChatResponse;

      const choice = data.choices?.[0];
      if (choice?.message?.refusal) throw new ProviderError(`OpenAI refused: ${choice.message.refusal.slice(0, 200)}`);
      if (choice?.finish_reason !== 'stop' || !choice.message?.content) {
        throw new ProviderError(`OpenAI response ended with finish_reason=${String(choice?.finish_reason)}`);
      }
      return {
        raw: choice.message.content,
        usage: { inputTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0 },
      };
    },
  };
}
