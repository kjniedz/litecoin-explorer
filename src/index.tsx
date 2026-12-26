import { Hono } from 'hono';
import type { Context } from 'hono';
import { cors } from 'hono/cors';
import type { Child } from 'hono/jsx';
import type { AppEnv, Env, Label, RichRow } from './lib/types';
import { CATEGORIES } from './lib/types';
import { chain, NotFound, setBlockchairKey, setSoChainKey, type Tx } from './lib/chain';
import { C as COIN, setCoin } from './lib/coin';
import { classify, isAddress, isTxid, normalizeAddress } from './lib/address';
import { getStats, runScheduled, refreshRichList, enrichAddresses, refreshStats } from './lib/jobs';
import { kvGet } from './lib/kv';
import { allLabelsForAddress, clientHash, labelsFor, myVotes, rateLimit, submitLabel, verifyTurnstile, vote, HIDE_SCORE } from './lib/labels';
import { day, LITOSHI } from './lib/format';
import { Layout, type PageMeta } from './views/layout';
import {
  AddressPage,
  AdminPage,
  ApiPage,
  BlockPage,
  BlocksPage,
  EntityPage,
  HomePage,
  LabelsPage,
  MempoolPage,
  MessagePage,
  NewLabelPage,
  RichListPage,
  SearchPage,
  TxPage,
} from './views/pages';

const app = new Hono<AppEnv>();
type C = Context<AppEnv>;

function useEnv(env: Env) {
  setCoin(env.CHAIN);
  setSoChainKey(env.SOCHAIN_KEY);
  setBlockchairKey(env.BLOCKCHAIR_KEY);
}
app.use('*', async (c, next) => {
  useEnv(c.env);
  await next();
});

function page(c: C, title: string, body: Child, opts: Partial<PageMeta> = {}, status = 200) {
  const meta: PageMeta = {
    title,
    path: new URL(c.req.url).pathname,
    site: c.env.SITE_NAME,
    siteUrl: c.env.SITE_URL,
    sister: c.env.SISTER_URL && c.env.SISTER_NAME ? { name: c.env.SISTER_NAME, url: c.env.SISTER_URL } : null,
    ...opts,
  };
  return c.html(<Layout meta={meta}>{body}</Layout>, status as 200);
}

const ts = () => Math.floor(Date.now() / 1000);

// ---------- data helpers ----------

async function richRows(env: Env, where = '', binds: unknown[] = [], limit = 100, offset = 0): Promise<RichRow[]> {
  const t = ts();
  const d1 = day(t - 86400), d7 = day(t - 7 * 86400), d30 = day(t - 30 * 86400);
  const { results } = await env.DB.prepare(
    `SELECT r.rank, r.address, r.balance, r.updated_at, i.tx_count, i.last_active, i.first_seen,
       (SELECT balance FROM rich_daily WHERE address = r.address AND day <= ? ORDER BY day DESC LIMIT 1) AS d1,
       (SELECT balance FROM rich_daily WHERE address = r.address AND day <= ? ORDER BY day DESC LIMIT 1) AS d7,
       (SELECT balance FROM rich_daily WHERE address = r.address AND day <= ? ORDER BY day DESC LIMIT 1) AS d30
     FROM rich_list r LEFT JOIN address_info i ON i.address = r.address
     ${where} ORDER BY r.rank LIMIT ? OFFSET ?`,
  )
    .bind(d1, d7, d30, ...binds, limit, offset)
    .all<RichRow>();
  return results;
}

function filterSql(f: string): { where: string; binds: unknown[] } {
  const visible = `SELECT address FROM labels WHERE status != 'hidden' AND score > ${HIDE_SCORE}`;
  switch (f) {
    case 'labelled':
      return { where: `WHERE r.address IN (${visible} AND category != 'cluster')`, binds: [] };
    case 'unlabelled':
      return { where: `WHERE r.address NOT IN (${visible} AND category != 'cluster')`, binds: [] };
    case 'dormant':
      return { where: 'WHERE i.last_active IS NOT NULL AND i.last_active < ?', binds: [ts() - 365 * 86400] };
    case 'movers':
      return {
        where: `WHERE r.balance != COALESCE((SELECT balance FROM rich_daily WHERE address = r.address AND day <= ? ORDER BY day DESC LIMIT 1), r.balance)`,
        binds: [day(ts() - 7 * 86400)],
      };
    default:
      if (CATEGORIES[f]) return { where: `WHERE r.address IN (${visible} AND category = ?)`, binds: [f] };
      return { where: '', binds: [] };
  }
}

async function richMeta(env: Env) {
  return (await kvGet<{ source: string; at: number; count: number }>(env.DB, 'richlist:meta'))?.v ?? null;
}

async function ensureRichList(c: C) {
  // First boot: no rich list yet, build it inline so the first visitor sees data.
  const n = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM rich_list').first<{ n: number }>();
  if (!n?.n) {
    try {
      await refreshRichList(c.env);
    } catch (e) {
      console.error('inline richlist failed', String(e));
    }
  }
}

function ioAddresses(txs: Tx[]): string[] {
  const out: string[] = [];
  for (const t of txs) {
    for (const i of t.vin) if (i.prevout?.scriptpubkey_address) out.push(i.prevout.scriptpubkey_address);
    for (const o of t.vout) if (o.scriptpubkey_address) out.push(o.scriptpubkey_address);
  }
  return out;
}

// ---------- pages ----------

app.get('/', async (c) => {
  await ensureRichList(c);
  const [stats, rows, blocks, dist, recent, meta] = await Promise.all([
    getStats(c.env, c.executionCtx),
    richRows(c.env, '', [], 25),
    chain.blocks(undefined, c.executionCtx).catch(() => []),
    c.env.DB.prepare(
      `SELECT COALESCE(TOTAL(CASE WHEN rank <= 10 THEN balance END), 0) AS top10,
              COALESCE(TOTAL(CASE WHEN rank <= 100 THEN balance END), 0) AS top100,
              COALESCE(TOTAL(balance), 0) AS top1000 FROM rich_list`,
    ).first<{ top10: number; top100: number; top1000: number }>(),
    c.env.DB.prepare(`SELECT * FROM labels WHERE source IN ('community','admin') AND status != 'hidden' AND score > ? ORDER BY created_at DESC LIMIT 8`)
      .bind(HIDE_SCORE)
      .all<Label>(),
    richMeta(c.env),
  ]);
  const labels = await labelsFor(c.env.DB, rows.map((r) => r.address));
  return page(
    c,
    c.env.SITE_NAME,
    <HomePage stats={stats} rows={rows} labels={labels} blocks={blocks} dist={dist ?? { top10: 0, top100: 0, top1000: 0 }} recentLabels={recent.results} meta={meta} />,
    { description: `Top 1,000 richest ${COIN.name} addresses with owner labels, balance changes and a transaction explorer.` },
  );
});

app.get('/rich-list', async (c) => {
  await ensureRichList(c);
  const pageNo = Math.max(1, Math.min(10, Number(c.req.query('page')) || 1));
  const filter = c.req.query('filter') ?? '';
  const { where, binds } = filterSql(filter);
  const [rows, total, stats, meta, byCat] = await Promise.all([
    richRows(c.env, where, binds, 100, (pageNo - 1) * 100),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM rich_list r LEFT JOIN address_info i ON i.address = r.address ${where}`)
      .bind(...binds)
      .first<{ n: number }>(),
    getStats(c.env, c.executionCtx),
    richMeta(c.env),
    c.env.DB.prepare(
      `SELECT l.category, COUNT(DISTINCT r.address) AS n, TOTAL(r.balance) AS bal FROM rich_list r
       JOIN (SELECT address, category FROM labels WHERE status != 'hidden' AND score > ? AND category != 'cluster' GROUP BY address) l ON l.address = r.address
       GROUP BY l.category ORDER BY bal DESC`,
    )
      .bind(HIDE_SCORE)
      .all<{ category: string; n: number; bal: number }>(),
  ]);
  const labels = await labelsFor(c.env.DB, rows.map((r) => r.address));
  const pages = Math.max(1, Math.ceil((total?.n ?? 0) / 100));
  return page(
    c,
    `Top 1,000 richest ${COIN.name} addresses`,
    <RichListPage rows={rows} labels={labels} stats={stats} page={pageNo} pages={pages} filter={filter} total={total?.n ?? 0} meta={meta} byCategory={byCat.results} />,
    { description: `${COIN.name} rich list: the 1,000 largest ${COIN.ticker} addresses ranked by balance, with owner labels and 24h, 7d and 30d changes.` },
  );
});

app.get('/rich-list.csv', async (c) => {
  const { where, binds } = filterSql(c.req.query('filter') ?? '');
  const rows = await richRows(c.env, where, binds, 1000, 0);
  const labels = await labelsFor(c.env.DB, rows.map((r) => r.address));
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines = [`rank,address,balance_${COIN.id},label,category,tx_count,last_active`];
  for (const r of rows) {
    const l = labels.get(r.address)?.[0];
    lines.push([r.rank, r.address, (r.balance / LITOSHI).toFixed(8), esc(l?.name ?? ''), l?.category ?? '', r.tx_count ?? '', r.last_active ? new Date(r.last_active * 1000).toISOString() : ''].join(','));
  }
  return c.body(lines.join('\n'), 200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${COIN.slug}-rich-list.csv"` });
});

app.get('/address/:addr', async (c) => {
  const a = normalizeAddress(c.req.param('addr'));
  if (classify(a) === 'mweb') return page(c, 'MWEB address', <MessagePage title="MWEB address" body="MWEB (MimbleWimble Extension Block) addresses are private: balances and history are not visible on chain." />, {}, 200);
  if (!isAddress(a)) return page(c, 'Not found', <MessagePage title={`Not a ${COIN.name} address`} body={`"${a}" does not look like a ${COIN.name} address.`} />, { noindex: true }, 404);
  if (a !== c.req.param('addr')) return c.redirect(`/address/${a}`, 301);
  const after = c.req.query('after');
  try {
    const [stats, txPage, tip, price, labels, rankRow, info] = await Promise.all([
      chain.address(a, c.executionCtx),
      chain.addressTxs(a, after && /^([0-9a-f]{64}|\d{1,6})$/.test(after) ? after : undefined, c.executionCtx),
      chain.tipHeight(c.executionCtx).catch(() => 0),
      chain.prices(c.executionCtx).then((p) => p.USD).catch(() => 0),
      allLabelsForAddress(c.env.DB, a),
      c.env.DB.prepare('SELECT rank FROM rich_list WHERE address = ?').bind(a).first<{ rank: number }>(),
      c.env.DB.prepare('SELECT tx_count, last_active, first_seen FROM address_info WHERE address = ?').bind(a).first<{ tx_count: number; last_active: number; first_seen: number }>(),
    ]);
    const txs = txPage.txs;
    if (!stats.chain_stats.tx_count && info?.tx_count) stats.chain_stats.tx_count = info.tx_count;
    const voter = await clientHash(c.req.raw, c.env);
    const visible = labels.filter((l) => l.score > HIDE_SCORE);
    const [ioLabels, votes] = await Promise.all([labelsFor(c.env.DB, ioAddresses(txs)), myVotes(c.env.DB, voter, visible.map((l) => l.id))]);

    // Balance history: walk confirmed txs backwards from the current confirmed balance (first page only).
    const history: [number, number][] = [];
    if (!after) {
      let b = stats.chain_stats.funded_txo_sum - stats.chain_stats.spent_txo_sum;
      const conf = txs.filter((t) => t.status.confirmed && t.status.block_time);
      for (const t of conf) {
        history.push([t.status.block_time!, b / LITOSHI]);
        let n = 0;
        for (const i of t.vin) if (i.prevout?.scriptpubkey_address === a) n -= i.prevout.value;
        for (const o of t.vout) if (o.scriptpubkey_address === a) n += o.value;
        b -= n;
      }
      if (conf.length) history.push([conf[conf.length - 1].status.block_time! - 1, b / LITOSHI]);
      history.reverse();
      // extend the line to now at the current balance
      if (history.length) history.push([ts(), (stats.chain_stats.funded_txo_sum - stats.chain_stats.spent_txo_sum) / LITOSHI]);
    }
    const confirmed = txs.filter((t) => t.status.confirmed);
    const nextCursor = txPage.next && (after || stats.chain_stats.tx_count > confirmed.length) ? txPage.next : null;

    // Same BitInfoCharts cluster
    const clusters = labels.filter((l) => l.category === 'cluster' && l.entity).map((l) => l.entity!);
    let related: { address: string; balance: number | null }[] = [];
    if (clusters.length) {
      const { results } = await c.env.DB.prepare(
        `SELECT l.address, r.balance FROM labels l LEFT JOIN rich_list r ON r.address = l.address WHERE l.entity = ? AND l.address != ? LIMIT 20`,
      )
        .bind(clusters[0], a)
        .all<{ address: string; balance: number | null }>();
      related = results;
    }
    const top = visible[0]?.name;
    return page(
      c,
      top ? `${top} (${a.slice(0, 10)}…)` : `${COIN.name} address ${a}`,
      <AddressPage
        address={a}
        stats={stats}
        txs={txs}
        labels={visible}
        ioLabels={ioLabels}
        myVotes={votes}
        rank={rankRow?.rank ?? null}
        history={history.length > 2 ? history : []}
        tip={tip}
        price={price}
        info={info ?? null}
        nextCursor={nextCursor}
        isFirstPage={!after}
        turnstileKey={c.env.TURNSTILE_SITE_KEY}
        related={related}
      />,
      { description: `${COIN.name} address ${a}${top ? ` labelled ${top}` : ''}: balance, labels and transaction history.`, noindex: !!after },
    );
  } catch (e) {
    if (e instanceof NotFound) return page(c, 'Not found', <MessagePage title="Address not found" body="The chain API did not recognise this address. Check the checksum." />, { noindex: true }, 404);
    throw e;
  }
});

app.get('/tx/:id', async (c) => {
  const id = c.req.param('id').toLowerCase();
  if (!isTxid(id)) return page(c, 'Not found', <MessagePage title="Not a transaction id" body="Transaction ids are 64 hex characters." />, { noindex: true }, 404);
  try {
    const [tx, tip, price] = await Promise.all([chain.tx(id, c.executionCtx), chain.tipHeight(c.executionCtx).catch(() => 0), chain.prices(c.executionCtx).then((p) => p.USD).catch(() => 0)]);
    const labels = await labelsFor(c.env.DB, ioAddresses([tx]));
    return page(c, `Transaction ${id.slice(0, 12)}…`, <TxPage tx={tx} labels={labels} tip={tip} price={price} />, { description: `${COIN.name} transaction ${id}` });
  } catch (e) {
    if (e instanceof NotFound) {
      // maybe it is a block hash
      try {
        await chain.block(id, c.executionCtx);
        return c.redirect(`/block/${id}`);
      } catch {}
      return page(c, 'Not found', <MessagePage title="Transaction not found" body={`No transaction with this id on ${COIN.name} mainnet.`} />, { noindex: true }, 404);
    }
    throw e;
  }
});

app.get('/block/:id', async (c) => {
  const id = c.req.param('id');
  try {
    const ps = chain.blockPageSize;
    const start = Math.max(0, Math.floor((Number(c.req.query('start')) || 0) / ps) * ps);
    const block = await chain.block(/^\d+$/.test(id) ? id : id.toLowerCase(), c.executionCtx);
    const [txs, tip, price] = await Promise.all([
      chain.blockTxs(block.id, start, c.executionCtx),
      chain.tipHeight(c.executionCtx).catch(() => 0),
      chain.prices(c.executionCtx).then((p) => p.USD).catch(() => 0),
    ]);
    const labels = await labelsFor(c.env.DB, ioAddresses(txs));
    return page(c, `Block ${block.height}`, <BlockPage block={block} txs={txs} labels={labels} tip={tip} price={price} start={start} pageSize={ps} />, { description: `${COIN.name} block ${block.height}` });
  } catch (e) {
    if (e instanceof NotFound) return page(c, 'Not found', <MessagePage title="Block not found" body="No block with this height or hash." />, { noindex: true }, 404);
    throw e;
  }
});

app.get('/blocks', async (c) => {
  const fromQ = c.req.query('from');
  const from = fromQ && /^\d+$/.test(fromQ) ? Number(fromQ) : null;
  const blocks = await chain.blocks(from ?? undefined, c.executionCtx);
  return page(c, `Latest ${COIN.name} blocks`, <BlocksPage blocks={blocks} from={from} />);
});

app.get('/mempool', async (c) => {
  const [mp, recent, fees] = await Promise.all([chain.mempool(c.executionCtx), chain.mempoolRecent(c.executionCtx), chain.fees(c.executionCtx).catch(() => null)]);
  const seen = new Set<string>();
  const uniq = recent.filter((r) => (seen.has(r.txid) ? false : (seen.add(r.txid), true)));
  return page(c, `${COIN.name} mempool`, <MempoolPage mp={mp} recent={uniq} fees={fees} />);
});

app.get('/search', async (c) => {
  const q = (c.req.query('q') ?? '').trim();
  const kind = classify(q);
  if (kind === 'empty') return c.redirect('/');
  if (kind === 'address' || kind === 'mweb') return c.redirect(`/address/${normalizeAddress(q)}`);
  if (kind === 'height') return c.redirect(`/block/${q}`);
  if (kind === 'tx-or-block') return c.redirect(`/tx/${q.toLowerCase()}`);
  const like = `%${q.slice(0, 40).replace(/[%_]/g, '')}%`;
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM labels WHERE (name LIKE ? OR entity LIKE ?) AND status != 'hidden' AND score > ? ORDER BY status = 'verified' DESC, score DESC LIMIT 100`,
  )
    .bind(like, like, HIDE_SCORE)
    .all<Label>();
  if (results.length && new Set(results.map((r) => r.entity)).size === 1 && results[0].entity) return c.redirect(`/entity/${results[0].entity}`);
  return page(c, `Search: ${q}`, <SearchPage q={q} labels={results} />, { q, noindex: true });
});

// ---------- registry ----------

app.get('/labels', async (c) => {
  const tab = c.req.query('tab') === 'recent' ? 'recent' : 'entities';
  const q = (c.req.query('q') ?? '').trim().slice(0, 40);
  const cat = CATEGORIES[c.req.query('cat') ?? ''] ? c.req.query('cat')! : '';
  const conds = [`l.status != 'hidden'`, `l.score > ${HIDE_SCORE}`];
  const binds: unknown[] = [];
  if (q) {
    conds.push('l.name LIKE ?');
    binds.push(`%${q.replace(/[%_]/g, '')}%`);
  }
  if (cat) {
    conds.push('l.category = ?');
    binds.push(cat);
  }
  const where = conds.join(' AND ');
  const [entities, recent, totals] = await Promise.all([
    tab === 'entities'
      ? c.env.DB.prepare(
          `SELECT l.entity, MIN(l.name) AS name, MIN(l.category) AS category, COUNT(DISTINCT l.address) AS n,
             COALESCE(TOTAL(r.balance), 0) AS bal, MAX(l.status = 'verified') AS verified
           FROM labels l LEFT JOIN rich_list r ON r.address = l.address
           WHERE ${where} AND l.entity IS NOT NULL ${cat ? '' : "AND l.category != 'cluster'"}
           GROUP BY l.entity ORDER BY verified DESC, bal DESC, n DESC LIMIT 300`,
        )
          .bind(...binds)
          .all<{ entity: string; name: string; category: string; n: number; bal: number; verified: number }>()
      : Promise.resolve({ results: [] }),
    tab === 'recent'
      ? c.env.DB.prepare(`SELECT l.* FROM labels l WHERE ${where} AND l.category != 'cluster' ORDER BY l.created_at DESC LIMIT 200`)
          .bind(...binds)
          .all<Label>()
      : Promise.resolve({ results: [] as Label[] }),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS labels, COUNT(DISTINCT address) AS addresses, COUNT(DISTINCT entity) AS entities,
         COALESCE(SUM(source = 'community'), 0) AS community FROM labels WHERE status != 'hidden'`,
    ).first<{ labels: number; addresses: number; entities: number; community: number }>(),
  ]);
  // Show clusters on the entity tab too when nothing else exists yet
  let ents = entities.results;
  if (tab === 'entities' && !ents.length && !q && !cat) {
    ents = (
      await c.env.DB.prepare(
        `SELECT l.entity, MIN(l.name) AS name, MIN(l.category) AS category, COUNT(DISTINCT l.address) AS n, COALESCE(TOTAL(r.balance),0) AS bal, 0 AS verified
         FROM labels l LEFT JOIN rich_list r ON r.address = l.address WHERE l.status != 'hidden' GROUP BY l.entity ORDER BY bal DESC LIMIT 300`,
      ).all<{ entity: string; name: string; category: string; n: number; bal: number; verified: number }>()
    ).results;
  }
  return page(
    c,
    `${COIN.name} address registry`,
    <LabelsPage tab={tab} entities={ents} recent={recent.results} q={q} cat={cat} totals={totals ?? { labels: 0, addresses: 0, entities: 0, community: 0 }} />,
    { description: `Open registry of ${COIN.name} address labels: exchanges, custodians, funds, miners and whales. Community maintained, free API.` },
  );
});

app.get('/labels/new', (c) => {
  const address = c.req.query('address') ?? '';
  return page(c, 'Submit a label', <NewLabelPage turnstileKey={c.env.TURNSTILE_SITE_KEY} values={{ address }} />);
});

async function handleSubmit(c: C, body: Record<string, string>, asJson: boolean) {
  if (body.website) return asJson ? c.json({ error: 'spam' }, 400) : c.redirect('/labels');
  const who = await clientHash(c.req.raw, c.env);
  if (!(await verifyTurnstile(c.env, body['cf-turnstile-response'], c.req.header('cf-connecting-ip') ?? null))) {
    const err = 'Please complete the bot check.';
    return asJson ? c.json({ error: err }, 400) : page(c, 'Submit a label', <NewLabelPage turnstileKey={c.env.TURNSTILE_SITE_KEY} error={err} values={body} />, {}, 400);
  }
  if (!(await rateLimit(c.env.DB, `sub:${who}`, 20, 3600))) {
    const err = 'Too many submissions. Try again in an hour.';
    return asJson ? c.json({ error: err }, 429) : page(c, 'Slow down', <MessagePage title="Slow down" body={err} />, {}, 429);
  }
  const isAdmin = !!c.env.ADMIN_TOKEN && (c.req.header('authorization') === `Bearer ${c.env.ADMIN_TOKEN}` || c.req.query('token') === c.env.ADMIN_TOKEN);
  const r = await submitLabel(
    c.env,
    { address: body.address, name: body.name, category: body.category, url: body.url, note: body.note, entity: body.entity, replaces: body.replaces ? Number(body.replaces) || undefined : undefined },
    who,
    isAdmin ? 'admin' : 'community',
  );
  if (!r.ok) return asJson ? c.json({ error: r.error }, 400) : page(c, 'Submit a label', <NewLabelPage turnstileKey={c.env.TURNSTILE_SITE_KEY} error={r.error} values={body} />, {}, 400);
  if (asJson) return c.json({ ok: true, id: r.id, merged: r.merged });
  return c.redirect(`/address/${normalizeAddress(body.address)}#labels`, 303);
}

app.post('/labels', async (c) => {
  const form = await c.req.parseBody();
  const body = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, String(v)]));
  return handleSubmit(c, body, false);
});

app.post('/labels/:id/vote', async (c) => {
  const id = Number(c.req.param('id'));
  const { value } = (await c.req.json().catch(() => ({}))) as { value?: number };
  if (!id || (value !== 1 && value !== -1)) return c.json({ error: 'bad request' }, 400);
  const who = await clientHash(c.req.raw, c.env);
  if (!(await rateLimit(c.env.DB, `vote:${who}`, 120, 3600))) return c.json({ error: 'Too many votes, slow down.' }, 429);
  const score = await vote(c.env.DB, id, who, value);
  if (score === null) return c.json({ error: 'not found' }, 404);
  const mine = await myVotes(c.env.DB, who, [id]);
  return c.json({ ok: true, score, mine: mine.get(id) ?? 0 });
});

app.get('/entity/:slug', async (c) => {
  const slug = c.req.param('slug');
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM labels WHERE entity = ? AND status != 'hidden' AND score > ? ORDER BY status = 'verified' DESC, score DESC`,
  )
    .bind(slug, HIDE_SCORE)
    .all<Label>();
  if (!results.length) return page(c, 'Not found', <MessagePage title="Entity not found" body="No labels use this entity yet." />, { noindex: true }, 404);
  const addrs = [...new Set(results.map((l) => l.address))].slice(0, 90);
  const { results: bals } = await c.env.DB.prepare(`SELECT address, balance, rank FROM rich_list WHERE address IN (${addrs.map(() => '?').join(',')})`)
    .bind(...addrs)
    .all<{ address: string; balance: number; rank: number }>();
  const price = await chain.prices(c.executionCtx).then((p) => p.USD).catch(() => 0);
  return page(c, results[0].name, <EntityPage slug={slug} labels={results} balances={new Map(bals.map((b) => [b.address, b]))} price={price} />, {
    description: `${COIN.name} addresses labelled ${results[0].name}.`,
  });
});

// ---------- admin ----------

function isAdmin(c: C) {
  const t = c.req.query('token') ?? '';
  return !!c.env.ADMIN_TOKEN && t === c.env.ADMIN_TOKEN;
}

app.get('/admin', async (c) => {
  if (!isAdmin(c)) return c.text('forbidden', 403);
  const f = c.req.query('f') ?? 'recent';
  const sql =
    f === 'hidden'
      ? `SELECT * FROM labels WHERE status = 'hidden' ORDER BY updated_at DESC LIMIT 300`
      : f === 'low'
        ? `SELECT * FROM labels WHERE score <= 0 AND source = 'community' ORDER BY score ASC LIMIT 300`
        : `SELECT * FROM labels WHERE source IN ('community','admin') ORDER BY created_at DESC LIMIT 300`;
  const { results } = await c.env.DB.prepare(sql).all<Label>();
  return page(c, 'Admin', <AdminPage labels={results} token={c.req.query('token')!} filter={f} />, { noindex: true });
});

app.post('/admin/label/:id', async (c) => {
  if (!isAdmin(c)) return c.text('forbidden', 403);
  const id = Number(c.req.param('id'));
  const { action } = await c.req.parseBody();
  const t = ts();
  if (action === 'delete') {
    await c.env.DB.batch([c.env.DB.prepare('DELETE FROM label_votes WHERE label_id = ?').bind(id), c.env.DB.prepare('DELETE FROM labels WHERE id = ?').bind(id)]);
  } else {
    const status = action === 'verify' ? 'verified' : action === 'hide' ? 'hidden' : 'active';
    await c.env.DB.prepare('UPDATE labels SET status = ?, updated_at = ? WHERE id = ?').bind(status, t, id).run();
  }
  return c.redirect(`/admin?token=${encodeURIComponent(c.req.query('token')!)}`, 303);
});

app.post('/admin/run/:job', async (c) => {
  if (!isAdmin(c)) return c.text('forbidden', 403);
  const job = c.req.param('job');
  if (job === 'richlist') return c.json(await refreshRichList(c.env));
  if (job === 'enrich') return c.json({ enriched: await enrichAddresses(c.env, Number(c.req.query('n')) || 20) });
  if (job === 'stats') return c.json(await refreshStats(c.env));
  return c.json({ error: 'unknown job' }, 404);
});

// ---------- API ----------

const api = new Hono<AppEnv>();
api.use('*', cors());

api.get('/rich-list', async (c) => {
  const limit = Math.min(1000, Math.max(1, Number(c.req.query('limit')) || 100));
  const offset = Math.max(0, Number(c.req.query('offset')) || 0);
  const rows = await richRows(c.env, '', [], limit, offset);
  const labels = await labelsFor(c.env.DB, rows.map((r) => r.address));
  const meta = await richMeta(c.env);
  return c.json({
    updated_at: meta?.at ?? null,
    source: meta?.source ?? null,
    data: rows.map((r) => ({
      rank: r.rank,
      address: r.address,
      balance: r.balance / LITOSHI,
      [COIN.id === 'doge' ? 'balance_koinu' : 'balance_litoshi']: r.balance,
      change_24h: r.d1 === null ? null : (r.balance - r.d1) / LITOSHI,
      change_7d: r.d7 === null ? null : (r.balance - r.d7) / LITOSHI,
      tx_count: r.tx_count,
      last_active: r.last_active,
      labels: (labels.get(r.address) ?? []).map(pubLabel),
    })),
  });
});

function pubLabel(l: Label) {
  return { id: l.id, address: l.address, name: l.name, category: l.category, entity: l.entity, url: l.url, note: l.note, source: l.source, verified: l.status === 'verified', score: l.score, created_at: l.created_at };
}

api.get('/labels', async (c) => {
  const since = Number(c.req.query('since')) || 0;
  const limit = Math.min(5000, Math.max(1, Number(c.req.query('limit')) || 500));
  const { results } = await c.env.DB.prepare(`SELECT * FROM labels WHERE status != 'hidden' AND score > ? AND updated_at >= ? ORDER BY updated_at DESC LIMIT ?`)
    .bind(HIDE_SCORE, since, limit)
    .all<Label>();
  return c.json({ license: 'CC0-1.0', data: results.map(pubLabel) });
});

api.get('/labels/:address', async (c) => {
  const a = normalizeAddress(c.req.param('address'));
  const ls = (await allLabelsForAddress(c.env.DB, a)).filter((l) => l.score > HIDE_SCORE);
  return c.json({ address: a, data: ls.map(pubLabel) });
});

api.post('/labels', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, string>;
  return handleSubmit(c as unknown as C, body, true);
});

api.post('/labels/:id/vote', async (c) => {
  const id = Number(c.req.param('id'));
  const { value } = (await c.req.json().catch(() => ({}))) as { value?: number };
  if (!id || (value !== 1 && value !== -1)) return c.json({ error: 'bad request' }, 400);
  const who = await clientHash(c.req.raw, c.env);
  if (!(await rateLimit(c.env.DB, `vote:${who}`, 120, 3600))) return c.json({ error: 'rate limited' }, 429);
  const score = await vote(c.env.DB, id, who, value);
  return score === null ? c.json({ error: 'not found' }, 404) : c.json({ ok: true, score });
});

api.get('/entity/:slug', async (c) => {
  const { results } = await c.env.DB.prepare(`SELECT * FROM labels WHERE entity = ? AND status != 'hidden' AND score > ?`).bind(c.req.param('slug'), HIDE_SCORE).all<Label>();
  return c.json({ entity: c.req.param('slug'), data: results.map(pubLabel) });
});

api.get('/address/:address', async (c) => {
  const a = normalizeAddress(c.req.param('address'));
  if (!isAddress(a)) return c.json({ error: 'invalid address' }, 400);
  try {
    const [st, ls, rank] = await Promise.all([
      chain.address(a, c.executionCtx),
      allLabelsForAddress(c.env.DB, a),
      c.env.DB.prepare('SELECT rank FROM rich_list WHERE address = ?').bind(a).first<{ rank: number }>(),
    ]);
    const bal = st.chain_stats.funded_txo_sum - st.chain_stats.spent_txo_sum;
    return c.json({
      address: a,
      balance: bal / LITOSHI,
      [COIN.id === 'doge' ? 'balance_koinu' : 'balance_litoshi']: bal,
      received: st.chain_stats.funded_txo_sum / LITOSHI,
      sent: st.chain_stats.spent_txo_sum / LITOSHI,
      tx_count: st.chain_stats.tx_count,
      unconfirmed: (st.mempool_stats.funded_txo_sum - st.mempool_stats.spent_txo_sum) / LITOSHI,
      rank: rank?.rank ?? null,
      labels: ls.filter((l) => l.score > HIDE_SCORE).map(pubLabel),
    });
  } catch (e) {
    if (e instanceof NotFound) return c.json({ error: 'not found' }, 404);
    throw e;
  }
});

api.get('/tx/:id', async (c) => {
  const id = c.req.param('id').toLowerCase();
  if (!isTxid(id)) return c.json({ error: 'invalid txid' }, 400);
  try {
    const tx = await chain.tx(id, c.executionCtx);
    const labels = await labelsFor(c.env.DB, ioAddresses([tx]));
    const lab = (a?: string) => (a ? (labels.get(a) ?? []).map((l) => l.name) : []);
    return c.json({
      ...tx,
      vin: tx.vin.map((i) => ({ ...i, labels: lab(i.prevout?.scriptpubkey_address) })),
      vout: tx.vout.map((o) => ({ ...o, labels: lab(o.scriptpubkey_address) })),
    });
  } catch (e) {
    if (e instanceof NotFound) return c.json({ error: 'not found' }, 404);
    throw e;
  }
});

api.get('/stats', async (c) => {
  const [s, dist] = await Promise.all([
    getStats(c.env, c.executionCtx),
    c.env.DB.prepare(
      `SELECT COALESCE(TOTAL(CASE WHEN rank <= 10 THEN balance END),0) AS top10, COALESCE(TOTAL(CASE WHEN rank <= 100 THEN balance END),0) AS top100, COALESCE(TOTAL(balance),0) AS top1000 FROM rich_list`,
    ).first<{ top10: number; top100: number; top1000: number }>(),
  ]);
  return c.json({ ...s, distribution: dist });
});

app.route('/api/v1', api);

app.get('/api', (c) => page(c, 'API', <ApiPage base={c.env.SITE_URL} />, { description: `Free JSON API for the ${COIN.name} rich list and address label registry.` }));

app.get('/robots.txt', (c) => c.text(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /search\nSitemap: ${c.env.SITE_URL}/sitemap.xml\n`));

app.get('/sitemap.xml', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT address FROM rich_list ORDER BY rank LIMIT 1000').all<{ address: string }>();
  const { results: ents } = await c.env.DB.prepare(`SELECT DISTINCT entity FROM labels WHERE entity IS NOT NULL AND status != 'hidden' AND category != 'cluster' LIMIT 1000`).all<{ entity: string }>();
  const base = c.env.SITE_URL;
  const urls = ['/', '/rich-list', '/labels', '/blocks', '/api', ...results.map((r) => `/address/${r.address}`), ...ents.map((e) => `/entity/${e.entity}`)];
  return c.body(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${base}${u}</loc></url>`).join('')}</urlset>`,
    200,
    { 'content-type': 'application/xml' },
  );
});

app.notFound((c) => page(c, 'Not found', <MessagePage title="Page not found" body="Try searching for an address, transaction, block or label." />, { noindex: true }, 404));

app.onError((err, c) => {
  console.error('error', c.req.url, err);
  if (c.req.path.startsWith('/api/')) return c.json({ error: 'upstream or server error' }, 502);
  return page(c, 'Error', <MessagePage title="Something went wrong" body="The chain data source may be busy. Refresh in a moment." />, { noindex: true }, 502);
});

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    useEnv(env);
    ctx.waitUntil(runScheduled(env, event.cron));
  },
} satisfies ExportedHandler<Env>;
