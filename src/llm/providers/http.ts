export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export type FetchLike = typeof fetch;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason as Error);
      },
      { once: true },
    );
  });

/** POSTs JSON with bounded retries on 429/5xx. Error bodies are truncated and never include request content. */
export async function postJson(
  fetchImpl: FetchLike,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal,
  maxRetries = 2,
): Promise<unknown> {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    });
    if (response.ok) return response.json();

    const retryable = response.status === 429 || response.status >= 500;
    const detail = (await response.text().catch(() => '')).slice(0, 300);
    if (!retryable || attempt >= maxRetries) {
      throw new ProviderError(
        `Provider returned HTTP ${String(response.status)}: ${detail}`,
        response.status,
        retryable,
      );
    }
    const retryAfter = Number(response.headers.get('retry-after'));
    const delay =
      Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 30_000) : 1_000 * 2 ** attempt;
    await sleep(delay, signal);
  }
}

export function requireKey(name: string, env: NodeJS.ProcessEnv): string {
  const value = env[name];
  if (!value) throw new ProviderError(`${name} is not set`);
  return value;
}
