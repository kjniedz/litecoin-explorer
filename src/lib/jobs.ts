import type { Env, NetStats } from './types';
import { chain, type Ctx } from './chain';
import { kvGet, kvSet } from './kv';
import { day } from './format';
import { C } from './coin';

const UA = { 'user-agent': 'scrypt-explorer/1.0', accept: 'application/json' };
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
    const res = await fetch(`${SO}/rich_list/${C.sochain}?page=${p}&page_size=100`, { headers: soHeaders(env) });
    if (!res.ok) throw new Error(`sochain rich_list ${res.status} at page ${p}`);
    const j = (await res.json()) as {
      data: {
        supply: string;
        rows: { address: string; balance: string; delta_24h?: string; delta_7d?: string; tx_count: number; received: string; sent: string; first_seen: { time: number } | null; last_seen: { time: number } | null }[];
      };
    };
    if (p === 1 && j.data.supply) await kvSet(env.DB, 'supply', coins(j.data.supply));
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

/** Blockchair: addresses sorted by balance desc, 100 per page. */
async function fromBlockchair(env: Env, pages: number): Promise<RichIn[]> {
  const out: RichIn[] = [];
  for (let p = 0; p < pages; p++) {
    const key = env.BLOCKCHAIR_KEY ? `&key=${env.BLOCKCHAIR_KEY}` : '';
    const res = await fetch(`https://api.blockchair.com/${C.slug}/addresses?limit=100&offset=${p * 100}${key}`, { headers: UA });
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
    const res = await fetch(`https://sochain.com/${net}/rich-list${p > 1 ? `?page=${p}` : ''}`, {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; scrypt-explorer/1.0)' },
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

export async function refreshRichList(env: Env): Promise<{ count: number; source: string }> {
  let rows: RichIn[] = [];
  let source = 'sochain-api';
  const attempts: [string, () => Promise<RichIn[]>][] = [
    ['sochain-api', () => fromSoChainApi(env, 10)],
    ['blockchair', () => fromBlockchair(env, 10)],
    ['sochain', () => fromSoChainHtml(10)],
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

  // de-dupe and sort defensively
  const seen = new Set<string>();
  rows = rows
    .filter((r) => (seen.has(r.address) ? false : (seen.add(r.address), true)))
    .sort((a, b) => b.balance - a.balance)
    .slice(0, 1000);

  const t = now();
  const today = day(t);
  const stmts: D1PreparedStatement[] = [env.DB.prepare('DELETE FROM rich_list')];
  const ins = env.DB.prepare('INSERT INTO rich_list (rank, address, balance, updated_at) VALUES (?, ?, ?, ?)');
  const daily = env.DB.prepare(
    'INSERT INTO rich_daily (day, address, rank, balance) VALUES (?, ?, ?, ?) ON CONFLICT(day, address) DO UPDATE SET rank = excluded.rank, balance = excluded.balance',
  );
  const info = env.DB.prepare(
    `INSERT INTO address_info (address, tx_count, received, sent, first_seen, last_active, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(address) DO UPDATE SET tx_count = excluded.tx_count, received = excluded.received, sent = excluded.sent,
       first_seen = COALESCE(excluded.first_seen, address_info.first_seen), last_active = excluded.last_active, updated_at = excluded.updated_at`,
  );
  // Backfill yesterday / last week from the source's own 24h and 7d deltas so changes show
  // from the first day; real daily snapshots win once they exist (rank 0 = not observed).
  const back = env.DB.prepare('INSERT INTO rich_daily (day, address, rank, balance) VALUES (?, ?, 0, ?) ON CONFLICT(day, address) DO NOTHING');
  const yday = day(t - 86400);
  const wk = day(t - 7 * 86400);
  rows.forEach((r, i) => {
    if (r.d24 !== undefined) stmts.push(back.bind(yday, r.address, r.balance - r.d24));
    if (r.d7 !== undefined) stmts.push(back.bind(wk, r.address, r.balance - r.d7));
    stmts.push(ins.bind(i + 1, r.address, r.balance, t));
    stmts.push(daily.bind(today, r.address, i + 1, r.balance));
    if (r.info) stmts.push(info.bind(r.address, r.info.tx_count, r.info.received, r.info.sent, r.info.first_seen, r.info.last_active, t));
  });
  // D1 batch limit is generous but keep chunks reasonable
  for (let i = 0; i < stmts.length; i += 400) await env.DB.batch(stmts.slice(i, i + 400));
  await kvSet(env.DB, 'richlist:meta', { source, count: rows.length, at: t });
  return { count: rows.length, source };
}

// ---------- address enrichment ----------

/** Fill address_info for rich-list addresses the rich list source did not cover. */
export async function enrichAddresses(env: Env, limit = 20): Promise<number> {
  const { results } = await env.DB.prepare(
    `SELECT r.address FROM rich_list r LEFT JOIN address_info i ON i.address = r.address
     WHERE i.address IS NULL OR i.updated_at < ? ORDER BY r.rank ASC LIMIT ?`,
  )
    .bind(now() - 86400, limit)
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
      const res = await fetch(`https://api.blockchair.com/${C.slug}/stats`, { headers: UA });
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
      const res = await fetch(`https://sochain.com/api/v3/charts/${C.sochain}/tx_count/hour?from=${t - 86400}&to=${t}`, { headers: soHeaders(env) });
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
    console.log('enriched', await enrichAddresses(env, C.id === 'ltc' ? 20 : 3));
  }
}
