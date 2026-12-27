import type { Env, NetStats } from './types';
import { chain, type Ctx } from './chain';
import { kvGet, kvSet } from './kv';
import { recordStats } from './history';
import { day } from './format';
import { C } from './coin';
import { indexMweb } from './mwebflow';
import { warmCharts } from './space';
import { accessHeaders } from './access';
import { pruneWhales, relabelWhales, scanWhales, whaleScanDue } from './whales';
import { tfetch } from './health';
import { snapshotToday, syncDaily } from './daily';
import { postWhaleAlerts } from './bots';

const UA = { 'user-agent': 'scryptscan/1.0', accept: 'application/json' };
const now = () => Math.floor(Date.now() / 1000);

// ---------- rich list ----------

type RichIn = { address: string; balance: number; d24?: number; d7?: number; info?: { tx_count: number; received: number; sent: number; first_seen: number | null; last_active: number | null } };
const SO = 'https://sochain.com/api/v3';
const soHeaders = (env: Env) => ({ ...UA, ...(env.SOCHAIN_KEY ? { 'API-KEY': env.SOCHAIN_KEY } : {}) });
const coins = (v: string | null | undefined) => {
  if (!v) return 0;
  const [w, f = ''] = v.split('.');
  return Number(w) * 1e8 + Number(f.padEnd(8, '0').slice(0, 8));
};

const signedCoins = (v: string) => (v.startsWith('-') ? -coins(v.slice(1)) : coins(v));

/** SoChain v3 rich list: top 1,000 with tx counts and first/last activity. */
async function fromSoChainApi(env: Env, pages: number): Promise<RichIn[]> {
  const out: RichIn[] = [];
  for (let p = 1; p <= pages; p++) {
    const res = await tfetch(`${SO}/rich_list/${C.sochain}?page=${p}&page_size=100`, { headers: soHeaders(env) });
    if (!res.ok) throw new Error(`sochain rich_list ${res.status} at page ${p}`);
    const j = (await res.json()) as {
      data: {
        supply: string;
        rows: { address: string; balance: string; delta_24h?: string; delta_7d?: string; tx_count: number; received: string; sent: string; first_seen: { time: number } | null; last_seen: { time: number } | null }[];
      };
    };
    if (p === 1 && j.data.supply) {
      await kvSet(env.DB, 'supply', coins(j.data.supply));
      // The exact decimal string too: Dogecoin's supply in koinu is past 2^53 and loses digits as a number.
      await kvSet(env.DB, 'supply:raw', j.data.supply);
    }
    if (!j.data.rows?.length) break;
    for (const r of j.data.rows)
      out.push({
        address: r.address,
        balance: coins(r.balance),
        d24: r.delta_24h ? signedCoins(r.delta_24h) : undefined,
        d7: r.delta_7d ? signedCoins(r.delta_7d) : undefined,
        info: { tx_count: r.tx_count, received: coins(r.received), sent: coins(r.sent), first_seen: r.first_seen?.time ?? null, last_active: r.last_seen?.time ?? null },
      });
  }
  return out;
}

/** Blockchair: addresses sorted by balance desc, 100 per page (offset up to 10,000). */
async function fromBlockchair(env: Env, first: number, pages: number): Promise<RichIn[]> {
  const out: RichIn[] = [];
  for (let p = first; p < first + pages; p++) {
    const key = env.BLOCKCHAIR_KEY ? `&key=${env.BLOCKCHAIR_KEY}` : '';
    const res = await tfetch(`https://api.blockchair.com/${C.slug}/addresses?limit=100&offset=${p * 100}${key}`, { headers: UA });
    if (!res.ok) throw new Error(`blockchair ${res.status} at page ${p}`);
    const j = (await res.json()) as { data: { address: string; balance: number }[] };
    if (!j.data?.length) break;
    out.push(...j.data);
  }
  return out;
}

/** Last resort: SoChain's server-rendered rich list (top 100 per page). */
async function fromSoChainHtml(pages: number): Promise<RichIn[]> {
  const out: RichIn[] = [];
  const net = C.sochain.toLowerCase();
  for (let p = 1; p <= pages; p++) {
    const res = await tfetch(`https://sochain.com/${net}/rich-list${p > 1 ? `?page=${p}` : ''}`, {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; scryptscan/1.0)' },
    });
    if (!res.ok) break;
    const html = await res.text();
    const re = new RegExp(`href="/${net}/address/([A-Za-z0-9]+)"[^>]*>[^<]*</a></td>\\s*<td class="b r">([\\d,]+(?:\\.\\d+)?)`, 'g');
    let m: RegExpExecArray | null;
    let n = 0;
    while ((m = re.exec(html))) {
      out.push({ address: m[1], balance: coins(m[2].replace(/,/g, '')) });
      n++;
    }
    if (!n) break;
  }
  return out;
}

/** Our own indexer (indexer/): full address-balance table built from our Blockbook node. */
async function fromIndexer(env: Env, offset: number, count: number): Promise<RichIn[]> {
  const base = env.INDEXER_URL!.replace(/\/$/, '');
  const headers = { ...UA, ...accessHeaders(env), ...(env.INDEXER_TOKEN ? { 'x-indexer-token': env.INDEXER_TOKEN } : {}) };
  const out: RichIn[] = [];
  for (let off = offset; off < offset + count; off += 1000) {
    const res = await tfetch(`${base}/v1/${C.id}/richlist?offset=${off}&limit=${Math.min(1000, offset + count - off)}`, { headers, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`indexer richlist ${res.status} at offset ${off}`);
    const j = (await res.json()) as { items: { address: string; kind: string; balance_sats: string; tx_count: number }[] };
    // Bare multisig rows (#multisig:a,b) are ranked by the indexer but are not addresses: skip them here.
    for (const r of j.items) if (r.kind === 'address') out.push({ address: r.address, balance: Number(r.balance_sats) });
    if (j.items.length < 1000) break;
  }
  return out;
}

const TOP = 1000; // refreshed hourly
const MAX_RANK = 10_000; // ranks 1,001-10,000 come from rich_deep, refreshed daily

async function fetchTop(env: Env): Promise<{ rows: RichIn[]; source: string }> {
  let rows: RichIn[] = [];
  let source = 'sochain-api';
  const attempts: [string, () => Promise<RichIn[]>][] = [
    ...(env.INDEXER_URL ? ([['indexer', () => fromIndexer(env, 0, TOP)]] as [string, () => Promise<RichIn[]>][]) : []),
    ['sochain-api', () => fromSoChainApi(env, TOP / 100)],
    ['blockchair', () => fromBlockchair(env, 0, TOP / 100)],
    ['sochain', () => fromSoChainHtml(TOP / 100)],
  ];
  for (const [name, fn] of attempts) {
    try {
      rows = await fn();
    } catch (e) {
      console.warn(name, 'failed', String(e));
      rows = [];
    }
    source = name;
    if (rows.length >= 100) break;
  }
  if (rows.length < 50) throw new Error(`rich list refresh got only ${rows.length} rows`);
  const seen = new Set<string>();
  rows = rows
    .filter((r) => (seen.has(r.address) ? false : (seen.add(r.address), true)))
    .sort((a, b) => b.balance - a.balance)
    .slice(0, TOP);
  return { rows, source };
}

/**
 * Refresh the top 1,000 and merge it with the deep tier into rich_list (up to 10,000 ranks).
 * Only ranks whose address or balance changed are written, and daily snapshots are only
 * written when a balance moved, so an hourly refresh costs a few hundred row writes.
 */
export async function refreshRichList(env: Env): Promise<{ count: number; top: number; source: string; written: number }> {
  const { rows: top, source } = await fetchTop(env);
  const t = now();
  const today = day(t);
  const db = env.DB;

  const [{ results: old }, { results: deep }, { results: snap }] = await Promise.all([
    db.prepare('SELECT rank, address, balance FROM rich_list ORDER BY rank').all<{ rank: number; address: string; balance: number }>(),
    db.prepare('SELECT address, balance FROM rich_deep').all<{ address: string; balance: number }>(),
    db.prepare('SELECT address, balance FROM rich_daily WHERE day = ?').bind(today).all<{ address: string; balance: number }>(),
  ]);

  // Anything we hold at a top-tier balance that the fresh top list no longer has has dropped
  // (or emptied). Its old balance is wrong: look up the real one, or leave it out until the
  // next deep pass finds it.
  const inTop = new Set(top.map((r) => r.address));
  const cutoff = top[top.length - 1].balance;
  const stale = new Set<string>();
  for (const r of [...old, ...deep]) if (!inTop.has(r.address) && r.balance >= cutoff) stale.add(r.address);
  const fixed = new Map<string, number>();
  const budget = C.id === 'ltc' ? 25 : 4;
  for (const a of [...stale].slice(0, budget)) {
    try {
      const st = await chain.address(a);
      fixed.set(a, st.chain_stats.funded_txo_sum - st.chain_stats.spent_txo_sum);
    } catch {}
  }
  const deepWrites: D1PreparedStatement[] = [];
  const upDeep = db.prepare('INSERT INTO rich_deep (address, balance, seen_at) VALUES (?, ?, ?) ON CONFLICT(address) DO UPDATE SET balance = excluded.balance, seen_at = excluded.seen_at');
  const delDeep = db.prepare('DELETE FROM rich_deep WHERE address = ?');
  for (const [a, b] of fixed) deepWrites.push(b > 0 ? upDeep.bind(a, b, t) : delDeep.bind(a));

  const merged: RichIn[] = [...top];
  const seen = new Set(inTop);
  for (const r of deep) {
    if (seen.has(r.address)) continue;
    if (stale.has(r.address) && !fixed.has(r.address)) continue;
    const b = fixed.get(r.address) ?? r.balance;
    if (b > 0) merged.push({ address: r.address, balance: b }), seen.add(r.address);
  }
  for (const [a, b] of fixed) if (!seen.has(a) && b > 0) merged.push({ address: a, balance: b }), seen.add(a);
  // A short top fetch (source trouble) keeps the previous ranks it did not cover.
  if (top.length < TOP) for (const r of old) if (!seen.has(r.address) && !stale.has(r.address)) merged.push({ address: r.address, balance: r.balance }), seen.add(r.address);
  merged.sort((a, b) => b.balance - a.balance);
  merged.length = Math.min(merged.length, MAX_RANK);

  const stmts: D1PreparedStatement[] = [...deepWrites];
  const put = db.prepare('INSERT OR REPLACE INTO rich_list (rank, address, balance, updated_at) VALUES (?, ?, ?, ?)');
  const daily = db.prepare(
    'INSERT INTO rich_daily (day, address, rank, balance) VALUES (?, ?, ?, ?) ON CONFLICT(day, address) DO UPDATE SET rank = excluded.rank, balance = excluded.balance',
  );
  const info = db.prepare(
    `INSERT INTO address_info (address, tx_count, received, sent, first_seen, last_active, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(address) DO UPDATE SET tx_count = excluded.tx_count, received = excluded.received, sent = excluded.sent,
       first_seen = COALESCE(excluded.first_seen, address_info.first_seen), last_active = excluded.last_active, updated_at = excluded.updated_at`,
  );
  // Backfill yesterday / last week from the source's own 24h and 7d deltas so changes show
  // from the first day; real daily snapshots win once they exist (rank 0 = not observed).
  const back = db.prepare('INSERT INTO rich_daily (day, address, rank, balance) VALUES (?, ?, 0, ?) ON CONFLICT(day, address) DO NOTHING');
  const yday = day(t - 86400);
  const wk = day(t - 7 * 86400);
  const snapMap = new Map(snap.map((r) => [r.address, r.balance]));
  let written = 0;
  merged.forEach((r, i) => {
    const rank = i + 1;
    const o = old[i];
    if (!o || o.rank !== rank || o.address !== r.address || o.balance !== r.balance) {
      stmts.push(put.bind(rank, r.address, r.balance, t));
      written++;
    }
    if (snapMap.get(r.address) !== r.balance) stmts.push(daily.bind(today, r.address, rank, r.balance));
    if (r.d24 !== undefined) stmts.push(back.bind(yday, r.address, r.balance - r.d24));
    if (r.d7 !== undefined) stmts.push(back.bind(wk, r.address, r.balance - r.d7));
    if (r.info) stmts.push(info.bind(r.address, r.info.tx_count, r.info.received, r.info.sent, r.info.first_seen, r.info.last_active, t));
  });
  stmts.push(db.prepare('DELETE FROM rich_list WHERE rank > ?').bind(merged.length));
  for (let i = 0; i < stmts.length; i += 400) await db.batch(stmts.slice(i, i + 400));
  await kvSet(db, 'richlist:meta', { source, count: merged.length, top: top.length, at: t });
  return { count: merged.length, top: top.length, source, written };
}

type DeepState = { cursor: number | null; started: number; done_at: number | null; pages: number };

/** Blockchair addresses at or below a balance, richest first (keyset paging: no offset ties). */
async function blockchairBelow(env: Env, max: number, exact = false, offset = 0): Promise<RichIn[]> {
  const key = env.BLOCKCHAIR_KEY ? `&key=${env.BLOCKCHAIR_KEY}` : '';
  const q = exact ? `${max}` : `..${max}`;
  const res = await tfetch(`https://api.blockchair.com/${C.slug}/addresses?q=balance(${q})&limit=100&offset=${offset}${key}`, { headers: UA });
  if (!res.ok) throw new Error(`blockchair ${res.status} below ${max}`);
  const j = (await res.json()) as { data: { address: string; balance: number }[] | null };
  return j.data ?? [];
}

/**
 * Walk ranks 1,001 to ~10,000 a few pages per run (one pass a day), storing balances in
 * rich_deep. Paging is by balance (`balance <= cursor`) rather than offset, because offset
 * pages repeat and skip addresses that share a round balance. When a pass completes, addresses
 * it did not see are dropped and the merged list is rebuilt.
 */
export async function refreshDeep(env: Env, maxPages = 6): Promise<{ pages: number; cursor: number | null; seen?: number; done?: boolean }> {
  const db = env.DB;
  const t = now();
  let st = (await kvGet<DeepState>(db, 'deep:state'))?.v ?? { cursor: null, started: 0, done_at: null, pages: 0 };
  if (env.INDEXER_URL) {
    // Our own indexer serves ranks 1,001-10,000 in nine requests: refresh the whole tier hourly.
    if (st.done_at && t - st.done_at < 3300) return { pages: 0, cursor: null };
    try {
      const rows = await fromIndexer(env, TOP, MAX_RANK - TOP);
      if (rows.length > 100) {
        // Diffed writes: only new or changed balances, then drop addresses that left the tier.
        const { results: have } = await db.prepare('SELECT address, balance FROM rich_deep').all<{ address: string; balance: number }>();
        const prev = new Map(have.map((r) => [r.address, r.balance]));
        const keep = new Set(rows.map((r) => r.address));
        const up = db.prepare('INSERT INTO rich_deep (address, balance, seen_at) VALUES (?, ?, ?) ON CONFLICT(address) DO UPDATE SET balance = excluded.balance, seen_at = excluded.seen_at');
        const changed = rows.filter((r) => prev.get(r.address) !== r.balance);
        for (let i = 0; i < changed.length; i += 500) await db.batch(changed.slice(i, i + 500).map((r) => up.bind(r.address, r.balance, t)));
        const gone = have.filter((r) => !keep.has(r.address)).map((r) => r.address);
        const del = db.prepare('DELETE FROM rich_deep WHERE address = ?');
        for (let i = 0; i < gone.length; i += 500) await db.batch(gone.slice(i, i + 500).map((a) => del.bind(a)));
        await kvSet(db, 'deep:state', { cursor: null, started: t, done_at: t, pages: Math.ceil(rows.length / 1000) });
        await refreshRichList(env).catch((e) => console.error('rebuild after deep pass failed', String(e)));
        return { pages: Math.ceil(rows.length / 1000), cursor: null, seen: rows.length, done: true };
      }
    } catch (e) {
      console.warn('indexer deep tier failed, falling back to Blockchair', String(e));
    }
  }
  if (st.cursor === null || st.cursor === undefined) {
    if (st.done_at && t - st.done_at < 22 * 3600) return { pages: 0, cursor: null };
    const edge = await db.prepare('SELECT balance FROM rich_list WHERE rank <= ? ORDER BY rank DESC LIMIT 1').bind(TOP).first<{ balance: number }>();
    if (!edge) return { pages: 0, cursor: null }; // no top tier yet
    st = { cursor: edge.balance, started: t, done_at: st.done_at, pages: 0 };
  }
  const up = db.prepare('INSERT INTO rich_deep (address, balance, seen_at) VALUES (?, ?, ?) ON CONFLICT(address) DO UPDATE SET balance = excluded.balance, seen_at = excluded.seen_at');
  const count = async () => (await db.prepare('SELECT COUNT(*) AS n FROM rich_deep WHERE seen_at >= ?').bind(st.started).first<{ n: number }>())?.n ?? 0;
  let pages = 0;
  let finished = false;
  try {
    while (pages < maxPages && !finished) {
      const cur: number = st.cursor!;
      let rows = await blockchairBelow(env, cur);
      pages++;
      if (rows.length && rows.every((r) => r.balance === rows[0].balance)) {
        // A tie group wider than a page: take all of it, then step below it.
        const b = rows[0].balance;
        for (let off = 100; rows.length === off && pages < maxPages + 3; off += 100) {
          rows = rows.concat(await blockchairBelow(env, b, true, off));
          pages++;
        }
        st.cursor = b - 1;
      } else if (rows.length) {
        // Next page starts at the last balance again (inclusive) so its whole tie group is fetched.
        st.cursor = rows[rows.length - 1].balance;
      }
      if (rows.length) await db.batch(rows.map((r) => up.bind(r.address, r.balance, t)));
      st.pages++;
      if (rows.length < 100 || st.cursor! <= 0 || st.pages >= 140 || (await count()) >= MAX_RANK - TOP + 100) finished = true;
    }
  } catch (e) {
    console.warn('deep page failed', String(e));
  }
  let seen: number | undefined;
  if (finished) {
    // Not seen this pass (and not re-checked since it started): fell out of the top ~10,000.
    await db.prepare('DELETE FROM rich_deep WHERE seen_at < ?').bind(st.started).run();
    seen = await count();
    st = { cursor: null, started: st.started, done_at: t, pages: st.pages };
  }
  await kvSet(db, 'deep:state', st);
  if (finished) await refreshRichList(env).catch((e) => console.error('rebuild after deep pass failed', String(e)));
  return { pages, cursor: st.cursor, seen, done: finished };
}

// ---------- address enrichment ----------

/** Fill address_info for rich-list addresses: top 1,000 daily, deeper ranks weekly, new ones first. */
export async function enrichAddresses(env: Env, limit = 20): Promise<number> {
  const { results } = await env.DB.prepare(
    `SELECT r.address FROM rich_list r LEFT JOIN address_info i ON i.address = r.address
     WHERE i.address IS NULL OR (r.rank <= ? AND i.updated_at < ?) OR i.updated_at < ?
     ORDER BY r.rank > ?, i.address IS NOT NULL, r.rank LIMIT ?`,
  )
    .bind(TOP, now() - 86400, now() - 7 * 86400, TOP, limit)
    .all<{ address: string }>();
  let n = 0;
  for (const { address } of results) {
    try {
      const [st, page] = await Promise.all([chain.address(address), chain.addressTxs(address, undefined)]);
      const confirmed = page.txs.filter((t) => t.status.confirmed);
      const last = confirmed[0]?.status.block_time ?? null;
      // first_seen is only exact when the whole history fits in one page
      const first = st.chain_stats.tx_count <= confirmed.length ? confirmed[confirmed.length - 1]?.status.block_time ?? null : null;
      await env.DB.prepare(
        `INSERT INTO address_info (address, tx_count, received, sent, first_seen, last_active, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(address) DO UPDATE SET tx_count = excluded.tx_count, received = excluded.received, sent = excluded.sent,
           first_seen = COALESCE(excluded.first_seen, address_info.first_seen), last_active = excluded.last_active, updated_at = excluded.updated_at`,
      )
        .bind(address, st.chain_stats.tx_count, st.chain_stats.funded_txo_sum, st.chain_stats.spent_txo_sum, first, last, now())
        .run();
      n++;
    } catch (e) {
      console.warn('enrich failed', address, String(e));
    }
  }
  return n;
}

// ---------- network stats ----------

export async function refreshStats(env: Env): Promise<NetStats> {
  const prev = (await kvGet<NetStats>(env.DB, 'stats'))?.v;
  const [tip, price, hr, mp] = await Promise.allSettled([chain.tipHeight(), chain.prices(), chain.hashrate(), chain.mempool()]);
  let bc: Record<string, any> | null = null;
  // Blockchair stats are slow-moving; refresh at most every 30 min.
  const bcPrev = await kvGet<Record<string, any>>(env.DB, 'blockchair:stats');
  if (!bcPrev || now() - bcPrev.updated_at > 1800) {
    try {
      const res = await tfetch(`https://api.blockchair.com/${C.slug}/stats`, { headers: UA });
      if (res.ok) {
        bc = ((await res.json()) as { data: Record<string, any> }).data;
        await kvSet(env.DB, 'blockchair:stats', bc);
      }
    } catch {}
  }
  bc ??= bcPrev?.v ?? null;
  const s: NetStats = {
    height: tip.status === 'fulfilled' ? tip.value : prev?.height ?? 0,
    price_usd: price.status === 'fulfilled' ? price.value.USD : prev?.price_usd ?? 0,
    supply: bc?.circulation ?? prev?.supply ?? 0,
    hashrate: hr.status === 'fulfilled' ? hr.value.currentHashrate : prev?.hashrate ?? 0,
    difficulty: hr.status === 'fulfilled' ? hr.value.currentDifficulty : prev?.difficulty ?? 0,
    tx_24h: bc?.transactions_24h ?? prev?.tx_24h ?? 0,
    volume_24h: bc?.volume_24h ?? prev?.volume_24h ?? 0,
    mempool_count: mp.status === 'fulfilled' ? mp.value.count : prev?.mempool_count ?? 0,
    mempool_vsize: mp.status === 'fulfilled' ? mp.value.vsize : prev?.mempool_vsize ?? 0,
    hodling_addresses: bc?.hodling_addresses ?? prev?.hodling_addresses ?? 0,
    median_fee_24h: bc?.median_transaction_fee_24h ?? prev?.median_fee_24h ?? 0,
    updated_at: now(),
  };
  // Blockchair price is a fallback if litecoinspace prices are down
  if (!s.price_usd && bc?.market_price_usd) s.price_usd = bc.market_price_usd;
  // Blockchair often refuses Cloudflare egress. Supply comes from the SoChain rich list (or,
  // for Litecoin, the halving schedule); 24h tx count from SoChain's hourly chart; 24h volume
  // is extrapolated from recent blocks when the source exposes block output totals.
  const soSupply = (await kvGet<number>(env.DB, 'supply'))?.v;
  if (soSupply) s.supply = soSupply;
  else if (!bc && s.height && C.id === 'ltc') s.supply = supplyAt(s.height);
  if (!bc) {
    let exactTx = false;
    try {
      const t = now();
      const res = await tfetch(`https://sochain.com/api/v3/charts/${C.sochain}/tx_count/hour?from=${t - 86400}&to=${t}`, { headers: soHeaders(env) });
      if (res.ok) {
        const pts = ((await res.json()) as { data: { points: { v: number }[] } }).data.points.slice(-24);
        if (pts.length >= 20) {
          s.tx_24h = pts.reduce((a, p) => a + p.v, 0);
          exactTx = true;
        }
      }
    } catch {}
    try {
      const bl = await chain.blocks();
      const span = bl[0].timestamp - bl[bl.length - 1].timestamp;
      if (span > 0) {
        const blocksDay = Math.min(86400 / C.blockSeconds * 2, 86400 / (span / (bl.length - 1)));
        const avgTx = bl.reduce((a, b) => a + b.tx_count, 0) / bl.length;
        const avgOut = bl.reduce((a, b) => a + (b.extras?.totalOutputAmt ?? 0), 0) / bl.length;
        if (!exactTx) {
          s.tx_24h = Math.round(avgTx * blocksDay);
          s.tx_estimated = true;
        }
        s.volume_24h = avgOut ? Math.round(avgOut * blocksDay) : 0;
        s.estimated = true;
      }
    } catch {}
  }
  await kvSet(env.DB, 'stats', s);
  await recordStats(env.DB, s).catch((e) => console.error('stats history', String(e)));
  return s;
}

/** Litecoin issuance: 50 LTC per block, halving every 840,000 blocks (genesis output unspendable). */
export function supplyAt(height: number): number {
  let total = 0;
  let subsidy = 50 * 1e8;
  let remaining = height + 1; // blocks 0..height
  while (remaining > 0 && subsidy > 0) {
    const n = Math.min(remaining, 840_000);
    total += n * subsidy;
    remaining -= n;
    subsidy = Math.floor(subsidy / 2);
  }
  return total - 50 * 1e8; // genesis coinbase is unspendable
}

export async function getStats(env: Env, ctx?: Ctx): Promise<NetStats | null> {
  const r = await kvGet<NetStats>(env.DB, 'stats');
  if (r && now() - r.updated_at < (C.id === 'ltc' ? 120 : 900)) return r.v;
  // Stale or missing: refresh in the background, serve what we have.
  if (r) {
    ctx?.waitUntil(refreshStats(env).catch(() => {}));
    return r.v;
  }
  try {
    return await refreshStats(env);
  } catch {
    return null;
  }
}

export async function runScheduled(env: Env, cron: string): Promise<void> {
  const meta = await kvGet<{ at: number }>(env.DB, 'richlist:meta');
  const due = !meta || now() - meta.v.at > 3300;
  if (cron === '7 * * * *' || due) {
    try {
      console.log('richlist', await refreshRichList(env));
    } catch (e) {
      console.error('richlist failed', String(e));
    }
  }
  if (cron === '*/5 * * * *') {
    // SoChain's keyless quota is 2,500 calls a day per IP: Dogecoin refreshes less often.
    const minute = new Date().getUTCMinutes();
    if (C.id === 'ltc' || env.SOCHAIN_KEY || minute % 15 < 5) await refreshStats(env).catch((e) => console.error('stats failed', String(e)));
    console.log('enriched', await enrichAddresses(env, C.id === 'ltc' ? 30 : 3));
    console.log('deep', await refreshDeep(env).catch((e) => String(e)));
    if (C.id === 'ltc') console.log('mweb', await indexMweb(env).catch((e) => String(e)));
    if (C.id === 'ltc') console.log('charts', await warmCharts(2).catch((e) => String(e)));
    if (whaleScanDue(env)) console.log('whales', await scanWhales(env).catch((e) => String(e)));
    const bots = await postWhaleAlerts(env).catch((e) => String(e));
    if (bots) console.log('whale bots', bots);
  }
  if (cron === '7 * * * *') console.log('whales relabel', await relabelWhales(env).catch((e) => String(e)));
  if (cron === '7 * * * *') {
    // Daily history: SoChain's daily series every 6 hours (self-throttled), today's row from our stats hourly.
    console.log('daily', await syncDaily(env).catch((e) => String(e)));
    await snapshotToday(env, (await kvGet<NetStats>(env.DB, 'stats'))?.v ?? null).catch((e) => console.error('daily snapshot', String(e)));
  }
  if (cron === '7 * * * *' && new Date().getUTCHours() === 3) {
    await env.DB.prepare('DELETE FROM rich_daily WHERE day < ?').bind(day(now() - 400 * 86400)).run();
    await pruneWhales(env).catch((e) => console.error('whale prune failed', String(e)));
  }
}
