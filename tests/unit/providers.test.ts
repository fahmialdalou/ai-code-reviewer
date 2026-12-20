import { describe, expect, it, vi } from 'vitest';
import { anthropicProvider } from '../../src/llm/providers/anthropic.js';
import { geminiProvider } from '../../src/llm/providers/gemini.js';
import { ProviderError } from '../../src/llm/providers/http.js';
import { mockProvider } from '../../src/llm/providers/mock.js';
import { openAiProvider } from '../../src/llm/providers/openai.js';
import type { ReviewRequest } from '../../src/llm/types.js';

const request: ReviewRequest = {
  system: 'system prompt',
  user: 'user prompt',
  files: [{ path: 'src/a.ts', rendered: '', addedLines: new Map([[3, 'const x = req.body.amount;']]) }],
  maxOutputTokens: 1000,
};
const signal = new AbortController().signal;

function fakeFetch(...responses: Array<{ status?: number; body: unknown; headers?: Record<string, string> }>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = vi.fn((url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('unexpected request');
    return Promise.resolve(
      new Response(typeof next.body === 'string' ? next.body : JSON.stringify(next.body), {
        status: next.status ?? 200,
        headers: next.headers ?? {},
      }),
    );
  });
  return { fetchImpl: fn as unknown as typeof fetch, calls };
}

const body = (call: { init: RequestInit }) => JSON.parse(call.init.body as string) as Record<string, any>;

describe('anthropic provider', () => {
  it('sends a Messages request with a JSON schema output format and parses the text block', async () => {
    const { fetchImpl, calls } = fakeFetch({
      body: {
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: '{"summary":"ok","findings":[]}' }],
        usage: { input_tokens: 12, output_tokens: 5 },
      },
    });
    const result = await anthropicProvider({ apiKey: 'test-key', fetchImpl }).review(request, signal);

    expect(calls[0]?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(calls[0]?.init.headers).toMatchObject({
      authorization: 'Bearer test-key',
      'anthropic-version': '2026-10-21',
    });
    expect(body(calls[0]!)).toMatchObject({
      model: 'claude-sonnet-5-5',
      max_tokens: 1000,
      system: 'system prompt',
      messages: [{ role: 'user', content: 'user prompt' }],
      output_config: { format: { type: 'json_schema' } },
    });
    expect(result).toEqual({ raw: '{"summary":"ok","findings":[]}', usage: { inputTokens: 12, outputTokens: 5 } });
  });

  it('turns up-front thinking off for the default model so thinking cannot use up max_tokens', async () => {
    const ok = { body: { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"summary":"","findings":[]}' }] } };
    const first = fakeFetch(ok);
    await anthropicProvider({ apiKey: 'k', fetchImpl: first.fetchImpl }).review(request, signal);
    expect(body(first.calls[0]!)['thinking']).toEqual({ type: 'between_tools' });

    const other = fakeFetch(ok);
    await anthropicProvider({ apiKey: 'k', model: 'claude-opus-5-5', fetchImpl: other.fetchImpl }).review(
      request,
      signal,
    );
    expect(body(other.calls[0]!)['thinking']).toBeUndefined();
  });

  it('refuses output that did not finish normally', async () => {
    const { fetchImpl } = fakeFetch({
      body: { stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"summ' }] },
    });
    await expect(anthropicProvider({ apiKey: 'k', fetchImpl }).review(request, signal)).rejects.toThrow(
      /stop_reason=max_tokens/,
    );
  });

  it('retries rate limits and surfaces permanent errors without request content', async () => {
    const { fetchImpl, calls } = fakeFetch(
      { status: 429, body: 'slow down', headers: { 'retry-after': '0' } },
      { status: 400, body: '{"error":"bad request"}' },
    );
    const error = await anthropicProvider({ apiKey: 'k', fetchImpl })
      .review(request, signal)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).status).toBe(400);
    expect((error as Error).message).not.toContain('user prompt');
    expect(calls).toHaveLength(2);
  });
});

describe('openai provider', () => {
  it('uses strict json_schema response format', async () => {
    const { fetchImpl, calls } = fakeFetch({
      body: {
        choices: [{ finish_reason: 'stop', message: { content: '{"summary":"","findings":[]}' } }],
        usage: { prompt_tokens: 7, completion_tokens: 3 },
      },
    });
    const result = await openAiProvider({ apiKey: 'k', model: 'some-model', fetchImpl }).review(request, signal);
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(body(calls[0]!)['response_format']).toMatchObject({ type: 'json_schema', json_schema: { strict: true } });
    expect(result.usage).toEqual({ inputTokens: 7, outputTokens: 3 });
  });

  it('reports refusals', async () => {
    const { fetchImpl } = fakeFetch({
      body: { choices: [{ finish_reason: 'stop', message: { content: null, refusal: 'no' } }] },
    });
    await expect(openAiProvider({ apiKey: 'k', model: 'm', fetchImpl }).review(request, signal)).rejects.toThrow(
      /refused/,
    );
  });
});

describe('gemini provider', () => {
  it('requests JSON output with the API key header', async () => {
    const { fetchImpl, calls } = fakeFetch({
      body: {
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"summary":"","findings":[]}' }] } }],
        usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 2 },
      },
    });
    await geminiProvider({ apiKey: 'k', model: 'some-model', fetchImpl }).review(request, signal);
    expect(calls[0]?.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/some-model:generateContent');
    expect(calls[0]?.init.headers).toMatchObject({ 'x-goog-api-key': 'k' });
    expect(body(calls[0]!)['generationConfig']).toMatchObject({ responseMimeType: 'application/json' });
  });
});

describe('mock provider', () => {
  it('is deterministic and offline', async () => {
    const provider = mockProvider();
    const first = await provider.review(request, signal);
    const second = await provider.review(request, signal);
    expect(first).toEqual(second);
    expect(provider.external).toBe(false);
    expect(JSON.parse(String(first.raw)).findings[0]).toMatchObject({
      path: 'src/a.ts',
      line: 3,
      title: 'Request input used without validation',
    });
  });
});
