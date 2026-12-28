// Revenue routes on the per-coin app (Litecoin, Dogecoin): embeddable widgets, the address rank share
// card, and the Data plan CSV exports under /api/v1. Registered from index.tsx before the API is mounted.
import type { Context, Hono } from 'hono';
import type { AppEnv, Env, Label } from './lib/types';
import { C as COIN } from './lib/coin';
import { getStats } from './lib/jobs';
import { statsHistory, change24h } from './lib/history';
import { HIDE_SCORE, labelsFor } from './lib/labels';
import { listWhales, KINDS, entityName, whaleMin } from './lib/whales';
import { limitsFor, TIERS } from './lib/billing';
import { LITOSHI } from './lib/format';
import { origin, type SiteId } from './lib/sites';
import { cardResponse, edgeCached, embedHtml, embedLimit, embedResponse, fmtCoins, fmtUsd, ago, ListBody, parseCardPath, PriceBody, shortAddr, type RankData } from './embeds';

type C = Context<AppEnv>;

/** Best visible owner name for an address, ignoring wallet clusters. */
function nameOf(labels: Map<string, Label[]>, a: string): string | null {
  return labels.get(a)?.find((l) => l.category !== 'cluster' && l.score > HIDE_SCORE)?.name ?? null;
}

/** Rank card data for an address on the rich list, or null when it has no rank. */
export async function rankData(env: Env, ctx: Parameters<typeof getStats>[1], address: string): Promise<RankData | null> {
  const row = await env.DB.prepare('SELECT rank, balance FROM rich_list WHERE address = ?').bind(address).first<{ rank: number; balance: number }>();
  if (!row) return null;
  const [stats, labels] = await Promise.all([getStats(env, ctx).catch(() => null), labelsFor(env.DB, [address]).catch(() => new Map<string, Label[]>())]);
  const coins = row.balance / LITOSHI;
  return {
    site: COIN.id as SiteId,
    address,
    rank: row.rank,
    balanceCoins: coins,
    usd: stats?.price_usd ? coins * stats.price_usd : null,
    holders: stats?.hodling_addresses || null,
    label: nameOf(labels, address),
  };
}

export function revenueRoutes(app: Hono<AppEnv>, api: Hono<AppEnv>) {
  const site = () => COIN.id as SiteId;

  app.get('/embed/:kind', (c) =>
    edgeCached(c.req.raw, c.executionCtx, 60, async () => {
      const kind = c.req.param('kind');
      const theme = c.req.query('theme') ?? null;
      const lim = embedLimit(c.req.query('limit'));
      const o = origin(site());
      if (kind === 'price') {
        const [s, hist] = await Promise.all([getStats(c.env, c.executionCtx).catch(() => null), statsHistory(c.env.DB)]);
        const price = s?.price_usd || null;
        const d = { price, change24h: price ? change24h(hist, 'p', price) : null, height: s?.height ?? null, marketCap: price && s?.supply ? (s.supply / LITOSHI) * price : null };
        return embedResponse(embedHtml(site(), 'price', <PriceBody site={site()} d={d} />, theme));
      }
      if (kind === 'whales') {
        const [rows, s] = await Promise.all([listWhales(c.env.DB, { limit: lim }).catch(() => []), getStats(c.env, c.executionCtx).catch(() => null)]);
        const price = s?.price_usd ?? 0;
        const list = rows.map((r) => {
          const usd = r.usd ?? (price ? (r.amount / LITOSHI) * price : null);
          const from = r.from_entity || r.from_name ? entityName(r.from_name, r.from_entity) : null;
          const to = r.to_entity || r.to_name ? entityName(r.to_name, r.to_entity) : null;
          const route = from || to ? `${from ?? 'Unknown'} to ${to ?? 'unknown'}` : KINDS[r.kind];
          return { lead: ago(r.time), name: route, href: `${o}/tx/${r.txid}`, amount: fmtCoins(r.amount / LITOSHI, COIN.ticker), sub: [fmtUsd(usd), KINDS[r.kind]].filter(Boolean).join(' · ') };
        });
        return embedResponse(embedHtml(site(), 'whales', <ListBody rows={list} empty="No whale moves in the last few days." />, theme, `${whaleMin().toLocaleString('en-US')}+ ${COIN.ticker}`));
      }
      if (kind === 'richlist') {
        const { results } = await c.env.DB.prepare('SELECT rank, address, balance FROM rich_list ORDER BY rank LIMIT ?').bind(lim).all<{ rank: number; address: string; balance: number }>();
        const labels = await labelsFor(c.env.DB, results.map((r) => r.address)).catch(() => new Map<string, Label[]>());
        const list = results.map((r) => ({ lead: `#${r.rank}`, name: nameOf(labels, r.address) ?? shortAddr(r.address, 8), href: `${o}/address/${r.address}`, amount: fmtCoins(r.balance / LITOSHI, COIN.ticker) }));
        return embedResponse(embedHtml(site(), 'richlist', <ListBody rows={list} empty="The rich list is loading." />, theme, 'by balance'));
      }
      return embedResponse(embedHtml(site(), 'price', <p class="e">Unknown widget. See the widgets page on ScryptScan.</p>, theme), 404);
    }),
  );

  // /card/{address}.png | .svg (one route: Hono params cannot carry the extension)
  app.get('/card/:file', (c) =>
    edgeCached(c.req.raw, c.executionCtx, 3600, async () => {
      const m = parseCardPath(`/card/${c.req.param('file')}`);
      if (!m || !COIN.isAddress(m.address)) return c.text('not found', 404);
      return cardResponse(site(), m.fmt, await rankData(c.env, c.executionCtx, m.address));
    }, []),
  );

  // ---------- Data plan CSV exports ----------

  const bulkOnly = (c: C): Response | null => {
    if (limitsFor(c.env.API_PLAN).bulk) return null;
    return c.json({ error: `CSV exports are part of the ${TIERS.data.name} plan.`, upgrade: 'https://scryptscan.com/pricing?plan=data' }, 403);
  };
  const csv = (c: C, name: string, lines: string[]) =>
    c.body(lines.join('\n') + '\n', 200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${COIN.slug}-${name}.csv"`, 'cache-control': 'private, max-age=60' });
  const q = (s: string | null | undefined) => `"${(s ?? '').replace(/"/g, '""')}"`;

  api.get('/rich-list.csv', async (c) => {
    const no = bulkOnly(c as unknown as C);
    if (no) return no;
    const { results } = await c.env.DB.prepare(
      'SELECT r.rank, r.address, r.balance, i.tx_count, i.first_seen, i.last_active FROM rich_list r LEFT JOIN address_info i ON i.address = r.address ORDER BY r.rank LIMIT 10000',
    ).all<{ rank: number; address: string; balance: number; tx_count: number | null; first_seen: number | null; last_active: number | null }>();
    const labels = await labelsFor(c.env.DB, results.map((r) => r.address));
    const iso = (t: number | null) => (t ? new Date(t * 1000).toISOString() : '');
    const lines = [`rank,address,balance_${COIN.id},balance_base_units,label,category,tx_count,first_seen,last_active`];
    for (const r of results) {
      const l = labels.get(r.address)?.find((x) => x.category !== 'cluster');
      lines.push([r.rank, r.address, (r.balance / LITOSHI).toFixed(8), r.balance, q(l?.name), l?.category ?? '', r.tx_count ?? '', iso(r.first_seen), iso(r.last_active)].join(','));
    }
    return csv(c as unknown as C, 'rich-list', lines);
  });

  api.get('/labels.csv', async (c) => {
    const no = bulkOnly(c as unknown as C);
    if (no) return no;
    const { results } = await c.env.DB.prepare(`SELECT * FROM labels WHERE status != 'hidden' AND score > ? ORDER BY updated_at DESC LIMIT 100000`).bind(HIDE_SCORE).all<Label>();
    const lines = ['id,address,name,category,entity,url,source,verified,score,created_at,updated_at'];
    for (const l of results) lines.push([l.id, l.address, q(l.name), l.category, q(l.entity), q(l.url), l.source, l.status === 'verified' ? 1 : 0, l.score, l.created_at, l.updated_at].join(','));
    return csv(c as unknown as C, 'labels', lines);
  });

  api.get('/whales.csv', async (c) => {
    const no = bulkOnly(c as unknown as C);
    if (no) return no;
    const days = Math.max(1, Math.min(90, Number(c.req.query('days')) || 30));
    const { results } = await c.env.DB.prepare('SELECT * FROM whale_tx WHERE time >= ? ORDER BY time DESC LIMIT 20000').bind(Math.floor(Date.now() / 1000) - days * 86400).all<{
      txid: string; height: number; time: number; amount: number; fee: number; usd: number | null; kind: string; from_addr: string | null; from_entity: string | null; from_name: string | null; to_addr: string | null; to_entity: string | null; to_name: string | null;
    }>();
    const lines = [`time,height,txid,type,amount_${COIN.id},usd,fee_${COIN.id},from_address,from_entity,from_label,to_address,to_entity,to_label`];
    for (const r of results)
      lines.push([new Date(r.time * 1000).toISOString(), r.height, r.txid, r.kind, (r.amount / LITOSHI).toFixed(8), r.usd === null ? '' : Math.round(r.usd), (r.fee / LITOSHI).toFixed(8), r.from_addr ?? '', r.from_entity ?? '', q(r.from_name), r.to_addr ?? '', r.to_entity ?? '', q(r.to_name)].join(','));
    return csv(c as unknown as C, `whales-${days}d`, lines);
  });
}
