/**
 * Read-only JSON API on node:http. Binds to localhost; Cloudflare Tunnel + Access sit in front.
 * Every request must carry x-indexer-token (defense in depth behind Access).
 *
 * Rank = 1-based position in ORDER BY balance DESC, address ASC over the ranked set
 * (balance > 0 AND kind < 2). It is computed live from the partial index balances_rank_idx:
 *   rank(addr) = 1 + count(balance > b) + count(balance = b AND address < addr)
 * Both counts are index range scans, so cost grows with the rank itself: top ranks are instant,
 * the very last rank scans the whole partial index (index only, about 8M entries for LTC).
 * Rich list pages use LIMIT/OFFSET on the same index (rank = offset + i + 1).
 */
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import type pg from 'pg';
import { coinsToSats, satsToCoins, type AppConfig, type CoinConfig } from './config.ts';
import { sch, getTip } from './db.ts';
import { aggregates, distribution, dormancy, supply, RANKED, utcDay } from './analytics.ts';
import { keyKind } from './parse.ts';
import { log } from './log.ts';

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const MAX_LIMIT = 1000;
const MAX_OFFSET = 50_000_000;
const CACHE_MS = 300_000;

function intParam(u: URL, name: string, def: number, max: number): number {
  const v = u.searchParams.get(name);
  if (v === null || v === '') return def;
  if (!/^\d+$/.test(v)) throw new HttpError(400, `${name} must be a non-negative integer`);
  const n = Number(v);
  if (n > max) throw new HttpError(400, `${name} must be <= ${max}`);
  return n;
}

function tokenOk(given: string | undefined, expected: string): boolean {
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createApi(pool: pg.Pool, cfg: AppConfig): http.Server {
  const cache = new Map<string, { at: number; height: number; value: unknown }>();
  const cached = async (key: string, height: number, fn: () => Promise<unknown>) => {
    const hit = cache.get(key);
    if (hit && hit.height === height && Date.now() - hit.at < CACHE_MS) return hit.value;
    const value = await fn();
    cache.set(key, { at: Date.now(), height, value });
    return value;
  };

  const coinOf = (id: string): CoinConfig => {
    const c = cfg.coins.find((x) => x.id === id && x.enabled);
    if (!c) throw new HttpError(404, `unknown coin ${id}`);
    return c;
  };

  async function rankOf(coin: CoinConfig, balance: string, address: string | null): Promise<number> {
    const s = sch(coin);
    const above = await pool.query(`SELECT count(*)::bigint AS n FROM ${s}.balances WHERE ${RANKED} AND balance > $1`, [balance]);
    let n = Number(above.rows[0].n);
    if (address !== null) {
      const eq = await pool.query(`SELECT count(*)::bigint AS n FROM ${s}.balances WHERE ${RANKED} AND balance = $1 AND address < $2`, [balance, address]);
      n += Number(eq.rows[0].n);
    }
    return n + 1;
  }

  /** Nearest snapshot at or before `daysAgo` days before today (UTC). */
  async function snapshotDay(coin: CoinConfig, daysAgo: number): Promise<string | null> {
    const target = utcDay(new Date(Date.now() - daysAgo * 86400_000));
    const r = await pool.query(`SELECT to_char(max(day), 'YYYY-MM-DD') AS d FROM ${sch(coin)}.daily_stats WHERE day <= $1`, [target]);
    return r.rows[0].d;
  }

  const fmtRow = (coin: CoinConfig, row: Record<string, any>) => ({
    address: row.address,
    kind: ['address', 'multisig', 'aggregate'][row.kind],
    balance: satsToCoins(row.balance, coin.decimals),
    balance_sats: String(row.balance),
    received: row.received !== undefined ? satsToCoins(row.received, coin.decimals) : undefined,
    sent: row.sent !== undefined ? satsToCoins(row.sent, coin.decimals) : undefined,
    tx_count: row.tx_count,
    first_height: row.first_height,
    last_height: row.last_height,
    last_out_height: row.last_out_height,
  });

  async function handle(coin: CoinConfig, parts: string[], u: URL): Promise<unknown> {
    const s = sch(coin);
    const [action, arg] = parts;
    switch (action) {
      case 'status': {
        const tip = await getTip(pool, coin);
        const sup = await supply(pool, coin);
        const est = await pool.query(`SELECT reltuples::bigint AS n FROM pg_class WHERE oid = '${coin.id}.balances'::regclass`);
        const last = await pool.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, height, addresses_with_balance FROM ${s}.daily_stats ORDER BY day DESC LIMIT 1`);
        const idx = await pool.query(`SELECT 1 FROM ${s}.meta WHERE key = 'rank_index_dropped'`);
        return {
          coin: coin.id,
          name: coin.name,
          tip: tip ? { height: tip.height, hash: tip.hash, time: tip.time } : null,
          supply: sup ? { circulating: satsToCoins(sup.circulating, coin.decimals), op_return_burned: satsToCoins(sup.opReturn, coin.decimals) } : null,
          addresses_estimate: Math.max(0, Number(est.rows[0]?.n ?? 0)),
          last_snapshot: last.rows[0] ? { day: last.rows[0].day, height: last.rows[0].height, addresses_with_balance: Number(last.rows[0].addresses_with_balance) } : null,
          aggregates: await aggregates(pool, coin),
          rank_index_ready: idx.rowCount === 0,
        };
      }
      case 'richlist': {
        const limit = intParam(u, 'limit', 100, MAX_LIMIT) || 100;
        const offset = intParam(u, 'offset', 0, MAX_OFFSET);
        const r = await pool.query(
          `SELECT address, kind, balance, tx_count, first_height, last_height, last_out_height
           FROM ${s}.balances WHERE ${RANKED} ORDER BY balance DESC, address LIMIT $1 OFFSET $2`,
          [limit, offset],
        );
        const addrs = r.rows.map((x) => x.address);
        const days: Record<string, string | null> = {};
        const old: Record<string, Map<string, bigint>> = {};
        for (const [label, ago] of [['d1', 1], ['d7', 7], ['d30', 30]] as const) {
          const d = await snapshotDay(coin, ago);
          days[label] = d;
          const m = new Map<string, bigint>();
          if (d && addrs.length) {
            const sr = await pool.query(`SELECT address, balance FROM ${s}.snapshots WHERE day = $1 AND address = ANY($2::text[])`, [d, addrs]);
            for (const row of sr.rows) m.set(row.address, BigInt(row.balance));
          }
          old[label] = m;
        }
        const tip = await getTip(pool, coin);
        return {
          coin: coin.id,
          height: tip?.height ?? null,
          offset,
          limit,
          snapshot_days: days,
          items: r.rows.map((row, i) => {
            const bal = BigInt(row.balance);
            const delta = (label: string) => {
              if (!days[label]) return null;
              const prev = old[label].get(row.address);
              return prev === undefined ? null : satsToCoins(bal - prev, coin.decimals);
            };
            return { rank: offset + i + 1, ...fmtRow(coin, row), d1: delta('d1'), d7: delta('d7'), d30: delta('d30') };
          }),
        };
      }
      case 'address': {
        if (!arg) throw new HttpError(400, 'address required');
        const r = await pool.query(`SELECT * FROM ${s}.balances WHERE address = $1`, [arg]);
        if (r.rowCount === 0) throw new HttpError(404, 'address not found');
        const row = r.rows[0];
        const ranked = BigInt(row.balance) > 0n && keyKind(row.address) < 2;
        return { coin: coin.id, rank: ranked ? await rankOf(coin, String(row.balance), row.address) : null, ...fmtRow(coin, row) };
      }
      case 'rank-of': {
        let sats: bigint;
        try {
          const b = u.searchParams.get('balance');
          const raw = u.searchParams.get('sats');
          if (raw !== null && /^\d+$/.test(raw)) sats = BigInt(raw);
          else if (b !== null) sats = coinsToSats(b, coin.decimals);
          else throw new Error('missing');
        } catch {
          throw new HttpError(400, 'balance (coins) or sats (base units) required');
        }
        const rank = await rankOf(coin, sats.toString(), null);
        const eq = await pool.query(`SELECT count(*)::bigint AS n FROM ${s}.balances WHERE ${RANKED} AND balance = $1`, [sats.toString()]);
        return { coin: coin.id, balance: satsToCoins(sats, coin.decimals), rank, addresses_above: rank - 1, addresses_equal: Number(eq.rows[0].n) };
      }
      case 'distribution': {
        const tip = await getTip(pool, coin);
        return cached(`${coin.id}:dist`, tip?.height ?? -1, async () => ({ coin: coin.id, height: tip?.height ?? null, ...(await distribution(pool, coin)) }));
      }
      case 'dormancy': {
        const tip = await getTip(pool, coin);
        return cached(`${coin.id}:dorm`, tip?.height ?? -1, async () => ({ coin: coin.id, ...(await dormancy(pool, coin)) }));
      }
      case 'snapshot': {
        if (!arg || !/^\d{4}-\d{2}-\d{2}$/.test(arg)) throw new HttpError(400, 'day must be YYYY-MM-DD');
        const limit = intParam(u, 'limit', 100, MAX_LIMIT) || 100;
        const offset = intParam(u, 'offset', 0, 10_000_000);
        const st = await pool.query(`SELECT * FROM ${s}.daily_stats WHERE day = $1`, [arg]);
        if (st.rowCount === 0) throw new HttpError(404, 'no snapshot for that day');
        const r = await pool.query(`SELECT rank, address, balance FROM ${s}.snapshots WHERE day = $1 AND rank > $2 ORDER BY rank LIMIT $3`, [arg, offset, limit]);
        const stats = st.rows[0];
        return {
          coin: coin.id,
          day: arg,
          height: stats.height,
          block_time: Number(stats.block_time),
          addresses_with_balance: Number(stats.addresses_with_balance),
          supply: satsToCoins(stats.supply, coin.decimals),
          bands: stats.bands,
          concentration: stats.concentration,
          dormancy: stats.dormancy,
          aggregates: stats.aggregates,
          offset,
          limit,
          items: r.rows.map((x) => ({ rank: x.rank, address: x.address, balance: satsToCoins(x.balance, coin.decimals) })),
        };
      }
      default:
        throw new HttpError(404, 'not found');
    }
  }

  return http.createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      const json = JSON.stringify(body);
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(json);
    };
    try {
      if (req.method !== 'GET') throw new HttpError(405, 'method not allowed');
      const hdr = req.headers['x-indexer-token'];
      if (!tokenOk(Array.isArray(hdr) ? hdr[0] : hdr, cfg.token)) throw new HttpError(401, 'unauthorized');
      const u = new URL(req.url ?? '/', 'http://localhost');
      const parts = u.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
      if (parts[0] === 'v1' && parts.length === 1) return send(200, { coins: cfg.coins.filter((c) => c.enabled).map((c) => ({ id: c.id, name: c.name })) });
      if (parts[0] !== 'v1' || parts.length < 3) throw new HttpError(404, 'not found');
      const coin = coinOf(parts[1]);
      send(200, await handle(coin, parts.slice(2), u));
    } catch (e) {
      if (e instanceof HttpError) return send(e.status, { error: e.message });
      log('error', 'api error', { url: req.url, err: String(e) });
      send(500, { error: 'internal error' });
    }
  });
}
