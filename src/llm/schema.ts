import { z } from 'zod';
import { CATEGORIES, SEVERITIES } from '../core/types.js';

// Hand-written so the same schema works for every provider's structured-output mode: all fields
// required, optional values expressed as nullable, no additional properties.
export const RESPONSE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'findings'],
  properties: {
    summary: { type: 'string', description: 'Two or three sentences on the overall change and its main risks.' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['path', 'line', 'severity', 'category', 'title', 'explanation', 'suggestion', 'suggested_code'],
        properties: {
          path: { type: 'string' },
          line: { type: 'integer', description: 'A line number that is marked as added (+) in the diff.' },
          severity: { type: 'string', enum: [...SEVERITIES] },
          category: { type: 'string', enum: [...CATEGORIES] },
          title: { type: 'string' },
          explanation: { type: 'string' },
          suggestion: { type: ['string', 'null'] },
          suggested_code: { type: ['string', 'null'] },
        },
      },
    },
  },
} as const;

export const modelResponseSchema = z.object({
  summary: z.string().max(2_000),
  findings: z
    .array(
      z.object({
        path: z.string().max(1_000),
        line: z.number().int().positive(),
        // Lower-cased before validation: structured outputs can return enum values in a different case.
        severity: z.preprocess(
          (value) => (typeof value === 'string' ? value.toLowerCase() : value),
          z.enum(SEVERITIES),
        ),
        category: z.preprocess(
          (value) => (typeof value === 'string' ? value.toLowerCase() : value),
          z.enum(CATEGORIES),
        ),
        title: z.string().min(1).max(200),
        explanation: z.string().min(1).max(4_000),
        suggestion: z.string().max(4_000).nullable(),
        suggested_code: z.string().max(4_000).nullable(),
      }),
    )
    .max(200),
});
