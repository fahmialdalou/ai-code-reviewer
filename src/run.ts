import type { Config } from './core/config.js';
import type { ChangeSet } from './diff/types.js';
import { createProvider } from './llm/providers/index.js';
import { ProviderError } from './llm/providers/http.js';
import type { ReviewProvider } from './llm/types.js';
import { review, type ReviewResult } from './review/pipeline.js';

export type RunOptions = {
  config: Config;
  env?: NodeJS.ProcessEnv;
  /** Fall back to rules-only when the provider's API key is missing (e.g. pull requests from forks). */
  fallbackWithoutKey?: boolean;
  provider?: ReviewProvider;
};

export async function runReview(changeSet: ChangeSet, options: RunOptions): Promise<ReviewResult> {
  let provider = options.provider;
  let fallbackNotice: string | undefined;
  if (!provider) {
    try {
      provider = createProvider(options.config, options.env);
    } catch (error) {
      if (!(options.fallbackWithoutKey && error instanceof ProviderError)) throw error;
      fallbackNotice = `Model review skipped: ${error.message}. Only AST rules and the injection guard ran.`;
    }
  }
  const result = await review(changeSet, { config: options.config, provider });
  if (fallbackNotice) result.notices.unshift(fallbackNotice);
  return result;
}
