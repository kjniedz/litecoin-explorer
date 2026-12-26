import type { Env, NetStats } from './types';
import { chain, type Ctx } from './chain';
import { kvGet, kvSet } from './kv';
import { day } from './format';

const UA = { 'user-agent': 'litecoin-explorer/1.0', accept: 'application/json' };
const now = () => Math.floor(Date.now() / 1000);

// ---------- rich list ----------

/** Blockchair: addresses sorted by balance desc, 100 per page. */
async function fromBlockchair(env: Env, pages: number): Promise<{ address: string; balance: number }[]> {
  const out: { address: string; balance: number }[] = [];
  for (let p = 0; p < pages; p++) {
    const key = env.BLOCKCHAIR_KEY ? `&key=${env.BLOCKCHAIR_KEY}` : '';
    const res = await fetch(`https://api.blockchair.com/litecoin/addresses?limit=100&offset=${p * 100}${key}`, { headers: UA });
    if (!res.ok) throw new Error(`blockchair ${res.status} at page ${p}`);
    const j = (await res.json()) as { data: { address: string; balance: number }[] };
    if (!j.data?.length) break;
    out.push(...j.data);
  }
  return out;
}

/** Fallback: SoChain's server-rendered rich list (top 100 per page). */
async function fromSoChain(pages: number): Promise<{ address: string; balance: number }[]> {
  const out: { address: string; balance: number }[] = [];
  for (let p = 1; p <= pages; p++) {
    const res = await fetch(`https://sochain.com/ltc/rich-list${p > 1 ? `?page=${p}` : ''}`, {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; litecoin-explorer/1.0)' },
    });
    if (!res.ok) break;
    const html = await res.text();
    const re = /href="\/ltc\/address\/([A-Za-z0-9]+)"[^>]*>[^<]*<\/a><\/td>\s*<td class="b r">([\d,]+(?:\.\d+)?)/g;
    let m: RegExpExecArray | null;
    let n = 0;
    while ((m = re.exec(html))) {
      const [whole, frac = ''] = m[2].replace(/,/g, '').split('.');
      out.push({ address: m[1], balance: Number(whole) * 1e8 + Number(frac.padEnd(8, '0').slice(0, 8)) });
      n++;
    }
    if (!n) break;
  }
  return out;
}

export async function refreshRichList(env: Env): Promise<{ count: number; source: string }> {
  let rows: { address: string; balance: number }[] = [];
  let source = 'blockchair';
  try {
    rows = await fromBlockchair(env, 10);
  } catch (e) {
    console.warn('blockchair failed', String(e));
  }
  if (rows.length < 100) {
    source = 'sochain';
    rows = await fromSoChain(10);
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
  rows.forEach((r, i) => {
    stmts.push(ins.bind(i + 1, r.address, r.balance, t));
    stmts.push(daily.bind(today, r.address, i + 1, r.balance));
  });
  // D1 batch limit is generous but keep chunks reasonable
  for (let i = 0; i < stmts.length; i += 400) await env.DB.batch(stmts.slice(i, i + 400));
  await kvSet(env.DB, 'richlist:meta', { source, count: rows.length, at: t });
  return { count: rows.length, source };
}

// ---------- address enrichment ----------

/** Fill address_info for rich-list addresses, oldest-updated first. */
export async function enrichAddresses(env: Env, limit = 20): Promise<number> {
  const { results } = await env.DB.prepare(
    `SELECT r.address FROM rich_list r LEFT JOIN address_info i ON i.address = r.address
     ORDER BY COALESCE(i.updated_at, 0) ASC, r.rank ASC LIMIT ?`,
  )
    .bind(limit)
    .all<{ address: string }>();
  let n = 0;
  for (const { address } of results) {
    try {
      const [st, txs] = await Promise.all([chain.address(address), chain.addressTxs(address)]);
      const confirmed = txs.filter((t) => t.status.confirmed);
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
      const res = await fetch('https://api.blockchair.com/litecoin/stats', { headers: UA });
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
  // Blockchair often refuses Cloudflare egress. Supply is deterministic from height;
  // 24h activity is extrapolated from the latest 15 blocks.
  if (!bc && s.height) s.supply = supplyAt(s.height);
  if (!bc) {
    try {
      const bl = await chain.blocks();
      const span = bl[0].timestamp - bl[bl.length - 1].timestamp;
      if (span > 0) {
        const perSec = 1 / (span / (bl.length - 1));
        const blocksDay = Math.min(1000, perSec * 86400);
        const avgTx = bl.reduce((a, b) => a + b.tx_count, 0) / bl.length;
        const avgOut = bl.reduce((a, b) => a + (b.extras?.totalOutputAmt ?? 0), 0) / bl.length;
        s.tx_24h = Math.round(avgTx * blocksDay);
        s.volume_24h = Math.round(avgOut * blocksDay);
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
  if (r && now() - r.updated_at < 120) return r.v;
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
    await refreshStats(env).catch((e) => console.error('stats failed', String(e)));
    console.log('enriched', await enrichAddresses(env, 20));
  }
}
