// Family dashboard data for the hub: one small summary per chain site. The Esplora-style chains
// (Bellscoin, Pepecoin, Dingocoin) are read through their sources with a short timeout, and the last
// good answer is kept in the hub's kv table so a slow or down upstream never blanks the hub.
import { CHAINS } from '../esplora/config';
import { sourceFor, type Ctx } from '../esplora/source';
import type { SiteId } from './sites';
import { kvGet, kvSet } from './kv';

export interface AltSummary {
  height: number;
  priceUsd: number | null;
  mempool: number | null;
  at: number; // when this summary was read upstream
}

const FRESH = 120; // seconds a stored summary is served without asking upstream
// A summary older than 30 minutes is labelled Cached on the hub tile.
const TIMEOUT = 2500;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

/** Summary for one alt chain: a fresh kv copy, else a stale copy (refreshed in the background), else upstream now. */
export async function altSummary(db: D1Database, id: SiteId, ctx: Ctx): Promise<{ s: AltSummary | null; stale: boolean }> {
  const conf = CHAINS[id];
  if (!conf) return { s: null, stale: false };
  const key = `hub:alt:${id}`;
  const prev = (await kvGet<AltSummary>(db, key).catch(() => null))?.v ?? null;
  const now = Math.floor(Date.now() / 1000);
  if (prev && now - prev.at < FRESH) return { s: prev, stale: false };
  const refresh = async (): Promise<AltSummary> => {
    const st = await withTimeout(sourceFor(conf, ctx).stats(), TIMEOUT);
    const s: AltSummary = { height: st.height, priceUsd: st.priceUsd ?? prev?.priceUsd ?? null, mempool: st.mempoolCount, at: Math.floor(Date.now() / 1000) };
    await kvSet(db, key, s).catch(() => {});
    return s;
  };
  // Stale copy: serve it now and refresh in the background, so a slow upstream never delays the hub.
  if (prev) {
    ctx.waitUntil(refresh().catch(() => {}));
    return { s: prev, stale: now - prev.at > 30 * 60 };
  }
  try {
    return { s: await refresh(), stale: false };
  } catch {
    return { s: null, stale: false };
  }
}
