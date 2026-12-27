// Routes for whale alerts and exchange flows on the per-coin app: /whales, /flows, /whales.xml,
// /api/v1/whales and /api/v1/flows. Registered from index.tsx with its page() helper.
import type { Context, Hono } from 'hono';
import type { Child } from 'hono/jsx';
import type { AppEnv } from './lib/types';
import { C as COIN } from './lib/coin';
import { LIMITS } from './lib/billing';
import { labelsFor } from './lib/labels';
import { kvGet } from './lib/kv';
import { LITOSHI, slugify } from './lib/format';
import { countWhales, entityName, exchangeFlows, isKind, listWhales, pickFlowRange, whaleCoverage, whaleMin, KINDS, type WhaleRow } from './lib/whales';
import type { PageMeta } from './views/layout';
import { FlowsPage, WhalesPage, whalesRss, whaleTitle } from './views/whales';

type C = Context<AppEnv>;
type PageFn = (c: C, title: string, body: Child, opts?: Partial<PageMeta>, status?: number) => Response | Promise<Response>;

const PER_PAGE = 50;

async function price(db: D1Database): Promise<number> {
  return (await kvGet<{ price_usd: number }>(db, 'stats'))?.v.price_usd ?? 0;
}

function filters(c: C) {
  const t = c.req.query('type');
  const kind = isKind(t) ? t : undefined;
  const minQ = Number(c.req.query('min'));
  const min = Number.isFinite(minQ) && minQ > whaleMin() ? Math.min(minQ, 1e12) : whaleMin();
  const e = slugify(c.req.query('entity') ?? '');
  return { kind, min, entity: e || undefined };
}

function ioAddrs(rows: WhaleRow[]) {
  return rows.flatMap((r) => [r.from_addr, r.to_addr]).filter((a): a is string => !!a);
}

export function whaleApiRow(r: WhaleRow, price: number) {
  const unit = COIN.id === 'doge' ? 'koinu' : 'litoshi';
  return {
    txid: r.txid,
    height: r.height,
    time: r.time,
    type: r.kind,
    type_name: KINDS[r.kind],
    amount: r.amount / LITOSHI,
    [`amount_${unit}`]: r.amount,
    usd: r.usd ?? (price ? Math.round((r.amount / LITOSHI) * price) : null),
    fee: r.fee / LITOSHI,
    inputs: r.n_in,
    outputs: r.n_out,
    from: { address: r.from_addr, entity: r.from_entity, label: r.from_name, category: r.from_cat },
    to: { address: r.to_addr, entity: r.to_entity, label: r.to_name, category: r.to_cat, amount: r.to_value / LITOSHI },
    title: whaleTitle(r, price),
  };
}

/** Mount the pages on `app` and the JSON endpoints on `api` (call before app.route('/api/v1', api)). */
export function whaleRoutes(app: Hono<AppEnv>, api: Hono<AppEnv>, page: PageFn) {
  app.get('/whales', async (c) => {
    const f = filters(c);
    const pageNo = Math.max(1, Math.min(100, Number(c.req.query('page')) || 1));
    const [rows, total, cov, p] = await Promise.all([
      listWhales(c.env.DB, { ...f, limit: PER_PAGE, offset: (pageNo - 1) * PER_PAGE }),
      countWhales(c.env.DB, f),
      whaleCoverage(c.env.DB),
      price(c.env.DB),
    ]);
    const labels = await labelsFor(c.env.DB, ioAddrs(rows));
    const filtered = !!(f.kind || f.entity || f.min > whaleMin());
    const title = f.entity
      ? `${entityName(null, f.entity)} ${COIN.name} whale transfers`
      : f.kind
        ? `${COIN.name} ${KINDS[f.kind].toLowerCase()} transfers`
        : `${COIN.name} Whale Alert: large ${COIN.ticker} transactions`;
    return page(
      c,
      pageNo > 1 ? `${title}, page ${pageNo}` : title,
      <WhalesPage rows={rows} labels={labels} price={p} page={pageNo} pages={Math.max(1, Math.min(100, Math.ceil(total / PER_PAGE)))} total={total} kind={f.kind} min={f.min} entity={f.entity} cov={cov} />,
      {
        description: `Live ${COIN.name} whale alert: every transfer of ${whaleMin().toLocaleString('en-US')}+ ${COIN.ticker} with exchange and wallet labels, USD value, and exchange inflow and outflow tags. Free RSS feed and API.`,
        noindex: pageNo > 1 || filtered,
        crumbs: [['Home', '/'], [COIN.name, `/${COIN.id}`], ['Whale alert', `/${COIN.id}/whales`]],
      },
    );
  });

  app.get('/flows', async (c) => {
    const range = pickFlowRange(c.req.query('range'));
    const [f, cov, p] = await Promise.all([exchangeFlows(c.env.DB, range), whaleCoverage(c.env.DB), price(c.env.DB)]);
    return page(c, `${COIN.name} exchange flows: ${COIN.ticker} inflow and outflow`, <FlowsPage f={f} price={p} cov={cov} />, {
      description: `${COIN.name} exchange flows: how much ${COIN.ticker} moved into and out of labelled exchange wallets over 24 hours, 7 days and 30 days, with net flow per exchange.`,
      noindex: range !== '7d',
      crumbs: [['Home', '/'], [COIN.name, `/${COIN.id}`], ['Exchange flows', `/${COIN.id}/flows`]],
    });
  });

  app.get('/whales.xml', async (c) => {
    const f = filters(c);
    const [rows, p] = await Promise.all([listWhales(c.env.DB, { ...f, limit: 50 }), price(c.env.DB)]);
    const self = c.env.SITE_URL.replace(/\/$/, '') + '/whales.xml' + (new URL(c.req.url).search || '');
    const title = `${COIN.name} Whale Alert${f.kind ? `: ${KINDS[f.kind]}` : ''}${f.entity ? `: ${entityName(null, f.entity)}` : ''}`;
    return c.body(whalesRss(rows, { siteUrl: c.env.SITE_URL, title, self, price: p }), 200, {
      'content-type': 'application/rss+xml; charset=utf-8',
      'cache-control': 'public, max-age=120',
    });
  });

  api.get('/whales', async (c) => {
    const f = filters(c as unknown as C);
    const cap = c.env.API_PLAN === 'pro' ? LIMITS.pro.rows : LIMITS.free.rows;
    const limit = Math.min(cap, Math.max(1, Number(c.req.query('limit')) || 50));
    const offset = Math.min(10_000, Math.max(0, Number(c.req.query('offset')) || 0));
    const beforeQ = Number(c.req.query('before'));
    const before = Number.isFinite(beforeQ) && beforeQ > 0 ? beforeQ : undefined;
    const [rows, cov, p] = await Promise.all([listWhales(c.env.DB, { ...f, before, limit, offset }), whaleCoverage(c.env.DB), price(c.env.DB)]);
    return c.json({
      coin: COIN.id,
      threshold: whaleMin(),
      filters: { type: f.kind ?? null, min: f.min, entity: f.entity ?? null, before: before ?? null },
      coverage: { from: cov.from, to: cov.to, scanned_height: cov.state?.head ?? null, scanned_at: cov.scanned_at },
      next_before: rows.length === limit ? rows[rows.length - 1].time : null,
      data: rows.map((r) => whaleApiRow(r, p)),
    });
  });

  api.get('/flows', async (c) => {
    const range = pickFlowRange(c.req.query('range'));
    const f = await exchangeFlows(c.env.DB, range);
    const x = (v: number) => v / LITOSHI;
    return c.json({
      coin: COIN.id,
      range,
      since: f.since,
      threshold: whaleMin(),
      inflow: x(f.inflow),
      outflow: x(f.outflow),
      net: x(f.inflow - f.outflow),
      transfers: f.n,
      coverage_from: f.coveredFrom,
      // scanned: false = the whale index had not reached this bucket yet (unknown, not zero).
      buckets: f.buckets.map((b) => ({ t: b.t, scanned: b.scanned, inflow: b.scanned ? x(b.inflow) : null, outflow: b.scanned ? x(b.outflow) : null, net: b.scanned ? x(b.inflow - b.outflow) : null, transfers: b.scanned ? b.n : null })),
      exchanges: f.entities.map((e) => ({ entity: e.entity, name: e.name, inflow: x(e.inflow), outflow: x(e.outflow), net: x(e.inflow - e.outflow), transfers_in: e.n_in, transfers_out: e.n_out })),
      note: `Transfers of ${whaleMin()}+ ${COIN.ticker} to or from labelled exchange wallets only.`,
    });
  });
}
