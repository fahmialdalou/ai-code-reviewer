import { RESPONSE_JSON_SCHEMA } from '../schema.js';
import type { ProviderResult, ReviewProvider, ReviewRequest } from '../types.js';
import { ProviderError, postJson, type FetchLike } from './http.js';

type GenerateResponse = {
  candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string }> } }>;
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
};

// Gemini's responseSchema uses an OpenAPI subset rather than JSON Schema, so the schema is given in
// the prompt and JSON mode is requested; the response is validated locally like every provider's.
export function geminiProvider(options: {
  apiKey: string;
  model: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
}): ReviewProvider {
  const baseUrl = options.baseUrl ?? 'https://generativelanguage.googleapis.com';
  return {
    name: 'gemini',
    model: options.model,
    external: true,
    async review(request: ReviewRequest, signal: AbortSignal): Promise<ProviderResult> {
      const data = (await postJson(
        options.fetchImpl ?? fetch,
        `${baseUrl}/v1beta/models/${encodeURIComponent(options.model)}:generateContent`,
        { 'x-goog-api-key': options.apiKey },
        {
          systemInstruction: {
            parts: [
              { text: `${request.system}\n\nJSON schema for the response:\n${JSON.stringify(RESPONSE_JSON_SCHEMA)}` },
            ],
          },
          contents: [{ role: 'user', parts: [{ text: request.user }] }],
          generationConfig: { responseMimeType: 'application/json', maxOutputTokens: request.maxOutputTokens },
        },
        signal,
      )) as GenerateResponse;

      const candidate = data.candidates?.[0];
      if (candidate?.finishReason !== 'STOP') {
        throw new ProviderError(`Gemini response ended with finishReason=${String(candidate?.finishReason)}`);
      }
      const text = candidate.content?.parts?.map((part) => part.text ?? '').join('') ?? '';
      return {
        raw: text,
        usage: {
          inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
          outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
        },
      };
    },
  };
}
