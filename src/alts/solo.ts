// Solo block registry: blocks found by solo miners on Litecoin, DigiByte (scrypt) and the merge-mined
// chains, plus every block no known pool claims.
//
// Litecoin: litecoinspace.org groups blocks by coinbase tag. Its "unknown" bucket holds every block no
// pool regex matches, and solo services have their own buckets (solopool.org). Both come with the
// coinbase payout address, which is the finder's own address on a solo pool or a solo node.
// DigiByte: five algorithms share one chain; the algo sits in version bits 8-11 (0 = scrypt). We read
// every scrypt block's coinbase from digiexplorer.info (esplora), store its pool in aux_blocks for the
// pool share, and keep solo and unidentified ones here.
// Merge-mined chains: the hourly pool watch sample (src/alts/pools.ts) adds its solo and unknown blocks.
import { classify, tagText, UNKNOWN_POOL } from './pools';
export { classify, cleanTag, type Classified } from './pools';
import { RateLimited, UpstreamNotFound, type Run } from './http';

export type SoloKind = 'solo' | 'unknown';

const hexToBytes = (h: string) => {
  const out = new Uint8Array(Math.floor(h.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
};

export interface SoloRow {
  chain: string;
  height: number;
  time: number;
  hash: string | null;
  address: string | null;
  tag: string | null;
  kind: SoloKind;
  via: string | null;
  reward: number | null;
}

const now = () => Math.floor(Date.now() / 1000);

async function putSolo(db: D1Database, rows: SoloRow[]): Promise<void> {
  if (!rows.length) return;
  const st = db.prepare('INSERT OR REPLACE INTO solo_blocks (chain, height, time, hash, address, tag, kind, via, reward) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (let i = 0; i < rows.length; i += 50)
    await db.batch(rows.slice(i, i + 50).map((r) => st.bind(r.chain, r.height, r.time, r.hash, r.address, r.tag, r.kind, r.via, r.reward)));
}

async function getState(db: D1Database, chain: string): Promise<{ height: number; data: Record<string, unknown> } | null> {
  const r = await db.prepare('SELECT height, data FROM solo_state WHERE chain = ?').bind(chain).first<{ height: number; data: string | null }>();
  return r ? { height: r.height, data: r.data ? JSON.parse(r.data) : {} } : null;
}
async function setState(db: D1Database, chain: string, height: number, data: Record<string, unknown>): Promise<void> {
  await db.prepare('INSERT OR REPLACE INTO solo_state (chain, height, data, updated_at) VALUES (?, ?, ?, ?)').bind(chain, height, JSON.stringify(data), now()).run();
}

// ---------- Litecoin (litecoinspace.org) ----------

const SPACE = 'https://litecoinspace.org/api/v1/mining/pool';
/** litecoinspace pool slugs whose blocks are solo or unclaimed. */
const LTC_SLUGS = ['unknown', 'solopoolorg'];

interface SpaceBlock {
  id: string;
  height: number;
  timestamp: number;
  extras?: { coinbaseRaw?: string; coinbaseAddress?: string | null; reward?: number };
}

function ltcRow(b: SpaceBlock, slug: string): SoloRow | null {
  const tag = b.extras?.coinbaseRaw ? tagText(hexToBytes(b.extras.coinbaseRaw), 100) : '';
  const c = slug === 'solopoolorg' ? ({ kind: 'solo', via: 'solopool.org' } as const) : classify(tag);
  if (c.kind === 'pool') return null; // a pool litecoinspace does not know yet
  return {
    chain: 'ltc',
    height: b.height,
    time: b.timestamp,
    hash: b.id,
    address: b.extras?.coinbaseAddress ?? null,
    tag: tag || null,
    kind: c.kind,
    via: c.kind === 'solo' ? c.via : null,
    reward: typeof b.extras?.reward === 'number' ? b.extras.reward / 1e8 : null,
  };
}

/**
 * Newest blocks of each solo or unclaimed bucket. With `backfill`, keeps paging back (100 blocks a
 * request) past what is stored, until `untilTime` or the budget runs out.
 */
export async function soloLtc(db: D1Database, run: Run, opts: { backfill?: boolean; untilTime?: number } = {}): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const slug of LTC_SLUGS) {
    let stored = 0;
    let before: number | null = null;
    if (opts.backfill) {
      // Each bucket pages back from its own oldest row: solopool.org rows come from their own bucket, the rest from "unknown".
      const oldest = await db
        .prepare(`SELECT MIN(height) AS h FROM solo_blocks WHERE chain = 'ltc' AND ${slug === 'solopoolorg' ? "via = 'solopool.org'" : "(via IS NULL OR via != 'solopool.org')"}`)
        .first<{ h: number | null }>();
      before = oldest?.h ?? null;
    }
    try {
      for (let page = 0; page < (opts.backfill ? 200 : 1); page++) {
        if (run.left() <= 0) break;
        const list: SpaceBlock[] = await run.json<SpaceBlock[]>(`${SPACE}/${slug}/blocks${before ? '/' + (before - 1) : ''}`);
        if (!list.length) break;
        const rows = list.map((b) => ltcRow(b, slug)).filter((r): r is SoloRow => !!r);
        await putSolo(db, rows);
        stored += rows.length;
        before = Math.min(...list.map((b) => b.height));
        if (opts.untilTime && Math.min(...list.map((b) => b.timestamp)) < opts.untilTime) break;
        if (list.length < 10) break;
      }
      out[slug] = { stored, oldest: before };
    } catch (e) {
      out[slug] = { stored, error: e instanceof Error ? e.message : String(e) };
    }
  }
  return out;
}

// ---------- DigiByte scrypt (digiexplorer.info) ----------

const DGB = 'https://digiexplorer.info/api';
/** DigiByte algo field: version bits 8-11. 0 = scrypt. */
export const dgbAlgo = (version: number) => (version >>> 8) & 0xf;
/** First run starts this many blocks back (all algos, about 15 s each: half a day). */
const DGB_START_BACK = 3000;

interface EsBlock {
  id: string;
  height: number;
  version: number;
  timestamp: number;
  difficulty: number;
}
interface EsTx {
  vin: { scriptsig?: string; is_coinbase?: boolean }[];
  vout: { value: number; scriptpubkey_address?: string }[];
}

export interface DgbState {
  difficulty: number | null;
  reward: number | null;
  height: number | null;
  price: number | null;
  priceAt: number | null;
  [k: string]: unknown;
}

async function dgbPrice(run: Run): Promise<number | null> {
  try {
    const j = await run.json<{ digibyte?: { usd?: number } }>('https://api.coingecko.com/api/v3/simple/price?ids=digibyte&vs_currencies=usd');
    if (j.digibyte?.usd && j.digibyte.usd > 0) return j.digibyte.usd;
  } catch {
    /* fall through to CoinPaprika */
  }
  try {
    const t = await run.json<{ quotes?: { USD?: { price?: number } } }>('https://api.coinpaprika.com/v1/tickers/dgb-digibyte?quotes=USD');
    const p = t.quotes?.USD?.price;
    return typeof p === 'number' && p > 0 ? p : null;
  } catch {
    return null;
  }
}

/**
 * Reads every block since the cursor, keeps the scrypt ones: pool share in aux_blocks (chain 'dgb'),
 * solo and unidentified ones in solo_blocks, and the newest scrypt difficulty and reward in solo_state.
 */
export async function soloDgb(db: D1Database, run: Run): Promise<Record<string, unknown>> {
  const st = await getState(db, 'dgb');
  const data = (st?.data ?? {}) as DgbState;
  const tip = Number((await run.get(`${DGB}/blocks/tip/height`)).trim());
  if (!Number.isInteger(tip) || tip <= 0) throw new Error('bad DigiByte tip');
  let cursor = st?.height ?? tip - DGB_START_BACK;
  if (tip - cursor > 50_000) cursor = tip - DGB_START_BACK; // too far behind to catch up: restart near the tip
  let scrypt = 0;
  let solo = 0;
  let pools = 0;
  let err: string | null = null;
  try {
    while (cursor < tip && run.left() > 3) {
      const top = Math.min(tip, cursor + 10);
      const list = (await run.json<EsBlock[]>(`${DGB}/blocks/${top}`)).filter((b) => b.height > cursor && b.height <= top);
      const sc = list.filter((b) => dgbAlgo(b.version) === 0).sort((a, b) => a.height - b.height);
      const soloRows: SoloRow[] = [];
      const poolStmts: D1PreparedStatement[] = [];
      const putPool = db.prepare('INSERT OR REPLACE INTO aux_blocks (chain, height, time, pool, tag) VALUES (?, ?, ?, ?, ?)');
      let done = top;
      for (const b of sc) {
        if (run.left() <= 1) {
          done = b.height - 1;
          break;
        }
        const txs = await run.json<EsTx[]>(`${DGB}/block/${b.id}/txs`);
        const cb = txs[0];
        const tag = cb?.vin?.[0]?.scriptsig ? tagText(hexToBytes(cb.vin[0].scriptsig), 100) : '';
        const c = classify(tag);
        const pool = c.kind === 'pool' ? c.name : c.kind === 'solo' ? c.via : UNKNOWN_POOL;
        poolStmts.push(putPool.bind('dgb', b.height, b.timestamp, pool, c.kind === 'unknown' ? tag.slice(0, 60) || null : null));
        pools++;
        scrypt++;
        if (c.kind !== 'pool') {
          const payout = (cb?.vout ?? []).filter((o) => o.scriptpubkey_address).sort((x, y) => y.value - x.value)[0];
          soloRows.push({
            chain: 'dgb',
            height: b.height,
            time: b.timestamp,
            hash: b.id,
            address: payout?.scriptpubkey_address ?? null,
            tag: tag || null,
            kind: c.kind,
            via: c.kind === 'solo' ? c.via : null,
            reward: cb ? cb.vout.reduce((a, o) => a + o.value, 0) / 1e8 : null,
          });
          solo++;
        }
        data.difficulty = b.difficulty;
        data.height = b.height;
        if (cb) data.reward = cb.vout.reduce((a, o) => a + o.value, 0) / 1e8;
      }
      if (poolStmts.length) await db.batch(poolStmts);
      await putSolo(db, soloRows);
      cursor = done;
      if (done < top) break;
    }
  } catch (e) {
    if (e instanceof RateLimited || e instanceof UpstreamNotFound) err = e.message;
    else err = e instanceof Error ? e.message : String(e);
  }
  if (!data.priceAt || now() - data.priceAt > 1800) {
    const p = await dgbPrice(run);
    if (p) {
      data.price = p;
      data.priceAt = now();
    }
  }
  await setState(db, 'dgb', cursor, data);
  return { tip, cursor, behind: tip - cursor, scrypt, solo, pools, error: err };
}

// ---------- reads ----------

export async function dgbState(db: D1Database): Promise<DgbState | null> {
  const s = await getState(db, 'dgb').catch(() => null);
  return s ? (s.data as DgbState) : null;
}

export interface SoloQuery {
  chain?: string;
  since?: number;
  until?: number;
  kind?: SoloKind;
  address?: string;
  limit?: number;
  before?: { time: number; chain: string; height: number };
}

export async function soloBlocks(db: D1Database, q: SoloQuery = {}): Promise<SoloRow[]> {
  const where: string[] = [];
  const args: unknown[] = [];
  if (q.chain) where.push('chain = ?'), args.push(q.chain);
  if (q.since) where.push('time >= ?'), args.push(q.since);
  if (q.until) where.push('time < ?'), args.push(q.until);
  if (q.kind) where.push('kind = ?'), args.push(q.kind);
  if (q.address) where.push('address = ?'), args.push(q.address);
  const sql = `SELECT chain, height, time, hash, address, tag, kind, via, reward FROM solo_blocks ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY time DESC LIMIT ?`;
  return (await db.prepare(sql).bind(...args, Math.min(q.limit ?? 50, 500)).all<SoloRow>().catch(() => ({ results: [] as SoloRow[] }))).results;
}

export async function soloBlock(db: D1Database, chain: string, height: number): Promise<SoloRow | null> {
  return db.prepare('SELECT chain, height, time, hash, address, tag, kind, via, reward FROM solo_blocks WHERE chain = ? AND height = ?').bind(chain, height).first<SoloRow>().catch(() => null);
}

export interface SoloFinder {
  chain: string;
  address: string;
  blocks: number;
  solo: number;
  first: number;
  last: number;
  via: string | null;
  tag: string | null;
}

/** Addresses with the most blocks, per chain. */
export async function soloFinders(db: D1Database, chain: string, opts: { since?: number; kind?: SoloKind; limit?: number } = {}): Promise<SoloFinder[]> {
  const sql = `SELECT chain, address, COUNT(*) AS blocks, SUM(kind = 'solo') AS solo, MIN(time) AS first, MAX(time) AS last, MAX(via) AS via, MAX(tag) AS tag
    FROM solo_blocks WHERE chain = ? AND address IS NOT NULL AND time >= ? ${opts.kind ? 'AND kind = ?' : ''}
    GROUP BY address ORDER BY blocks DESC, last DESC LIMIT ?`;
  const args: unknown[] = [chain, opts.since ?? 0];
  if (opts.kind) args.push(opts.kind);
  args.push(opts.limit ?? 25);
  return (await db.prepare(sql).bind(...args).all<SoloFinder>().catch(() => ({ results: [] as SoloFinder[] }))).results;
}

export interface SoloMonth {
  month: string; // YYYY-MM
  chain: string;
  solo: number;
  unknown: number;
}

export async function soloMonths(db: D1Database, months = 12): Promise<SoloMonth[]> {
  const since = now() - months * 31 * 86400;
  return (
    await db
      .prepare("SELECT strftime('%Y-%m', time, 'unixepoch') AS month, chain, SUM(kind = 'solo') AS solo, SUM(kind = 'unknown') AS unknown FROM solo_blocks WHERE time >= ? GROUP BY month, chain ORDER BY month")
      .bind(since)
      .all<SoloMonth>()
      .catch(() => ({ results: [] as SoloMonth[] }))
  ).results;
}

export interface SoloCoverage {
  chain: string;
  blocks: number;
  oldest: number | null;
  newest: number | null;
}

export async function soloCoverage(db: D1Database): Promise<SoloCoverage[]> {
  return (
    await db
      .prepare('SELECT chain, COUNT(*) AS blocks, MIN(time) AS oldest, MAX(time) AS newest FROM solo_blocks GROUP BY chain')
      .all<SoloCoverage>()
      .catch(() => ({ results: [] as SoloCoverage[] }))
  ).results;
}

/** DigiByte scrypt pool share over the last `days` days, from aux_blocks. */
export async function dgbPoolShare(db: D1Database, days = 7): Promise<{ total: number; rows: { pool: string; blocks: number; share: number }[]; unknownTags: { tag: string; n: number }[] }> {
  const since = now() - days * 86400;
  const [rows, tags] = await Promise.all([
    db.prepare("SELECT pool, COUNT(*) AS blocks FROM aux_blocks WHERE chain = 'dgb' AND time >= ? GROUP BY pool ORDER BY blocks DESC").bind(since).all<{ pool: string; blocks: number }>(),
    db.prepare("SELECT tag, COUNT(*) AS n FROM aux_blocks WHERE chain = 'dgb' AND time >= ? AND tag IS NOT NULL GROUP BY tag ORDER BY n DESC LIMIT 8").bind(since).all<{ tag: string; n: number }>(),
  ]).catch(() => [{ results: [] }, { results: [] }] as never);
  const total = rows.results.reduce((a: number, r: { blocks: number }) => a + r.blocks, 0);
  return { total, rows: rows.results.map((r: { pool: string; blocks: number }) => ({ ...r, share: total ? r.blocks / total : 0 })), unknownTags: tags.results };
}
