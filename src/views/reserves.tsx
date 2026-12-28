// Exchange reserves on the hub: /reserves ranks every labelled exchange and custodian by the Litecoin and
// Dogecoin its known addresses hold, with daily history from the rich list snapshots, and
// /reserves/:slug shows one exchange across both chains. Not an audit: only labelled addresses in the
// top 10,000 count, and liabilities are unknown.
import type { Child } from 'hono/jsx';
import { auxDash } from '../lib/aux';
import { HIDE_SCORE } from '../lib/labels';
import { entityName } from '../lib/whales';
import type { Ctx } from '../lib/chain';
import { Card, LineChart, StatTile, ChangePill } from './ui';
import type { PageMeta } from './layout';

export const isReservesPath = (p: string) => p === '/reserves' || /^\/reserves\/[a-z0-9][a-z0-9-]{0,47}$/.test(p);

export interface ReservesDeps {
  ltc: D1Database;
  doge: D1Database;
  ctx: Ctx;
  render: (path: string, title: string, body: Child, opts?: Partial<PageMeta>, status?: number) => Response;
}

const UNIT = 1e8;
const DAY = 86400;
const HISTORY_DAYS = 90;
const CATS = "('exchange', 'custodian')";
const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
const int = (n: number) => Math.round(n).toLocaleString('en-US');
const big = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(1)}K` : int(n));
const usd = (n: number) => (n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(0)}K` : `$${int(n)}`);

type Coin = 'ltc' | 'doge';
const COIN: Record<Coin, { name: string; ticker: string }> = { ltc: { name: 'Litecoin', ticker: 'LTC' }, doge: { name: 'Dogecoin', ticker: 'DOGE' } };

interface Holding {
  entity: string;
  name: string;
  addresses: number;
  listed: number;
  coins: number;
  series: [number, number][];
  d7: number | null;
  d30: number | null;
}

/** Labelled exchange addresses, one row per (address, entity). */
const ENTITY_ADDRS = `SELECT DISTINCT address, entity FROM labels WHERE status != 'hidden' AND score > ${HIDE_SCORE} AND entity IS NOT NULL AND category IN ${CATS}`;

/** Holdings by entity on one chain, with daily history. `only` limits it to one entity. */
async function holdings(db: D1Database, only?: string): Promise<Holding[]> {
  const f = only ? ' AND entity = ?' : '';
  const b = only ? [only] : [];
  const since = day(Math.floor(Date.now() / 1000) - HISTORY_DAYS * DAY);
  const [cur, hist, names] = await Promise.all([
    db
      .prepare(`WITH e AS (${ENTITY_ADDRS}${f}) SELECT e.entity, COUNT(*) AS n, COUNT(r.address) AS listed, COALESCE(TOTAL(r.balance), 0) AS bal FROM e LEFT JOIN rich_list r ON r.address = e.address GROUP BY e.entity`)
      .bind(...b)
      .all<{ entity: string; n: number; listed: number; bal: number }>(),
    db
      .prepare(`WITH e AS (${ENTITY_ADDRS}${f}) SELECT e.entity, d.day, TOTAL(d.balance) AS b FROM e JOIN rich_daily d ON d.address = e.address WHERE d.day >= ? AND d.rank > 0 GROUP BY e.entity, d.day ORDER BY d.day`)
      .bind(...b, since)
      .all<{ entity: string; day: string; b: number }>(),
    db
      .prepare(`SELECT entity, name FROM labels WHERE status != 'hidden' AND score > ? AND entity IS NOT NULL AND category IN ${CATS}${f} ORDER BY status = 'verified' DESC, score DESC`)
      .bind(HIDE_SCORE, ...b)
      .all<{ entity: string; name: string }>(),
  ]);
  const nameOf = new Map<string, string>();
  for (const r of names.results) if (!nameOf.has(r.entity)) nameOf.set(r.entity, r.name);
  const series = new Map<string, [number, number][]>();
  for (const r of hist.results) {
    const s = series.get(r.entity) ?? [];
    s.push([Date.parse(r.day + 'T00:00:00Z') / 1000, r.b / UNIT]);
    series.set(r.entity, s);
  }
  const t = Math.floor(Date.now() / 1000);
  return cur.results.map((r) => {
    const s = series.get(r.entity) ?? [];
    const coins = r.bal / UNIT;
    // Replace today's partial snapshot with the live figure so the last point matches the table.
    const pts = s.filter((p) => p[0] < Date.parse(day(t) + 'T00:00:00Z') / 1000);
    if (coins > 0) pts.push([t, coins]);
    const raw = nameOf.get(r.entity) ?? null;
    return { entity: r.entity, name: entityName(raw, r.entity) + (raw && /defunct/i.test(raw) ? ' (defunct)' : ''), addresses: r.n, listed: r.listed, coins, series: pts, d7: change(pts, 7), d30: change(pts, 30) };
  });
}

/** Percent change against the oldest point at least `days` old (null without that much history). */
function change(pts: [number, number][], days: number): number | null {
  if (pts.length < 2) return null;
  const last = pts[pts.length - 1];
  const target = last[0] - days * DAY;
  const then = [...pts].reverse().find((p) => p[0] <= target + DAY / 2);
  if (!then || !then[1]) return null;
  return ((last[1] - then[1]) / then[1]) * 100;
}

/** Sum of many series by day. */
function total(list: Holding[]): [number, number][] {
  const m = new Map<number, number>();
  for (const h of list) for (const [x, y] of h.series) {
    const k = x % DAY === 0 ? x : Math.floor(Date.now() / 1000);
    m.set(k, (m.get(k) ?? 0) + y);
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]);
}

interface Row {
  entity: string;
  name: string;
  ltc: Holding | null;
  doge: Holding | null;
  usd: number;
}

export function ReservesPage(props: { rows: Row[]; ltcTotal: [number, number][]; dogeTotal: [number, number][]; px: { ltc: number | null; doge: number | null } }) {
  const { rows, px } = props;
  const sumL = rows.reduce((a, r) => a + (r.ltc?.coins ?? 0), 0);
  const sumD = rows.reduce((a, r) => a + (r.doge?.coins ?? 0), 0);
  const lc = change(props.ltcTotal, 7);
  const d7 = rows.some((r) => r.ltc?.d7 != null || r.doge?.d7 != null);
  const dc = change(props.dogeTotal, 7);
  return (
    <>
      <section class="hero">
        <div class="kicker">Exchange reserves</div>
        <h1>Litecoin and Dogecoin held by exchanges</h1>
        <p class="lead">What each exchange's known wallets hold on chain, ranked by value, with daily history. Built from the open label registry and the top 10,000 addresses on each chain.</p>
      </section>
      <div class="tiles">
        <StatTile label="LTC in exchange wallets" value={`${big(sumL)} LTC`} sub={px.ltc ? usd(sumL * px.ltc) : undefined} change={lc} spark={props.ltcTotal.map((p) => p[1])} sparkLabel="LTC held by labelled exchanges" />
        <StatTile label="DOGE in exchange wallets" value={`${big(sumD)} DOGE`} sub={px.doge ? usd(sumD * px.doge) : undefined} change={dc} spark={props.dogeTotal.map((p) => p[1])} sparkLabel="DOGE held by labelled exchanges" />
        <StatTile label="Exchanges tracked" value={int(rows.length)} sub="with labelled wallets" />
      </div>
      <Card title="Reserves by exchange" right={<span class="muted small">{d7 ? 'change over 7 days' : '7 day changes appear once a week of history is in'}</span>}>
        <div class="table-wrap">
          <table class="tbl res-tbl">
            <thead>
              <tr>
                <th>#</th>
                <th>Exchange</th>
                <th class="r">Litecoin</th>
                {d7 ? <th class="r">7d</th> : null}
                <th class="r">Dogecoin</th>
                {d7 ? <th class="r">7d</th> : null}
                <th class="r">Value</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr>
                  <td class="muted" data-l="#">
                    {i + 1}
                  </td>
                  <td data-l="Exchange">
                    <a href={`/reserves/${r.entity}`}>
                      <strong>{r.name}</strong>
                    </a>
                  </td>
                  <td class="num r" data-l="Litecoin">
                    {r.ltc?.coins ? `${big(r.ltc.coins)} LTC` : <span class="muted">-</span>}
                  </td>
                  {d7 ? (
                    <td class="r" data-l="LTC 7d">
                      {r.ltc?.coins ? <ChangePill pct={r.ltc.d7} /> : null}
                    </td>
                  ) : null}
                  <td class="num r" data-l="Dogecoin">
                    {r.doge?.coins ? `${big(r.doge.coins)} DOGE` : <span class="muted">-</span>}
                  </td>
                  {d7 ? (
                    <td class="r" data-l="DOGE 7d">
                      {r.doge?.coins ? <ChangePill pct={r.doge.d7} /> : null}
                    </td>
                  ) : null}
                  <td class="num r" data-l="Value">
                    {r.usd ? usd(r.usd) : '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <div class="grid-2">
        <Card title="Litecoin on exchanges">
          <LineChart points={props.ltcTotal} fmt={(y) => `${big(y)} LTC`} label="LTC held" />
        </Card>
        <Card title="Dogecoin on exchanges">
          <LineChart points={props.dogeTotal} fmt={(y) => `${big(y)} DOGE`} label="DOGE held" color="s2" />
        </Card>
      </div>
      <ReservesCaveat />
    </>
  );
}

function ReservesCaveat() {
  return (
    <Card title="What these numbers are, and are not">
      <p>
        Each figure is the sum of the addresses our label registry ties to that exchange, counted while they sit in the top 10,000 on their chain. Labels come from exchanges' own proof of reserves files, public lists and the community; every one shows its source on the address page.
      </p>
      <p>
        This is not an audit. Exchanges hold coins in wallets nobody has labelled, so real reserves are higher, and an address that drops out of the top 10,000 leaves the history. What an exchange owes its customers is not on chain at all. <a href="/ltc/labels/new">Add a label</a> if you know a wallet we miss.
      </p>
    </Card>
  );
}

async function indexRoute(d: ReservesDeps): Promise<Response> {
  const [ltc, doge, dash] = await Promise.all([holdings(d.ltc).catch(() => []), holdings(d.doge).catch(() => []), auxDash(d.ltc, d.ctx).catch(() => null)]);
  const px = { ltc: dash?.coins.find((c) => c.id === 'ltc')?.price ?? null, doge: dash?.coins.find((c) => c.id === 'doge')?.price ?? null };
  const by = new Map<string, Row>();
  for (const [coin, list] of [['ltc', ltc], ['doge', doge]] as const)
    for (const h of list) {
      if (!h.coins) continue;
      const r = by.get(h.entity) ?? { entity: h.entity, name: h.name, ltc: null, doge: null, usd: 0 };
      r[coin] = h;
      r.usd += h.coins * (px[coin] ?? 0);
      by.set(h.entity, r);
    }
  const rows = [...by.values()].sort((a, b) => b.usd - a.usd || (b.ltc?.coins ?? 0) - (a.ltc?.coins ?? 0));
  return d.render('/reserves', 'Exchange Reserves: Litecoin and Dogecoin Held by Exchanges', <ReservesPage rows={rows} ltcTotal={total(ltc)} dogeTotal={total(doge)} px={px} />, {
    description: `How much Litecoin and Dogecoin ${rows
      .slice(0, 4)
      .map((r) => r.name)
      .join(', ')} and ${Math.max(0, rows.length - 4)} more exchanges hold in their known wallets, with daily history and 7 day changes. Free, from the open label registry.`,
    crumbs: [
      ['Home', '/'],
      ['Exchange reserves', '/reserves'],
    ],
  });
}

// ---------- /reserves/:slug ----------

async function topAddrs(db: D1Database, slug: string): Promise<{ address: string; balance: number; rank: number }[]> {
  return (
    await db
      .prepare(`WITH e AS (${ENTITY_ADDRS} AND entity = ?) SELECT r.address, r.balance, r.rank FROM e JOIN rich_list r ON r.address = e.address ORDER BY r.balance DESC LIMIT 8`)
      .bind(slug)
      .all<{ address: string; balance: number; rank: number }>()
      .catch(() => ({ results: [] as { address: string; balance: number; rank: number }[] }))
  ).results;
}

export function ExchangeReservesPage(props: { slug: string; name: string; h: Record<Coin, Holding | null>; top: Record<Coin, { address: string; balance: number; rank: number }[]>; px: Record<Coin, number | null> }) {
  const { slug, name, h, top, px } = props;
  const coinsShown = (['ltc', 'doge'] as Coin[]).filter((c) => h[c]);
  const value = coinsShown.reduce((a, c) => a + (h[c]?.coins ?? 0) * (px[c] ?? 0), 0);
  return (
    <>
      <section class="hero">
        <div class="kicker">Exchange reserves</div>
        <h1>{name} reserves</h1>
        <p class="lead">
          The {coinsShown.map((c) => COIN[c].name).join(' and ')} held by {name}'s labelled wallets{value ? `, worth about ${usd(value)} today` : ''}, with daily history.
        </p>
      </section>
      <div class="tiles">
        {coinsShown.map((c) => (
          <StatTile
            label={`${COIN[c].ticker} held`}
            value={`${big(h[c]!.coins)} ${COIN[c].ticker}`}
            sub={`${int(h[c]!.listed)} of ${int(h[c]!.addresses)} labelled addresses in the top 10,000`}
            change={h[c]!.d7}
            spark={h[c]!.series.map((p) => p[1])}
            sparkLabel={`${COIN[c].ticker} held by ${name}`}
          />
        ))}
        {coinsShown.map((c) => (h[c]!.d30 != null ? <StatTile label={`${COIN[c].ticker}, 30 day change`} value={<ChangePill pct={h[c]!.d30} />} sub={px[c] ? usd(h[c]!.coins * px[c]!) : undefined} /> : null))}
      </div>
      {coinsShown.map((c) => (
        <Card title={`${name} ${COIN[c].name} holdings`} right={<a href={`/${c}/entity/${slug}`}>All {COIN[c].name} wallets</a>}>
          <LineChart points={h[c]!.series} fmt={(y) => `${big(y)} ${COIN[c].ticker}`} label={`${COIN[c].ticker} held`} color={c === 'doge' ? 's2' : 'accent'} />
          {top[c].length ? (
            <div class="table-wrap">
              <table class="tbl res-tbl">
                <thead>
                  <tr>
                    <th>Largest wallets</th>
                    <th class="r">Balance</th>
                    <th class="r">Rank</th>
                  </tr>
                </thead>
                <tbody>
                  {top[c].map((a) => (
                    <tr>
                      <td class="mono" data-l="Wallet">
                        <a href={`/${c}/address/${a.address}`}>{a.address.length > 24 ? `${a.address.slice(0, 12)}...${a.address.slice(-8)}` : a.address}</a>
                      </td>
                      <td class="num r" data-l="Balance">
                        {int(a.balance / UNIT)} {COIN[c].ticker}
                      </td>
                      <td class="num r muted" data-l="Rank">
                        #{int(a.rank)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Card>
      ))}
      <div class="grid-2">
        <ReservesCaveat />
        <Card title="Related">
          <ul>
            <li>
              <a href="/reserves">All exchange reserves</a>
            </li>
            {coinsShown.map((c) => (
              <li>
                <a href={`/${c}/whales?entity=${slug}`}>
                  {name} {COIN[c].name} whale transfers
                </a>
              </li>
            ))}
            <li>
              <a href="/ltc/flows">Litecoin exchange flows</a>
            </li>
          </ul>
        </Card>
      </div>
    </>
  );
}

async function exchangeRoute(p: string, d: ReservesDeps): Promise<Response> {
  const slug = p.split('/')[2];
  const [ltc, doge, tl, td, dash] = await Promise.all([
    holdings(d.ltc, slug).catch(() => []),
    holdings(d.doge, slug).catch(() => []),
    topAddrs(d.ltc, slug),
    topAddrs(d.doge, slug),
    auxDash(d.ltc, d.ctx).catch(() => null),
  ]);
  const h: Record<Coin, Holding | null> = { ltc: ltc[0]?.coins ? ltc[0] : null, doge: doge[0]?.coins ? doge[0] : null };
  if (!h.ltc && !h.doge)
    return d.render(p, 'Exchange not found', <Card title="No reserves for this exchange"><p>No labelled exchange wallets with a balance in the top 10,000 use this name.</p><p><a href="/reserves">All exchange reserves</a></p></Card>, { noindex: true }, 404);
  const name = (h.ltc ?? h.doge)!.name;
  const px: Record<Coin, number | null> = { ltc: dash?.coins.find((c) => c.id === 'ltc')?.price ?? null, doge: dash?.coins.find((c) => c.id === 'doge')?.price ?? null };
  const both = h.ltc && h.doge;
  const list = [h.ltc ? `${big(h.ltc.coins)} LTC` : '', h.doge ? `${big(h.doge.coins)} DOGE` : ''].filter(Boolean).join(' and ');
  return d.render(p, `${name} ${both ? 'Litecoin and Dogecoin' : h.ltc ? 'Litecoin (LTC)' : 'Dogecoin (DOGE)'} Reserves`, <ExchangeReservesPage slug={slug} name={name} h={h} top={{ ltc: tl, doge: td }} px={px} />, {
    description: `${name} holds ${list} in its labelled wallets. Daily reserves history, 7 and 30 day changes and its largest ${both ? 'LTC and DOGE' : h.ltc ? 'LTC' : 'DOGE'} wallets.`,
    crumbs: [
      ['Home', '/'],
      ['Exchange reserves', '/reserves'],
      [name, p],
    ],
  });
}

export async function reservesRoute(p: string, d: ReservesDeps): Promise<Response> {
  return p === '/reserves' ? indexRoute(d) : exchangeRoute(p, d);
}

/** Exchanges with any labelled balance, for the sitemap. */
export async function reserveSlugs(ltc: D1Database, doge: D1Database): Promise<string[]> {
  const q = `WITH e AS (${ENTITY_ADDRS}) SELECT DISTINCT e.entity FROM e JOIN rich_list r ON r.address = e.address`;
  const [a, b] = await Promise.all([ltc, doge].map((db) => db.prepare(q).all<{ entity: string }>().then((r) => r.results.map((x) => x.entity)).catch(() => [] as string[])));
  return [...new Set([...a, ...b])].filter((s) => !s.startsWith('bic-')).sort();
}
