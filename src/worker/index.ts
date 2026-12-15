import { handleApi } from './api';
import type { Env } from './env';
import { runScheduledIngest } from './ingest';

export { BoardHub } from './hub';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/api/') || pathname.startsWith('/__dev/')) {
      return handleApi(request, env);
    }
    return env.ASSETS.fetch(request);
  },

  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      runScheduledIngest(env, {
        fetch: (input, init) => fetch(input, init),
        now: () => new Date(),
      }),
    );
  },
} satisfies ExportedHandler<Env>;
