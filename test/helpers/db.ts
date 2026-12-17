import { env } from 'cloudflare:workers';

export async function clearDatabase(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM calls'),
    env.DB.prepare('DELETE FROM feed_status'),
    env.DB.prepare('DELETE FROM summaries'),
  ]);
}

export async function countCalls(board: string): Promise<number> {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM calls WHERE board = ?')
    .bind(board)
    .first<{ n: number }>();
  return row?.n ?? 0;
}
