import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';
import { CALL_TYPE_SLUGS } from '../../src/shared/call-types';

const callTypes = defineCollection({
  loader: glob({ pattern: '*.md', base: './site/src/content/call-types' }),
  schema: z.object({
    /** One or two sentences; used as the page description and in the board's tooltips. */
    summary: z.string().min(40).max(220),
  }),
});

export const collections = { callTypes };

/** Every explainer file must correspond to a call type in the shared catalog. */
export function assertKnownCallType(id: string): void {
  if (!(CALL_TYPE_SLUGS as readonly string[]).includes(id)) {
    throw new Error(`Explainer "${id}" has no entry in src/shared/call-types.ts`);
  }
}
