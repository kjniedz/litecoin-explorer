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
const TIMEOUT = 2500;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

/** Summary for one alt chain: fresh kv copy, else upstream (stored for next time), else the stale copy. */
export async function altSummary(db: D1Database, id: SiteId, ctx: Ctx): Promise<{ s: AltSummary | null; stale: boolean }> {
  const conf = CHAINS[id];
  if (!conf) return { s: null, stale: false };
  const key = `hub:alt:${id}`;
  const prev = (await kvGet<AltSummary>(db, key).catch(() => null))?.v ?? null;
  const now = Math.floor(Date.now() / 1000);
  if (prev && now - prev.at < FRESH) return { s: prev, stale: false };
  try {
    const st = await withTimeout(sourceFor(conf, ctx).stats(), TIMEOUT);
    const s: AltSummary = { height: st.height, priceUsd: st.priceUsd ?? prev?.priceUsd ?? null, mempool: st.mempoolCount, at: now };
    ctx.waitUntil(kvSet(db, key, s).catch(() => {}));
    return { s, stale: false };
  } catch {
    return { s: prev, stale: !!prev };
  }
}
