import type { Config } from '../../core/config.js';
import { ConfigError } from '../../core/config.js';
import type { ReviewProvider } from '../types.js';
import { anthropicProvider } from './anthropic.js';
import { geminiProvider } from './gemini.js';
import { requireKey } from './http.js';
import { mockProvider } from './mock.js';
import { openAiProvider } from './openai.js';

export function createProvider(config: Config, env: NodeJS.ProcessEnv = process.env): ReviewProvider | undefined {
  const { provider, model } = config.llm;
  switch (provider) {
    case 'none':
      return undefined;
    case 'mock':
      return mockProvider();
    case 'anthropic':
      return anthropicProvider({ apiKey: requireKey('ANTHROPIC_API_KEY', env), model });
    case 'openai':
      if (!model) throw new ConfigError('llm.model is required for the openai provider');
      return openAiProvider({ apiKey: requireKey('OPENAI_API_KEY', env), model });
    case 'gemini':
      if (!model) throw new ConfigError('llm.model is required for the gemini provider');
      return geminiProvider({ apiKey: requireKey('GEMINI_API_KEY', env), model });
  }
}
