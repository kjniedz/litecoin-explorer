// Solo mining pages on the hub: /solo (the hall of fame: every solo and unclaimed block with the address
// that was paid), /solo/odds (expected time to a block for a given miner on every Scrypt chain),
// /solo/block/:chain/:height (a printable certificate for one block) and /digibyte-scrypt.
import type { Child } from 'hono/jsx';
import { AUX, AUX_BY_ID, auxDash, RIGS, TWO32, type AuxId } from '../lib/aux';
import { cleanTag, dgbPoolShare, dgbState, soloBlock, soloBlocks, soloCoverage, soloFinders, soloMonths, type DgbState, type SoloRow } from '../alts';
import type { Ctx } from '../lib/chain';
import { Card, StatTile } from './ui';
import { Histogram, ShareBars } from './charts';
import type { PageMeta } from './layout';

export const SOLO_PATHS = ['/solo', '/solo/odds', '/digibyte-scrypt'];
export const isSoloPath = (p: string) => SOLO_PATHS.includes(p) || /^\/solo\/block\/[a-z]{2,5}\/\d{1,9}$/.test(p);

export interface SoloDeps {
  ltc: D1Database;
  alts: D1Database;
  ctx: Ctx;
  render: (path: string, title: string, body: Child, opts?: Partial<PageMeta>, status?: number) => Response;
}

const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);
const int = (n: number) => Math.round(n).toLocaleString('en-US');

/** DigiByte scrypt: one fifth of blocks at a 15 second chain target, so one scrypt block about every 75 s. */
const DGB_SCRYPT_SECONDS = 75;

const CHAIN_NAME: Record<string, string> = { ltc: 'Litecoin', dgb: 'DigiByte (scrypt)', ...Object.fromEntries(AUX.map((c) => [c.id, c.name])) };
const TICKER: Record<string, string> = { ltc: 'LTC', dgb: 'DGB', ...Object.fromEntries(AUX.map((c) => [c.id, c.ticker])) };

const ago = (t: number) => {
  const s = Math.max(0, now() - t);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 2 * DAY) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / DAY)} days ago`;
};
const dateStr = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
const longDate = (t: number) => new Date(t * 1000).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
const timeStr = (t: number) => new Date(t * 1000).toISOString().slice(11, 16);
const short = (a: string) => (a.length > 20 ? `${a.slice(0, 10)}...${a.slice(-6)}` : a);
const coins = (n: number | null, tk: string) => (n == null ? '-' : `${n.toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 0 : 4 })} ${tk}`);
const usd = (n: number) => (n >= 1000 ? `$${int(n)}` : n >= 1 ? `$${n.toFixed(2)}` : n >= 0.01 ? `$${n.toFixed(3)}` : `$${n.toPrecision(2)}`);

/** "3.2 years", "5 months", "11 days", "4 hours", "9 minutes". */
export function duration(seconds: number): string {
  if (!Number.isFinite(seconds)) return 'never';
  const f = (v: number, u: string) => {
    const r = v >= 10 ? Math.round(v) : Math.round(v * 10) / 10;
    return `${r} ${u}${r === 1 ? '' : 's'}`;
  };
  if (seconds < 3600) return f(seconds / 60, 'minute');
  if (seconds < 2 * DAY) return f(seconds / 3600, 'hour');
  if (seconds < 60 * DAY) return f(seconds / DAY, 'day');
  if (seconds < 730 * DAY) return f(seconds / (30.44 * DAY), 'month');
  return f(seconds / (365.25 * DAY), 'year');
}
const chance = (perDay: number, days: number) => 1 - Math.exp(-perDay * days);
const pctStr = (p: number) => (p >= 0.995 ? '>99%' : p < 0.001 ? '<0.1%' : p < 0.1 ? `${(p * 100).toFixed(1)}%` : `${Math.round(p * 100)}%`);

/** Links for a block and an address. Litecoin and our own chains stay on the family; DigiByte goes to digiexplorer.info. */
function blockHref(r: { chain: string; height: number; hash: string | null }): string | null {
  if (r.chain === 'ltc') return `/ltc/block/${r.height}`;
  if (r.chain === 'dgb') return r.hash ? `https://digiexplorer.info/block/${r.hash}` : null;
  const c = AUX_BY_ID[r.chain as AuxId];
  if (c?.site) return `/${c.site}/block/${r.height}`;
  return null;
}
function addrHref(chain: string, a: string): string | null {
  if (chain === 'ltc') return `/ltc/address/${a}`;
  if (chain === 'dgb') return `https://digiexplorer.info/address/${a}`;
  return null;
}
const ext = (href: string) => href.startsWith('http');

function A(props: { href: string | null; children: Child; cls?: string }) {
  if (!props.href) return <span class={props.cls}>{props.children}</span>;
  return ext(props.href) ? (
    <a href={props.href} class={props.cls} rel="nofollow noopener" target="_blank">
      {props.children}
    </a>
  ) : (
    <a href={props.href} class={props.cls}>
      {props.children}
    </a>
  );
}

function viaText(r: { kind: string; via: string | null; tag: string | null }): string {
  if (r.via === 'Mined directly') return 'Mined directly on the chain';
  if (r.kind === 'solo') return r.via ?? 'Solo pool';
  const t = cleanTag(r.tag);
  return t ? `Tag "${t}"` : 'No readable tag';
}

function BlockTable(props: { rows: SoloRow[]; chain: string; cert?: boolean }) {
  const tk = TICKER[props.chain] ?? '';
  if (!props.rows.length) return <p class="muted">No blocks in this window yet.</p>;
  return (
    <div class="table-wrap">
      <table class="tbl solo-tbl">
        <thead>
          <tr>
            <th>Found</th>
            <th>Block</th>
            <th>How</th>
            <th>Paid to</th>
            <th class="r">Reward</th>
            {props.cert ? <th class="r">Certificate</th> : null}
          </tr>
        </thead>
        <tbody>
          {props.rows.map((r) => (
            <tr>
              <td data-l="Found">
                <span title={`${dateStr(r.time)} ${timeStr(r.time)} UTC`}>{ago(r.time)}</span>
              </td>
              <td data-l="Block" class="num">
                <A href={blockHref(r)}>{int(r.height)}</A>
              </td>
              <td data-l="How">{r.kind === 'solo' ? <strong>{viaText(r)}</strong> : <span class="muted">{viaText(r)}</span>}</td>
              <td data-l="Paid to" class="mono">
                {r.address ? <A href={addrHref(r.chain, r.address)}>{short(r.address)}</A> : <span class="muted">not read</span>}
              </td>
              <td data-l="Reward" class="num r">
                {coins(r.reward, tk)}
              </td>
              {props.cert ? (
                <td data-l="Certificate" class="r">
                  <a href={`/solo/block/${r.chain}/${r.height}`}>View</a>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------- /solo ----------

const TABS: [string, string][] = [
  ['ltc', 'Litecoin'],
  ['dgb', 'DigiByte scrypt'],
  ['aux', 'Merge-mined chains'],
];

interface SoloPageData {
  chain: string;
  solo: SoloRow[];
  unknown: SoloRow[];
  finders: Awaited<ReturnType<typeof soloFinders>>;
  repeat: Awaited<ReturnType<typeof soloFinders>>;
  months: Awaited<ReturnType<typeof soloMonths>>;
  cover: Awaited<ReturnType<typeof soloCoverage>>;
  counts: { ltcSolo: number; ltcUnknown: number; dgbSolo: number; newestLtc: number | null };
  l9Days: number | null;
}

export function SoloPage(d: SoloPageData) {
  const isAux = d.chain === 'aux';
  const tk = TICKER[d.chain] ?? '';
  const cov = isAux ? null : d.cover.find((c) => c.chain === d.chain);
  const months = d.months.filter((m) => (isAux ? m.chain !== 'ltc' && m.chain !== 'dgb' : m.chain === d.chain));
  const byMonth = new Map<string, number>();
  for (const m of months) byMonth.set(m.month, (byMonth.get(m.month) ?? 0) + m.solo);
  const bins = [...byMonth.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-12);
  return (
    <>
      <section class="hero">
        <div class="kicker">Solo blocks</div>
        <h1>Solo mining hall of fame</h1>
        <p class="lead">
          Every Litecoin block found by a solo miner, and every block no known pool claims, with the address that was paid. DigiByte scrypt and the merge-mined chains are covered too. Updated hourly.
        </p>
      </section>
      <div class="tiles">
        <StatTile label="Litecoin solo blocks, 30 days" value={int(d.counts.ltcSolo)} sub="solo pool tag" href="/solo?chain=ltc" />
        <StatTile label="Unclaimed Litecoin blocks, 30 days" value={int(d.counts.ltcUnknown)} sub="no known pool tag" href="/solo?chain=ltc#unclaimed" />
        <StatTile label="DigiByte scrypt solo blocks, 30 days" value={int(d.counts.dgbSolo)} sub="solo pool tag" href="/solo?chain=dgb" />
        <StatTile label="Newest Litecoin solo block" value={d.counts.newestLtc ? ago(d.counts.newestLtc) : '-'} sub={d.l9Days ? `one Antminer L9 expects one every ${duration(d.l9Days * DAY)}` : undefined} href="/solo/odds" />
      </div>
      <nav class="tabs" aria-label="Chain">
        {TABS.map(([id, name]) => (
          <a href={`/solo?chain=${id}`} class={id === d.chain ? 'on' : ''} aria-current={id === d.chain ? 'page' : undefined}>
            {name}
          </a>
        ))}
      </nav>
      <Card title={isAux ? 'Solo and unclaimed blocks on merge-mined chains' : `Latest solo blocks on ${CHAIN_NAME[d.chain]}`} right={<a href="/solo/odds">What are my odds?</a>}>
        {isAux ? (
          <AuxTable rows={[...d.solo, ...d.unknown].sort((a, b) => b.time - a.time).slice(0, 60)} />
        ) : (
          <>
            <BlockTable rows={d.solo} chain={d.chain} cert />
            <p class="muted small">
              Blocks whose coinbase carries a solo service's tag. On a solo pool the finder is paid the whole block directly, so the address is the miner's own.
            </p>
          </>
        )}
      </Card>
      {!isAux ? (
        <Card title={`Unclaimed blocks on ${CHAIN_NAME[d.chain]}`} cls="anchor" right={<span class="muted small">no recognised pool tag</span>}>
          <div id="unclaimed" />
          <BlockTable rows={d.unknown} chain={d.chain} cert />
          <p class="muted small">
            No known pool signed these. Some are solo miners running their own node, some are small or private pools that do not tag their blocks. An address that finds a block every day is a farm or a pool, not a lone miner.
          </p>
        </Card>
      ) : null}
      {!isAux ? (
        <div class="grid-2">
          <Card title="Most solo blocks by address">
            <FinderTable rows={d.finders} chain={d.chain} tk={tk} />
            <p class="muted small">Solo pool blocks only{cov?.oldest ? `, since ${longDate(cov.oldest)}` : ''}.</p>
          </Card>
          <Card title="Most unclaimed blocks by address">
            <FinderTable rows={d.repeat} chain={d.chain} tk={tk} tag />
            <p class="muted small">Unclaimed blocks. The top of this list is private farms and pools that do not tag.</p>
          </Card>
        </div>
      ) : null}
      {bins.length > 1 ? (
        <Card title="Solo blocks per month">
          <Histogram bins={bins.map(([m, v]) => ({ label: new Date(m + '-01T00:00:00Z').toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }) + (m.endsWith('-01') ? ` ${m.slice(2, 4)}` : ''), value: v, title: `${m}: ${v} solo blocks` }))} />
        </Card>
      ) : null}
      <div class="grid-2">
        <Card title="What counts as a solo block">
          <p>
            Pools write their name into the coinbase of every block they find. A block counts as <strong>solo</strong> here when that tag belongs to a solo service (solopool.org, MySoloPool, Mining-Dutch solo and others), where the finder keeps the whole block. A block is <strong>unclaimed</strong> when
            no known pool tag is present.
          </p>
          <p>
            Litecoin comes from litecoinspace.org, which groups every block by its tag. DigiByte comes from every scrypt block on digiexplorer.info. Merge-mined chains come from our hourly <a href="/pools">pool watch</a> sample, so that list is partial.
          </p>
        </Card>
        <Card title="Mine for a block of your own">
          <ul>
            <li>
              <a href="/solo/odds">Solo odds calculator</a>: how long your miner should take to find a block on each chain.
            </li>
            <li>
              <a href="/digibyte-scrypt">DigiByte scrypt</a>: the scrypt chain where a single miner finds blocks most often.
            </li>
            <li>
              <a href="/merge-mining">Merge-mining dashboard</a>: what pooled mining pays across the Litecoin family.
            </li>
          </ul>
          <p class="muted small">Found one? Every block on this page has a certificate you can print.</p>
        </Card>
      </div>
      {cov ? (
        <p class="muted small">
          {CHAIN_NAME[d.chain]}: {int(cov.blocks)} blocks recorded{cov.oldest ? ` from ${longDate(cov.oldest)}` : ''}
          {cov.newest ? `, newest ${ago(cov.newest)}` : ''}.
        </p>
      ) : null}
    </>
  );
}

function AuxTable(props: { rows: SoloRow[] }) {
  if (!props.rows.length) return <p class="muted">No solo or unclaimed blocks in the sample yet.</p>;
  return (
    <>
      <div class="table-wrap">
        <table class="tbl solo-tbl">
          <thead>
            <tr>
              <th>Found</th>
              <th>Chain</th>
              <th>Block</th>
              <th>How</th>
            </tr>
          </thead>
          <tbody>
            {props.rows.map((r) => (
              <tr>
                <td data-l="Found">{ago(r.time)}</td>
                <td data-l="Chain">{CHAIN_NAME[r.chain] ?? r.chain}</td>
                <td data-l="Block" class="num">
                  <A href={blockHref(r)}>{int(r.height)}</A>
                </td>
                <td data-l="How">{r.kind === 'solo' ? <strong>{viaText(r)}</strong> : <span class="muted">{viaText(r)}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p class="muted small">
        From the newest 10 blocks per chain read each hour, so most blocks are not seen. "Mined directly" means the block carries no AuxPoW proof: it was mined on the chain itself, not merge-mined with Litecoin. Payout addresses are not read for these chains yet.
      </p>
    </>
  );
}

function FinderTable(props: { rows: Awaited<ReturnType<typeof soloFinders>>; chain: string; tk: string; tag?: boolean }) {
  if (!props.rows.length) return <p class="muted">None yet.</p>;
  return (
    <div class="table-wrap">
      <table class="tbl solo-tbl">
        <thead>
          <tr>
            <th>Address</th>
            <th class="r">Blocks</th>
            <th>Last</th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((r) => (
            <tr>
              <td data-l="Address" class="mono">
                <A href={addrHref(props.chain, r.address)}>{short(r.address)}</A>
                {props.tag && cleanTag(r.tag) ? <span class="muted small"> {cleanTag(r.tag)}</span> : r.via ? <span class="muted small"> {r.via}</span> : null}
              </td>
              <td data-l="Blocks" class="num r">
                {int(r.blocks)}
              </td>
              <td data-l="Last">{ago(r.last)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

async function soloRoute(url: URL, d: SoloDeps): Promise<Response> {
  const q = url.searchParams.get('chain');
  const chain = q === 'dgb' || q === 'aux' ? q : 'ltc';
  const since30 = now() - 30 * DAY;
  const auxIds = AUX.map((c) => c.id).filter((id) => id !== 'ltc');
  const [solo, unknown, finders, repeat, months, cover, counts, dash] = await Promise.all([
    chain === 'aux' ? Promise.all(auxIds.map((c) => soloBlocks(d.alts, { chain: c, kind: 'solo', limit: 30 }))).then((x) => x.flat()) : soloBlocks(d.alts, { chain, kind: 'solo', limit: 30 }),
    chain === 'aux' ? Promise.all(auxIds.map((c) => soloBlocks(d.alts, { chain: c, kind: 'unknown', limit: 30 }))).then((x) => x.flat()) : soloBlocks(d.alts, { chain, kind: 'unknown', limit: 30 }),
    chain === 'aux' ? Promise.resolve([]) : soloFinders(d.alts, chain, { kind: 'solo', limit: 15 }),
    chain === 'aux' ? Promise.resolve([]) : soloFinders(d.alts, chain, { kind: 'unknown', limit: 10 }),
    soloMonths(d.alts, 12),
    soloCoverage(d.alts),
    d.alts
      .prepare(
        "SELECT SUM(chain = 'ltc' AND kind = 'solo') AS ltcSolo, SUM(chain = 'ltc' AND kind = 'unknown') AS ltcUnknown, SUM(chain = 'dgb' AND kind = 'solo') AS dgbSolo, MAX(CASE WHEN chain = 'ltc' AND kind = 'solo' THEN time END) AS newestLtc FROM solo_blocks WHERE time >= ?",
      )
      .bind(since30)
      .first<SoloPageData['counts']>()
      .catch(() => null),
    auxDash(d.ltc, d.ctx).catch(() => null),
  ]);
  const ltcDiff = dash?.coins.find((c) => c.id === 'ltc')?.difficulty;
  const l9Days = ltcDiff ? (ltcDiff * TWO32) / (16e9 * DAY) : null;
  const name = chain === 'aux' ? 'merge-mined chains' : CHAIN_NAME[chain];
  return d.render(
    '/solo',
    chain === 'ltc' ? 'Solo mining hall of fame: Litecoin solo blocks' : `Solo blocks on ${name}`,
    <SoloPage chain={chain} solo={solo} unknown={unknown} finders={finders} repeat={repeat} months={months} cover={cover} counts={counts ?? { ltcSolo: 0, ltcUnknown: 0, dgbSolo: 0, newestLtc: null }} l9Days={l9Days} />,
    {
      description:
        chain === 'ltc'
          ? 'Every Litecoin block found by a solo miner or no known pool, with the address that was paid, the solo pool used and a printable certificate. Plus DigiByte scrypt and merge-mined chains. Updated hourly.'
          : `Solo and unclaimed blocks on ${name}, with the address that was paid. Updated hourly.`,
      // The DigiByte list lives on /digibyte-scrypt (same solo blocks plus the chain stats).
      canonical: chain === 'ltc' ? '/solo' : chain === 'dgb' ? '/digibyte-scrypt' : `/solo?chain=${chain}`,
      crumbs: [
        ['Home', '/'],
        ['Solo blocks', '/solo'],
      ],
    },
  );
}

// ---------- /solo/odds ----------

interface OddsRow {
  id: string;
  name: string;
  ticker: string;
  difficulty: number;
  blockSeconds: number | null;
  reward: number | null;
  price: number | null;
  parent?: boolean;
  separate?: boolean;
}

export function OddsPage(props: { rows: OddsRow[]; hash: number; rig: string; count: number; gh: number; label: string }) {
  const { rows, hash } = props;
  const per = (r: OddsRow) => (hash / (r.difficulty * TWO32)) * DAY; // blocks per day
  const ltc = rows.find((r) => r.id === 'ltc');
  const dgb = rows.find((r) => r.id === 'dgb');
  return (
    <>
      <section class="hero">
        <div class="kicker">Solo odds</div>
        <h1>How long until you find a block solo?</h1>
        <p class="lead">Pick a miner and see the average time to a block of your own on Litecoin, DigiByte scrypt and every merge-mined chain, at today's difficulty.</p>
      </section>
      <Card>
        <form method="get" action="/solo/odds" class="mm-form odds-form">
          <label>
            Miner
            <select name="rig">
              <option value="">Custom hashrate</option>
              {RIGS.map((r) => (
                <option value={r.id} selected={r.id === props.rig}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            How many
            <input name="n" type="number" min="1" max="100000" step="1" value={String(props.count)} inputmode="numeric" />
          </label>
          <label>
            Custom hashrate (GH/s)
            <input name="gh" type="number" min="0" step="any" value={props.rig ? '' : String(props.gh)} placeholder="used when Miner is Custom" inputmode="decimal" />
          </label>
          <div>
            <button class="btn" type="submit">
              Show my odds
            </button>
          </div>
        </form>
      </Card>
      {hash > 0 && ltc ? (
        <div class="odds-lead">
          <p>
            With <strong>{props.label}</strong>, you would find a Litecoin block about once every <strong>{duration(DAY / per(ltc))}</strong>: a {pctStr(chance(per(ltc), 365))} chance of at least one in the next year.
            {dgb ? (
              <>
                {' '}
                On DigiByte scrypt the same hashrate finds one about every <strong>{duration(DAY / per(dgb))}</strong>.
              </>
            ) : null}
          </p>
        </div>
      ) : null}
      {hash > 0 ? (
        <Card title={`Solo odds at ${fmtHash(hash)}`} right={<span class="muted small">today's difficulty</span>}>
          <div class="table-wrap">
            <table class="tbl odds-tbl">
              <thead>
                <tr>
                  <th>Chain</th>
                  <th class="r">One block every</th>
                  <th class="r">Chance in 30 days</th>
                  <th class="r">Chance in a year</th>
                  <th class="r">Block reward</th>
                  <th class="r">Network</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const p = per(r);
                  const net = r.blockSeconds ? (r.difficulty * TWO32) / r.blockSeconds : null;
                  return (
                    <tr class={r.parent || r.separate ? 'odds-main' : ''}>
                      <td data-l="Chain">
                        <strong>{r.name}</strong> <span class="muted small">{r.ticker}</span>
                        {r.separate ? <div class="muted small">separate chain, not merge-mined</div> : r.parent ? <div class="muted small">parent chain</div> : null}
                      </td>
                      <td data-l="One block every" class="num r">
                        {duration(DAY / p)}
                      </td>
                      <td data-l="Chance in 30 days" class="num r">
                        {pctStr(chance(p, 30))}
                      </td>
                      <td data-l="Chance in a year" class="num r">
                        {pctStr(chance(p, 365))}
                      </td>
                      <td data-l="Block reward" class="num r">
                        {r.reward != null ? coins(r.reward, r.ticker) : '-'}
                        {r.reward != null && r.price ? <div class="muted small">{usd(r.reward * r.price)}</div> : null}
                      </td>
                      <td data-l="Network" class="num r muted">
                        {net ? fmtHash(net) : '-'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p class="muted small">
            Average times. Finding a block is pure chance every second, so a miner can strike in week one or wait three times the average. Network hashrate is estimated from difficulty and the target block time.
          </p>
        </Card>
      ) : (
        <Card>
          <p class="muted">Enter a hashrate above to see your odds.</p>
        </Card>
      )}
      <div class="grid-2">
        <Card title="Merge mining gives you every ticket at once">
          <p>
            A solo setup that merge-mines enters Litecoin and the merge-mined chains with the same hashrate at the same time, so the rows from Dogecoin down are extra chances on top of Litecoin, not instead of it. Which aux chains you get depends on the solo pool or the node software you run.
          </p>
          <p>DigiByte is a separate chain with its own scrypt difficulty. Hashrate pointed at DigiByte leaves Litecoin.</p>
        </Card>
        <Card title="Solo or pool: same coins, different luck">
          <p>
            Over a long enough time, solo and pooled mining pay the same, less the pool fee. A pool smooths the payouts into a steady daily trickle. Solo pays nothing until it pays a whole block. Solo makes sense when you want the block itself, or when the average wait is short enough to live with.
          </p>
          <p>
            <a href="/calculator">Pooled earnings calculator</a> - <a href="/solo">Solo blocks found this month</a>
          </p>
        </Card>
      </div>
    </>
  );
}

function fmtHash(h: number): string {
  const u: [number, string][] = [
    [1e15, 'PH/s'],
    [1e12, 'TH/s'],
    [1e9, 'GH/s'],
    [1e6, 'MH/s'],
    [1e3, 'kH/s'],
  ];
  for (const [d, s] of u) if (h >= d) return `${(h / d).toLocaleString('en-US', { maximumFractionDigits: h / d >= 100 ? 0 : 2 })} ${s}`;
  return `${h.toFixed(0)} H/s`;
}

async function oddsRoute(url: URL, d: SoloDeps): Promise<Response> {
  const q = url.searchParams;
  const rigQ = q.get('rig');
  const rig = rigQ === null ? 'l9' : RIGS.find((r) => r.id === rigQ)?.id ?? '';
  const count = Math.min(100_000, Math.max(1, Math.floor(Number(q.get('n')) || 1)));
  const gh = Math.min(1e9, Math.max(0, Number(q.get('gh')) || 0));
  const r = RIGS.find((x) => x.id === rig);
  const hash = r ? r.hash * count : gh * 1e9 * count;
  const label = r ? `${count > 1 ? `${count} x ` : 'one '}${r.name.replace(/\s*\(.*\)$/, '')} (${fmtHash(hash)})` : `${fmtHash(hash)}`;
  const [dash, dgb] = await Promise.all([auxDash(d.ltc, d.ctx).catch(() => null), dgbState(d.alts)]);
  const rows: OddsRow[] = [];
  for (const c of AUX) {
    const s = dash?.coins.find((x) => x.id === c.id);
    if (!s?.difficulty) continue;
    rows.push({ id: c.id, name: c.name, ticker: c.ticker, difficulty: s.difficulty, blockSeconds: c.blockSeconds, reward: s.reward, price: s.price, parent: c.parent });
    if (c.id === 'ltc' && dgb?.difficulty) rows.push(dgbRow(dgb));
  }
  return d.render('/solo/odds', 'Solo mining odds calculator: Litecoin, DigiByte and Dogecoin', <OddsPage rows={rows} hash={hash} rig={rig} count={count} gh={gh} label={label} />, {
    description: 'How long an Antminer L9, L7, DG1+ or any Scrypt miner takes on average to find a block solo on Litecoin, DigiByte scrypt, Dogecoin and every merge-mined chain, with the chance of at least one block in 30 days and a year.',
    canonical: '/solo/odds',
    crumbs: [
      ['Home', '/'],
      ['Solo blocks', '/solo'],
      ['Odds', '/solo/odds'],
    ],
  });
}

function dgbRow(s: DgbState): OddsRow {
  return { id: 'dgb', name: 'DigiByte', ticker: 'DGB', difficulty: s.difficulty!, blockSeconds: DGB_SCRYPT_SECONDS, reward: s.reward, price: s.price, separate: true };
}

// ---------- /solo/block/:chain/:height ----------

export function CertPage(props: { r: SoloRow; tk: string; price: number | null }) {
  const { r, tk } = props;
  const name = CHAIN_NAME[r.chain] ?? r.chain;
  const tag = cleanTag(r.tag);
  return (
    <>
      <article class="cert">
        <div class="cert-in">
          <p class="cert-chain">{name}</p>
          <h1 class="cert-h">Block {int(r.height)}</h1>
          <p class="cert-line">
            {r.kind === 'solo' ? 'Found solo' : 'Found without a known pool'} on {longDate(r.time)} at {timeStr(r.time)} UTC
          </p>
          <dl class="cert-kv">
            {r.reward != null ? (
              <>
                <dt>Reward</dt>
                <dd>{coins(r.reward, tk)}</dd>
              </>
            ) : null}
            {r.address ? (
              <>
                <dt>Paid to</dt>
                <dd class="mono">{r.address}</dd>
              </>
            ) : null}
            <dt>How</dt>
            <dd>{viaText(r)}</dd>
            {tag && r.kind === 'solo' ? (
              <>
                <dt>Coinbase tag</dt>
                <dd class="mono">{tag}</dd>
              </>
            ) : null}
            {r.hash ? (
              <>
                <dt>Block hash</dt>
                <dd class="mono cert-hash">{r.hash}</dd>
              </>
            ) : null}
          </dl>
          <p class="cert-foot">Recorded by ScryptScan from the public {name} blockchain.</p>
        </div>
      </article>
      <div class="cert-actions no-print">
        <p class="muted small">Print this page or save it as a PDF from your browser's print menu. The page prints on one sheet without the site header.</p>
        <p>
          {blockHref(r) ? (
            <>
              <A href={blockHref(r)}>Open the block</A>
              {' - '}
            </>
          ) : null}
          {r.address && addrHref(r.chain, r.address) ? (
            <>
              <A href={addrHref(r.chain, r.address)}>Finder's address</A>
              {' - '}
            </>
          ) : null}
          <a href={`/solo?chain=${r.chain === 'ltc' || r.chain === 'dgb' ? r.chain : 'aux'}`}>All solo blocks</a>
        </p>
      </div>
    </>
  );
}

async function certRoute(p: string, d: SoloDeps): Promise<Response> {
  const [, , , chain, h] = p.split('/');
  const r = await soloBlock(d.alts, chain, Number(h));
  if (!r)
    return d.render(p, 'Block not in the solo registry', <Card title="Not in the solo registry"><p>This block is not one we recorded as solo or unclaimed. It may have been found by a known pool, or it is older than our records.</p><p><a href="/solo">Back to the hall of fame</a></p></Card>, { noindex: true }, 404);
  return d.render(p, `${CHAIN_NAME[chain] ?? chain} block ${int(r.height)}, ${r.kind === 'solo' ? 'found solo' : 'found without a known pool'}`, <CertPage r={r} tk={TICKER[chain] ?? ''} price={null} />, {
    description: `${CHAIN_NAME[chain] ?? chain} block ${int(r.height)} was found ${r.kind === 'solo' ? 'by a solo miner' : 'without a known pool'} on ${longDate(r.time)}${r.reward != null ? `, paying ${coins(r.reward, TICKER[chain] ?? '')}` : ''}. A printable certificate.`,
    noindex: true,
    crumbs: [
      ['Home', '/'],
      ['Solo blocks', '/solo'],
      [`Block ${int(r.height)}`, p],
    ],
  });
}

// ---------- /digibyte-scrypt ----------

export function DgbPage(props: { s: DgbState | null; share: Awaited<ReturnType<typeof dgbPoolShare>>; day: number; solo: SoloRow[] }) {
  const { s, share } = props;
  const net = s?.difficulty ? (s.difficulty * TWO32) / DGB_SCRYPT_SECONDS : null;
  const l9 = s?.difficulty ? (16e9 / (s.difficulty * TWO32)) * DAY : null;
  return (
    <>
      <section class="hero">
        <div class="kicker">DigiByte scrypt</div>
        <h1>DigiByte scrypt mining: pools, solo blocks and odds</h1>
        <p class="lead">
          DigiByte splits its blocks between five mining algorithms, and scrypt is one of them. It is the scrypt chain where a single miner finds blocks most often, which makes it the home of solo mining. Read from every scrypt block, updated hourly.
        </p>
      </section>
      <div class="tiles">
        <StatTile label="Scrypt difficulty" value={s?.difficulty ? int(s.difficulty) : '-'} sub={s?.height ? `at block ${int(s.height)}` : undefined} />
        <StatTile label="Scrypt hashrate" value={net ? fmtHash(net) : '-'} sub="estimated from difficulty" />
        <StatTile label="Scrypt blocks, last 24 hours" value={props.day ? int(props.day) : '-'} sub={s?.reward ? `${coins(s.reward, 'DGB')} each` : undefined} />
        <StatTile label="One Antminer L9 solo" value={l9 ? `${l9 >= 1 ? l9.toFixed(1) : l9.toFixed(2)} blocks a day` : '-'} sub={l9 && s?.reward && s.price ? `about ${usd(l9 * s.reward * s.price)} a day` : undefined} href="/solo/odds" />
      </div>
      <div class="grid-2">
        <Card title="Who mines DigiByte scrypt, last 7 days" right={<span class="muted small">{share.total ? `${int(share.total)} blocks` : ''}</span>}>
          {share.total ? (
            <ShareBars
              rows={share.rows.slice(0, 10).map((r, i) => ({
                name: r.pool === 'Unknown' ? 'No known pool tag' : r.pool,
                pct: r.share * 100,
                right: `${(r.share * 100).toFixed(1)}%`,
                color: `s${(i % 6) + 1}`,
              }))}
            />
          ) : (
            <p class="muted">Collecting the first blocks.</p>
          )}
          {share.unknownTags.length ? (
            <p class="muted small">
              Most common untagged-pool text: {share.unknownTags.map((t) => cleanTag(t.tag)).filter(Boolean).filter((t, i, a) => a.indexOf(t) === i).slice(0, 4).join(', ') || 'none readable'}.
            </p>
          ) : null}
        </Card>
        <Card title="How DigiByte mining works">
          <p>
            DigiByte runs five proof-of-work algorithms side by side: scrypt, SHA-256, Skein, Qubit and Odocrypt. Each algorithm has its own difficulty and aims for a fifth of the blocks. The chain targets a block every 15 seconds, so a scrypt block about every 75 seconds.
          </p>
          <p>
            DigiByte is not merge-mined with Litecoin. A Litecoin miner pointed at DigiByte stops mining Litecoin and Dogecoin. In return, its scrypt difficulty is a tiny fraction of Litecoin's, so one miner finds blocks there often.
          </p>
        </Card>
      </div>
      <Card title="Latest DigiByte scrypt solo blocks" right={<a href="/solo?chain=dgb">All</a>}>
        <BlockTable rows={props.solo} chain="dgb" cert />
      </Card>
      <p class="muted small">
        Block data from digiexplorer.info; the scrypt blocks are picked out by the algorithm bits in each block's version. Price from CoinGecko. ScryptScan is not affiliated with the DigiByte project.
      </p>
    </>
  );
}

async function dgbRoute(d: SoloDeps): Promise<Response> {
  const [s, share, day, solo] = await Promise.all([
    dgbState(d.alts),
    dgbPoolShare(d.alts, 7),
    d.alts
      .prepare("SELECT COUNT(*) AS n FROM aux_blocks WHERE chain = 'dgb' AND time >= ?")
      .bind(now() - DAY)
      .first<{ n: number }>()
      .then((r) => r?.n ?? 0)
      .catch(() => 0),
    soloBlocks(d.alts, { chain: 'dgb', kind: 'solo', limit: 10 }),
  ]);
  return d.render('/digibyte-scrypt', 'DigiByte scrypt mining: pools, solo blocks and odds', <DgbPage s={s} share={share} day={day} solo={solo} />, {
    description: 'DigiByte scrypt difficulty, hashrate, pool share and solo blocks, read from every scrypt block. How often one Antminer L9 finds a DigiByte block solo. Updated hourly.',
    crumbs: [
      ['Home', '/'],
      ['Solo blocks', '/solo'],
      ['DigiByte scrypt', '/digibyte-scrypt'],
    ],
  });
}

export async function soloRouteFor(p: string, url: URL, d: SoloDeps): Promise<Response | null> {
  if (p === '/solo') return soloRoute(url, d);
  if (p === '/solo/odds') return oddsRoute(url, d);
  if (p === '/digibyte-scrypt') return dgbRoute(d);
  if (p.startsWith('/solo/block/')) return certRoute(p, d);
  return null;
}
