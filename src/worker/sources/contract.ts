import type { z } from 'zod';
import { FeedContractError } from './errors';
import type { ParseResult } from './types';

/** Above this share of invalid rows the feed is treated as changed rather than noisy. */
const MAX_REJECTED_SHARE = 0.2;
const MAX_ISSUES = 5;

export function parseRows<Schema extends z.ZodType>(
  label: string,
  schema: Schema,
  payload: unknown,
): ParseResult<z.output<Schema>> {
  if (!Array.isArray(payload)) {
    throw new FeedContractError(`${label}: expected a JSON array, got ${describe(payload)}`);
  }

  const rows: z.output<Schema>[] = [];
  const issues: string[] = [];
  for (const [index, item] of payload.entries()) {
    const result = schema.safeParse(item);
    if (result.success) {
      rows.push(result.data);
    } else if (issues.length < MAX_ISSUES) {
      const first = result.error.issues[0];
      const path = first?.path.join('.') || '(row)';
      issues.push(`row ${index}: ${path}: ${first?.message ?? 'invalid'}`);
    }
  }

  const rejected = payload.length - rows.length;
  if (payload.length > 0 && rejected / payload.length > MAX_REJECTED_SHARE) {
    throw new FeedContractError(
      `${label}: ${rejected} of ${payload.length} rows failed validation; the feed format may have changed. ${issues.join('; ')}`,
    );
  }
  return { rows, rejected, issues };
}

function describe(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'object') return 'an object';
  return typeof value;
}
