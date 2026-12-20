import { readFile } from 'node:fs/promises';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { SEVERITIES } from './types.js';

const severity = z.enum(SEVERITIES);

const pricing = z.object({
  inputPerMillionTokens: z.number().nonnegative(),
  outputPerMillionTokens: z.number().nonnegative(),
});

export const configSchema = z
  .object({
    minSeverity: severity.default('info'),
    failOn: severity.or(z.literal('never')).default('high'),
    exclude: z
      .array(z.string())
      .default([
        '**/*.lock',
        '**/pnpm-lock.yaml',
        '**/package-lock.json',
        '**/dist/**',
        '**/build/**',
        '**/*.min.js',
        '**/*.snap',
        '**/generated/**',
      ]),
    maxFileBytes: z.number().int().positive().default(200_000),
    rules: z
      .record(
        z.string(),
        z.union([z.boolean(), z.object({ enabled: z.boolean().default(true), severity: severity.optional() })]),
      )
      .default({}),
    llm: z
      .object({
        provider: z.enum(['none', 'mock', 'openai', 'anthropic', 'gemini']).default('mock'),
        model: z.string().optional(),
        focus: z
          .array(z.enum(['correctness', 'security', 'performance', 'maintainability', 'defensive']))
          .default(['correctness', 'security', 'performance', 'maintainability', 'defensive']),
        instructions: z.string().max(2_000).optional(),
        maxFindingsPerFile: z.number().int().min(1).max(50).default(8),
        timeoutMs: z.number().int().min(1_000).max(300_000).default(60_000),
      })
      .default({
        provider: 'mock',
        focus: ['correctness', 'security', 'performance', 'maintainability', 'defensive'],
        maxFindingsPerFile: 8,
        timeoutMs: 60_000,
      }),
    budget: z
      .object({
        maxInputTokensPerRequest: z.number().int().min(1_000).default(24_000),
        maxOutputTokensPerRequest: z.number().int().min(256).default(4_000),
        maxTotalInputTokens: z.number().int().min(1_000).default(120_000),
        maxRequests: z.number().int().min(1).default(8),
        maxCostUsd: z.number().nonnegative().optional(),
        pricing: pricing.optional(),
      })
      .refine((budget) => budget.maxCostUsd === undefined || budget.pricing !== undefined, {
        error: 'maxCostUsd needs pricing, otherwise the cost cannot be estimated',
        path: ['pricing'],
      })
      .default({
        maxInputTokensPerRequest: 24_000,
        maxOutputTokensPerRequest: 4_000,
        maxTotalInputTokens: 120_000,
        maxRequests: 8,
      }),
    privacy: z
      .object({
        allowExternalProviders: z.boolean().default(false),
        allowPrivateRepositories: z.boolean().default(false),
        redactSecrets: z.boolean().default(true),
      })
      .default({ allowExternalProviders: false, allowPrivateRepositories: false, redactSecrets: true }),
  })
  .strict();

export type Config = z.infer<typeof configSchema>;

export const defaultConfig = (): Config => configSchema.parse({});

export class ConfigError extends Error {
  override name = 'ConfigError';
}

export function parseConfig(raw: unknown, origin = 'config'): Config {
  const result = configSchema.safeParse(raw ?? {});
  if (!result.success) throw new ConfigError(`Invalid ${origin}:\n${z.prettifyError(result.error)}`);
  return result.data;
}

export const CONFIG_FILES = ['.ai-review.yml', '.ai-review.yaml'] as const;

export function parseConfigText(text: string, origin: string): Config {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (error) {
    throw new ConfigError(`${origin} is not valid YAML: ${(error as Error).message}`);
  }
  return parseConfig(raw ?? {}, origin);
}

export async function loadConfig(path: string | undefined): Promise<Config> {
  const candidates = path ? [path] : CONFIG_FILES;
  for (const candidate of candidates) {
    let text: string;
    try {
      text = await readFile(candidate, 'utf8');
    } catch (error) {
      if (path) throw new ConfigError(`Cannot read config file ${candidate}: ${(error as Error).message}`);
      continue;
    }
    return parseConfigText(text, candidate);
  }
  return defaultConfig();
}

export function ruleSettings(
  config: Config,
): Record<string, { enabled: boolean; severity?: (typeof SEVERITIES)[number] | undefined }> {
  return Object.fromEntries(
    Object.entries(config.rules).map(([id, value]) => [
      id,
      typeof value === 'boolean' ? { enabled: value } : { enabled: value.enabled, severity: value.severity },
    ]),
  );
}
