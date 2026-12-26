export async function kvGet<T>(db: D1Database, k: string): Promise<{ v: T; updated_at: number } | null> {
  const r = await db.prepare('SELECT v, updated_at FROM kv WHERE k = ?').bind(k).first<{ v: string; updated_at: number }>();
  return r ? { v: JSON.parse(r.v) as T, updated_at: r.updated_at } : null;
}

export async function kvSet(db: D1Database, k: string, v: unknown): Promise<void> {
  await db
    .prepare('INSERT INTO kv (k, v, updated_at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at')
    .bind(k, JSON.stringify(v), Math.floor(Date.now() / 1000))
    .run();
}
