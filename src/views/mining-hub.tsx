// Merge-mining pages on the hub: /merge-mining (explainer and live dashboard), /calculator
// (profitability across LTC and every aux chain) and /tracker (payout addresses, nothing stored).
// miningRoute() is the only entry point worker.tsx needs.
import type { Child } from 'hono/jsx';
import { raw } from 'hono/html';
import { inlineScript } from '../lib/security';
import type { PageMeta } from './layout';
import { Card } from './ui';
import {
  addrReport,
  AUX,
  AUX_BY_ID,
  auxDash,
  coinsPerDay,
  detectChain,
  MAX_ADDRESSES,
  normAddr,
  POOLS,
  RIGS,
  TRACK_IDS,
  validFor,
  type AddrReport,
  type AuxDash,
  type AuxId,
  type AuxStat,
  type TrackId,
} from '../lib/aux';

type Render = (path: string, title: string, body: Child, opts?: Partial<PageMeta>, status?: number) => Response;

export interface MiningDeps {
  db: D1Database;
  ctx: ExecutionContext;
  render: Render;
}

// ---------- formatting ----------

/** Significant-digit number for tiny and huge values alike. */
function fmt(n: number, sig = 4): string {
  if (!Number.isFinite(n)) return 'unknown';
  const a = Math.abs(n);
  if (a === 0) return '0';
  if (a >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (a >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: a >= 100 ? 2 : 4 });
  return tiny(n, sig);
}

/** Fixed notation with `sig` significant digits (no 1e-7 style output). */
function tiny(n: number, sig: number): string {
  const d = Math.min(14, Math.max(0, sig - 1 - Math.floor(Math.log10(Math.abs(n)))));
  return n.toFixed(d).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

function money(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return 'unknown';
  const a = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (a >= 1000) return sign + '$' + a.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (a >= 0.01) return sign + '$' + a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (a === 0) return '$0.00';
  return sign + '$' + tiny(a, 2);
}

const share = (x: number) => (x < 0.001 ? '<0.1%' : `${(x * 100).toFixed(1)}%`);

/** Coin prices keep three significant digits below $1. */
function priceFmt(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return 'unknown';
  return n >= 1 ? money(n) : '$' + tiny(n, 3);
}

function diff(n: number | null): string {
  if (!n) return 'unknown';
  if (n >= 1e9) return (n / 1e9).toFixed(2) + ' G';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + ' M';
  if (n >= 1e3) return (n / 1e3).toFixed(2) + ' K';
  return n.toFixed(2);
}

function when(ts: number): string {
  return new Date(ts * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function coinLink(c: (typeof AUX)[number]): Child {
  if (c.site) return <a href={`/${c.site}`}>{c.name}</a>;
  if (c.explorer) return <a href={c.explorer} rel="nofollow noopener">{c.name}</a>;
  return <>{c.name}</>;
}

const STYLE = raw(`<style>
.mm-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;align-items:end}
.mm-form label{display:flex;flex-direction:column;gap:4px;font-size:.85rem;font-weight:600}
.mm-form input,.mm-form select{font:inherit;font-weight:400;padding:8px 10px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--ink);min-width:0}
.mm-form .row{display:flex;gap:6px}.mm-form .row input{flex:1}
.mm-coins{display:flex;flex-wrap:wrap;gap:6px 14px;margin:12px 0 4px;font-size:.88rem}
.mm-coins label{display:inline-flex;gap:5px;align-items:center;font-weight:500}
.mm-total{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:4px 0 16px}
.mm-total div{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);padding:12px 14px}
.mm-total span{display:block;font-size:.78rem;color:var(--muted);text-transform:uppercase;letter-spacing:.05em}
.mm-total strong{font-size:1.25rem}
.mm-total span.small{text-transform:none;letter-spacing:0}
.mm-steps{line-height:1.6;max-width:820px}
.mm-addr{word-break:break-all}
tr.mm-off td{opacity:.45}
</style>`);

// ---------- /merge-mining ----------

function perGh(s: AuxStat): number | null {
  if (!s.difficulty || !s.reward || s.price === null) return null;
  return coinsPerDay(1e9, s.difficulty, s.reward) * s.price;
}

export function MergeMiningPage(props: { dash: AuxDash }) {
  const { dash } = props;
  const paid = (id: AuxId) => !!(AUX_BY_ID[id].parent || AUX_BY_ID[id].bigPool);
  const total = dash.coins.reduce((a, s) => a + (paid(s.id) ? (perGh(s) ?? 0) : 0), 0);
  const ltc = perGh(dash.coins.find((s) => s.id === 'ltc')!) ?? 0;
  return (
    <>
      {STYLE}
      <section class="hero">
        <div class="kicker">Merge mining</div>
        <h1>The Scrypt merge-mining family</h1>
        <p class="lead">
          One Scrypt miner pointed at Litecoin can earn several more coins at the same time, with no extra power. Here is what each chain pays right now, how merge mining works and which pools actually pay the extra coins out.
        </p>
      </section>
      <div class="mm-total">
        <div>
          <span>LTC plus big-pool aux coins, per GH/s</span>
          <strong>{money(total)}</strong> <span class="small">per day, before fees and power</span>
        </div>
        <div>
          <span>Litecoin alone</span>
          <strong>{money(ltc)}</strong> <span class="small">per GH/s per day</span>
        </div>
        <div>
          <span>Extra from aux chains</span>
          <strong>{ltc ? `+${Math.round(((total - ltc) / ltc) * 100)}%` : 'unknown'}</strong> <span class="small">on top of LTC</span>
        </div>
      </div>
      <Card title="Live dashboard" right={<span class="muted small">Updated {when(dash.updated)}</span>}>
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Chain</th>
                <th>Role</th>
                <th class="r">Price</th>
                <th class="r">Difficulty</th>
                <th class="r">Block reward</th>
                <th class="r">Block time</th>
                <th class="r">Height</th>
                <th class="r">Per GH/s per day</th>
              </tr>
            </thead>
            <tbody>
              {dash.coins.map((s) => {
                const c = AUX_BY_ID[s.id];
                const v = perGh(s);
                return (
                  <tr>
                    <td>
                      <strong>{coinLink(c)}</strong> <span class="muted small">{c.ticker}</span>
                    </td>
                    <td>{c.parent ? <span class="chip">parent</span> : <span class="muted small">{c.bigPool ? 'aux' : 'aux, no big pool'}</span>}</td>
                    <td class="num r">{priceFmt(s.price)}</td>
                    <td class="num r">{diff(s.difficulty)}</td>
                    <td class="num r" title={s.rewardLive ? 'Read from the chain tip' : 'Documented subsidy, not read live'}>
                      {s.reward ? `${fmt(s.reward)} ${c.ticker}` : 'unknown'}
                      {s.reward && !s.rewardLive ? '*' : ''}
                    </td>
                    <td class="num r">{c.blockSeconds ? (c.blockSeconds >= 120 ? `${c.blockSeconds / 60} min` : `${c.blockSeconds} s`) : 'unknown'}</td>
                    <td class="num r">{s.height ? s.height.toLocaleString('en-US') : 'unknown'}</td>
                    <td class="num r">{v !== null ? `${money(v)}` : 'unknown'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p class="muted small">
          Difficulty is the mean of the last 10 blocks where the chain API lists them (aux chain difficulty swings block to block). Per GH/s per day = 1 GH/s / (difficulty x 2^32) x 86,400 x block reward x price. * reward not read live, documented value shown. Junkcoin shows the miners' 80%; the other 20% goes to its development fund by consensus. Totals count only Litecoin and the aux coins a big pool still pays (aux, no big pool rows are left out). Prices: CoinGecko.
        </p>
        <p>
          <a class="btn" href="/calculator">Open the calculator</a> <a class="btn ghost" href="/tracker">Track your payouts</a>
        </p>
      </Card>
      <div class="grid-2">
        <Card title="How merge mining works">
          <div class="mm-steps">
            <p>
              Merge mining (auxiliary proof of work, AuxPoW) lets one round of hashing count for several chains that use the same algorithm. Litecoin is the parent chain. Dogecoin, Bellscoin, Pepecoin and the others are auxiliary chains that accept a Litecoin block
              header as proof of work.
            </p>
            <p>
              The pool puts a hash of each aux block into the Litecoin coinbase. When a share meets an aux chain's lower difficulty, the pool submits it there and earns that chain's block reward, even if the share does not solve a Litecoin block. The miner pays
              for power once and collects from every chain the pool supports.
            </p>
            <p>
              Every aux chain has its own difficulty, set by how much hashrate merge-mines it. Small chains such as Bellscoin or Pepecoin have difficulties far below Litecoin, so blocks are found constantly and payouts are steady, but each coin is only worth what
              its market pays.
            </p>
          </div>
        </Card>
        <Card title="Which pools pay the aux coins">
          <table class="tbl">
            <tbody>
              {POOLS.map((p) => (
                <tr>
                  <td>
                    <a href={p.url} rel="nofollow noopener">
                      <strong>{p.name}</strong>
                    </a>
                  </td>
                  <td class="small">{p.aux}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p class="muted small">
            Pool terms change. Check your pool's merged mining settings before relying on these notes, and see the <a href="/pools">pool watch</a> for who actually mined each chain this week.
          </p>
        </Card>
      </div>
      <Card title="Questions">
        {FAQ_MM.map(([q, a]) => (
          <>
            <h3>{q}</h3>
            <p>{a}</p>
          </>
        ))}
      </Card>
    </>
  );
}

export const FAQ_MM: [string, string][] = [
  ['Does merge mining use more power?', 'No. The same hashes are checked against every chain, so a merge-mining rig uses exactly the power it would use mining Litecoin alone.'],
  ['Which coins can a Litecoin miner merge-mine?', 'Dogecoin is the big one. F2Pool also pays Bellscoin, Pepecoin, Dingocoin, Luckycoin and, since December 2026, Soqucoin. Junkcoin, Shibacoin, TrumPOW and CraftCoin still accept merge-mined blocks, but F2Pool stopped paying them in July 2026, so few miners earn them today.'],
  ['Why did I not receive my Bellscoin or Pepecoin?', 'On F2Pool, aux coins are only paid to a payout address set for that coin. Without one they are forfeited. Set an address for every coin you want, then track it on the payout tracker.'],
  ['Is merge mining worth it?', 'Dogecoin usually pays as much as Litecoin or more. The smaller aux coins add a little on top. Use the calculator with your own hashrate and power price to see the split.'],
];

// ---------- /calculator ----------

interface CalcIn {
  rig: string;
  hash: number; // H/s
  unit: 'mh' | 'gh';
  hashInput: number;
  watts: number;
  kwh: number;
  fee: number;
  coins: Set<AuxId>;
}

function parseCalc(url: URL, dash: AuxDash): CalcIn {
  const q = url.searchParams;
  const num = (k: string, d: number, lo: number, hi: number) => {
    const raw = q.get(k);
    const v = Number(raw);
    return raw !== null && raw !== '' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  };
  // A picked miner wins over the number fields (without JS the fields still hold the old values).
  // With no miner and no hashrate the page shows an Antminer L7.
  const rig = RIGS.find((r) => r.id === q.get('rig')) ?? (q.get('h') ? undefined : RIGS.find((r) => r.id === 'l7')!);
  const unit: 'mh' | 'gh' = rig ? (rig.hash < 1e9 ? 'mh' : 'gh') : q.get('u') === 'mh' ? 'mh' : 'gh';
  const hashInput = rig ? (unit === 'mh' ? rig.hash / 1e6 : rig.hash / 1e9) : num('h', 0, 0, 1e9);
  const known = dash.coins.filter((s) => s.difficulty && s.reward && (AUX_BY_ID[s.id].parent || AUX_BY_ID[s.id].bigPool)).map((s) => s.id);
  const picked = q.getAll('c').filter((c): c is AuxId => c in AUX_BY_ID);
  return {
    rig: rig?.id ?? '',
    hash: hashInput * (unit === 'mh' ? 1e6 : 1e9),
    unit,
    hashInput,
    watts: rig ? rig.watts : num('w', 0, 0, 1e6),
    kwh: num('kwh', 0.1, 0, 10),
    fee: num('fee', 2, 0, 100),
    coins: new Set(q.get('f') ? picked : known),
  };
}

export function CalculatorPage(props: { dash: AuxDash; input: CalcIn }) {
  const { dash, input } = props;
  const rows = dash.coins.map((s) => {
    const c = AUX_BY_ID[s.id];
    const ok = !!(s.difficulty && s.reward);
    const coins = ok ? coinsPerDay(input.hash, s.difficulty!, s.reward!) : null;
    const usd = coins !== null && s.price !== null ? coins * s.price : null;
    return { s, c, on: input.coins.has(s.id) && ok, coins, usd };
  });
  const gross = rows.reduce((a, r) => a + (r.on && r.usd ? r.usd : 0), 0);
  const fee = (gross * input.fee) / 100;
  const power = (input.watts / 1000) * 24 * input.kwh;
  const profit = gross - fee - power;
  const data = {
    coins: dash.coins.map((s) => ({ id: s.id, ticker: AUX_BY_ID[s.id].ticker, d: s.difficulty, r: s.reward, p: s.price })),
    rigs: RIGS.map((r) => ({ id: r.id, h: r.hash, w: r.watts })),
  };
  return (
    <>
      {STYLE}
      <section class="hero">
        <div class="kicker">Merge mining</div>
        <h1>Merge mining calculator</h1>
        <p class="lead">What a Scrypt miner earns per day across Litecoin, Dogecoin, Bellscoin, Pepecoin and the other merge-mined chains, at live difficulty and prices, after pool fee and power.</p>
      </section>
      <Card>
        <form class="mm-calc" method="get" action="/calculator" id="mm-calc">
          <input type="hidden" name="f" value="1" />
          <div class="mm-form">
            <label>
              Miner
              <select name="rig" data-mm-rig>
                <option value="">Custom</option>
                {RIGS.map((r) => (
                  <option value={r.id} selected={r.id === input.rig}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Hashrate
              <span class="row">
                <input name="h" type="number" step="any" min="0" value={String(input.hashInput)} inputmode="decimal" />
                <select name="u">
                  <option value="gh" selected={input.unit === 'gh'}>
                    GH/s
                  </option>
                  <option value="mh" selected={input.unit === 'mh'}>
                    MH/s
                  </option>
                </select>
              </span>
            </label>
            <label>
              Power (W)
              <input name="w" type="number" step="any" min="0" value={String(input.watts)} inputmode="decimal" />
            </label>
            <label>
              Electricity ($/kWh)
              <input name="kwh" type="number" step="any" min="0" value={String(input.kwh)} inputmode="decimal" />
            </label>
            <label>
              Pool fee (%)
              <input name="fee" type="number" step="any" min="0" max="100" value={String(input.fee)} inputmode="decimal" />
            </label>
            <div>
              <button class="btn" type="submit">
                Calculate
              </button>
            </div>
          </div>
          <div class="mm-coins">
            <span class="muted">Coins your pool pays:</span>
            {rows.map((r) => (
              <label>
                <input type="checkbox" name="c" value={r.s.id} checked={input.coins.has(r.s.id)} disabled={!r.coins && r.coins !== 0} />
                {r.c.ticker}
              </label>
            ))}
          </div>
        </form>
      </Card>
      <div class="mm-total" id="mm-total">
        <div>
          <span>Revenue / day</span>
          <strong data-mm="gross">{money(gross)}</strong>
        </div>
        <div>
          <span>Pool fee / day</span>
          <strong data-mm="fee">{money(fee)}</strong>
        </div>
        <div>
          <span>Power / day</span>
          <strong data-mm="power">{money(power)}</strong>
        </div>
        <div>
          <span>Profit / day</span>
          <strong data-mm="profit" class={profit < 0 ? 'neg' : 'pos'}>
            {money(profit)}
          </strong>
        </div>
        <div>
          <span>Profit / 30 days</span>
          <strong data-mm="profit30" class={profit < 0 ? 'neg' : 'pos'}>
            {money(profit * 30)}
          </strong>
        </div>
      </div>
      <Card title="Per coin, per day" right={<span class="muted small">Data {when(dash.updated)}</span>}>
        <div class="table-wrap">
          <table class="tbl" id="mm-rows">
            <thead>
              <tr>
                <th>Coin</th>
                <th class="r">Difficulty</th>
                <th class="r">Reward</th>
                <th class="r">Price</th>
                <th class="r">Coins / day</th>
                <th class="r">USD / day</th>
                <th class="r">Share</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr class={r.on ? '' : 'mm-off'} data-mm-row={r.s.id}>
                  <td>
                    <strong>{coinLink(r.c)}</strong> <span class="muted small">{r.c.ticker}</span>
                  </td>
                  <td class="num r">{diff(r.s.difficulty)}</td>
                  <td class="num r">{r.s.reward ? fmt(r.s.reward) : 'unknown'}</td>
                  <td class="num r">{priceFmt(r.s.price)}</td>
                  <td class="num r" data-mm="coins">
                    {r.coins !== null ? fmt(r.coins) : 'unknown'}
                  </td>
                  <td class="num r" data-mm="usd">
                    {r.usd !== null ? money(r.usd) : 'unknown'}
                  </td>
                  <td class="num r muted" data-mm="share">
                    {r.on && r.usd && gross ? share(r.usd / gross) : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="muted small">
          Coins per day = hashrate / (difficulty x 2^32) x 86,400 x block reward. This is the expected value at today's difficulty with a pool that pays every coin ticked above; luck, pool payout scheme, stale shares and price moves change real results. Pool fee
          applies to revenue. Miner specs are nominal manufacturer figures.
        </p>
      </Card>
      <div class="grid-2">
        <Card title="Does your pool pay all of these?">
          <p class="small">
            Most pools pay LTC and DOGE. Only some pay the smaller aux coins, and F2Pool needs a payout address for each one. Untick the coins your pool does not pay. See <a href="/merge-mining">which pools pay what</a>.
          </p>
        </Card>
        <Card title="Already mining?">
          <p class="small">
            Put your payout addresses into the <a href="/tracker">payout tracker</a> to see balances and what each chain paid you in the last 30 days.
          </p>
        </Card>
      </div>
      {raw(`<script type="application/json" id="mm-data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`)}
      {raw(CALC_SCRIPT)}
    </>
  );
}

// Progressive enhancement: recompute in the browser as inputs change and keep the URL shareable.
const CALC_JS = `(function(){
var f=document.getElementById('mm-calc'),D=JSON.parse(document.getElementById('mm-data').textContent);if(!f)return;
function money(n){if(!isFinite(n))return'unknown';var a=Math.abs(n),s=n<0?'-':'';if(a>=1000)return s+'$'+a.toLocaleString('en-US',{maximumFractionDigits:0});if(a>=0.01)return s+'$'+a.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});if(a===0)return'$0.00';return s+'$'+tiny(a,2)}
function tiny(n,g){var d=Math.min(14,Math.max(0,g-1-Math.floor(Math.log10(Math.abs(n)))));return n.toFixed(d).replace(/(\\.\\d*?)0+$/,'$1').replace(/\\.$/,'')}
function fmt(n){var a=Math.abs(n);if(a===0)return'0';if(a>=1000)return n.toLocaleString('en-US',{maximumFractionDigits:0});if(a>=1)return n.toLocaleString('en-US',{maximumFractionDigits:a>=100?2:4});return tiny(n,4)}
function v(n){var x=parseFloat(f.elements[n].value);return isFinite(x)&&x>=0?x:0}
function run(push){var h=v('h')*(f.elements.u.value==='mh'?1e6:1e9),w=v('w'),k=v('kwh'),fee=v('fee'),on={},g=0,res={};
f.querySelectorAll('input[name=c]').forEach(function(c){on[c.value]=c.checked&&!c.disabled});
D.coins.forEach(function(c){if(!c.d||!c.r){res[c.id]=null;return}var n=h/(c.d*4294967296)*86400*c.r,u=c.p==null?null:n*c.p;res[c.id]={n:n,u:u};if(on[c.id]&&u)g+=u});
D.coins.forEach(function(c){var tr=document.querySelector('[data-mm-row="'+c.id+'"]');if(!tr)return;var r=res[c.id];tr.classList.toggle('mm-off',!on[c.id]);if(!r)return;
tr.querySelector('[data-mm=coins]').textContent=fmt(r.n);tr.querySelector('[data-mm=usd]').textContent=r.u==null?'unknown':money(r.u);tr.querySelector('[data-mm=share]').textContent=on[c.id]&&r.u&&g?(r.u/g<0.001?'<0.1%':(r.u/g*100).toFixed(1)+'%'):''});
var fe=g*fee/100,p=w/1000*24*k,pr=g-fe-p;function set(k,x){var el=document.querySelector('[data-mm='+k+']');el.textContent=money(x);if(k.indexOf('profit')===0)el.className=x<0?'neg':'pos'}
set('gross',g);set('fee',fe);set('power',p);set('profit',pr);set('profit30',pr*30);
if(push){var q=new URLSearchParams(new FormData(f));history.replaceState(null,'','/calculator?'+q.toString())}}
f.addEventListener('input',function(e){if(e.target.name==='h'||e.target.name==='w'||e.target.name==='u')f.elements.rig.value='';run(true)});
f.elements.rig.addEventListener('change',function(){var r=D.rigs.filter(function(x){return x.id===f.elements.rig.value})[0];if(r){var mh=r.h<1e9;f.elements.u.value=mh?'mh':'gh';f.elements.h.value=mh?r.h/1e6:r.h/1e9;f.elements.w.value=r.w}run(true)});
})();`;
const CALC_SCRIPT = inlineScript(CALC_JS);

// ---------- /tracker ----------

interface TrackIn {
  list: { coin: TrackId; address: string }[];
  fields: Record<TrackId, string>;
  bad: string[];
  dropped: number;
}

function parseTrack(url: URL): TrackIn {
  const q = url.searchParams;
  const split = (s: string) => s.split(/[\s,;]+/).map(normAddr).filter(Boolean);
  const list: { coin: TrackId; address: string }[] = [];
  const bad: string[] = [];
  let dropped = 0;
  const add = (coin: TrackId, a: string) => {
    if (list.some((x) => x.coin === coin && x.address === a)) return;
    if (list.length >= MAX_ADDRESSES) {
      dropped++;
      return;
    }
    list.push({ coin, address: a });
  };
  for (const a of split(q.getAll('a').join(' '))) {
    const c = detectChain(a);
    if (c) add(c, a);
    else bad.push(a);
  }
  const fields = {} as Record<TrackId, string>;
  for (const id of TRACK_IDS) {
    const vals = split(q.getAll(id).join(' '));
    fields[id] = vals.join(' ');
    for (const a of vals) {
      if (validFor(id, a)) add(id, a);
      else bad.push(`${a} (not a ${AUX_BY_ID[id].name} address)`);
    }
  }
  // Addresses that came in through the "any chain" box are folded into the per-coin fields.
  for (const x of list) if (!fields[x.coin].split(' ').includes(x.address)) fields[x.coin] = (fields[x.coin] + ' ' + x.address).trim();
  return { list, fields, bad: bad.slice(0, 10), dropped };
}

export function TrackerPage(props: { input: TrackIn; reports: AddrReport[]; dash: AuxDash }) {
  const { input, reports, dash } = props;
  const price = (id: TrackId) => dash.coins.find((s) => s.id === id)?.price ?? null;
  const per = TRACK_IDS.map((id) => {
    const rs = reports.filter((r) => r.coin === id);
    const bal = rs.reduce((a, r) => a + (r.balance ?? 0), 0);
    const in30 = rs.reduce((a, r) => a + r.in30, 0);
    const p = price(id);
    return { id, n: rs.length, bal, in30, p, balUsd: p !== null ? bal * p : null, in30Usd: p !== null ? in30 * p : null };
  }).filter((x) => x.n);
  const totBal = per.reduce((a, x) => a + (x.balUsd ?? 0), 0);
  const tot30 = per.reduce((a, x) => a + (x.in30Usd ?? 0), 0);
  return (
    <>
      {STYLE}
      <section class="hero">
        <div class="kicker">Merge mining</div>
        <h1>Merge-mined payout tracker</h1>
        <p class="lead">
          Paste the payout addresses your pool sends LTC, DOGE, BELLS, PEP and DINGO to. See balances, every payment in the last 30 days and running totals in coins and dollars. Addresses live only in the link, so bookmark it. Nothing is stored.
        </p>
      </section>
      <Card>
        <form method="get" action="/tracker" class="mm-form">
          {TRACK_IDS.map((id) => (
            <label>
              {AUX_BY_ID[id].name} ({AUX_BY_ID[id].ticker})
              <input name={id} value={input.fields[id]} placeholder={PLACEHOLDER[id]} autocomplete="off" spellcheck={false} />
            </label>
          ))}
          <div>
            <button class="btn" type="submit">
              Track
            </button>
          </div>
        </form>
        <p class="muted small">
          Up to {MAX_ADDRESSES} addresses in total; separate several with spaces. Dingocoin addresses look like Dogecoin ones (D...), so put them in the Dingocoin box.
        </p>
        {input.bad.length ? <p class="err small">Skipped: {input.bad.join(', ')}</p> : null}
        {input.dropped ? <p class="err small">Only the first {MAX_ADDRESSES} addresses are tracked; {input.dropped} skipped.</p> : null}
      </Card>
      {reports.length ? (
        <>
          <div class="mm-total">
            <div>
              <span>Balance, all chains</span>
              <strong>{money(totBal)}</strong>
            </div>
            <div>
              <span>Received, last 30 days</span>
              <strong>{money(tot30)}</strong>
            </div>
            <div>
              <span>Per day, 30 day average</span>
              <strong>{money(tot30 / 30)}</strong>
            </div>
          </div>
          <Card title="Totals by coin">
            <div class="table-wrap">
              <table class="tbl">
                <thead>
                  <tr>
                    <th>Coin</th>
                    <th class="r">Balance</th>
                    <th class="r">USD</th>
                    <th class="r">In, 30 days</th>
                    <th class="r">USD</th>
                    <th class="r">Price</th>
                  </tr>
                </thead>
                <tbody>
                  {per.map((x) => (
                    <tr>
                      <td>
                        <strong>{AUX_BY_ID[x.id].name}</strong> <span class="muted small">{AUX_BY_ID[x.id].ticker}</span>
                      </td>
                      <td class="num r">{fmt(x.bal, 6)}</td>
                      <td class="num r">{money(x.balUsd)}</td>
                      <td class="num r">{fmt(x.in30, 6)}</td>
                      <td class="num r">{money(x.in30Usd)}</td>
                      <td class="num r muted">{priceFmt(x.p)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          {reports.map((r) => (
            <AddrCard r={r} price={price(r.coin)} />
          ))}
        </>
      ) : (
        <div class="grid-2">
          <Card title="Where to find your payout addresses">
            <p class="small">
              In your pool's settings, under merged mining or payout addresses. F2Pool needs an address per coin or the aux coins are forfeited. ViaBTC credits them to your pool account instead, so there is no chain address to track. See{' '}
              <a href="/merge-mining">which pools pay what</a>.
            </p>
          </Card>
          <Card title="Private by design">
            <p class="small">The page reads public chain data for the addresses in the link and forgets them. Nothing is saved on our side and the page is not indexed by search engines once it has addresses in it.</p>
          </Card>
        </div>
      )}
    </>
  );
}

const PLACEHOLDER: Record<TrackId, string> = { ltc: 'L..., M... or ltc1...', doge: 'D...', bells: 'B... or bel1...', pep: 'P...', dingo: 'D...' };

function AddrCard(props: { r: AddrReport; price: number | null }) {
  const { r, price } = props;
  const c = AUX_BY_ID[r.coin];
  const shown = r.payments.slice(0, 15);
  const noHistory = !!r.error && !r.complete && !r.payments.length;
  return (
    <Card
      title={
        <>
          <span class="chip">{c.ticker}</span>{' '}
          <a class="mono mm-addr" href={`/${r.coin}/address/${r.address}`}>
            {r.address}
          </a>
        </>
      }
    >
      <div class="mm-total">
        <div>
          <span>Balance</span>
          <strong>{r.balance !== null ? `${fmt(r.balance, 6)} ${c.ticker}` : 'unknown'}</strong>
          {r.balance !== null && price !== null ? <span class="small">{money(r.balance * price)}</span> : null}
        </div>
        <div>
          <span>In, last 30 days</span>
          <strong>{noHistory ? 'unknown' : `${fmt(r.in30, 6)} ${c.ticker}`}</strong>
          {price !== null && !noHistory ? <span class="small">{money(r.in30 * price)}</span> : null}
        </div>
        <div>
          <span>Payments, 30 days</span>
          <strong>{noHistory ? 'unknown' : r.payments.length + (r.complete ? '' : '+')}</strong>
        </div>
        <div>
          <span>Received, all time</span>
          <strong>{r.received !== null ? `${fmt(r.received, 6)} ${c.ticker}` : 'unknown'}</strong>
        </div>
      </div>
      {r.error ? <p class="err small">{r.error}</p> : null}
      {!r.complete && !r.error ? <p class="muted small">Busy address: only the most recent payments are counted.</p> : null}
      {shown.length ? (
        <div class="table-wrap">
          <table class="tbl compact">
            <thead>
              <tr>
                <th>When</th>
                <th>Transaction</th>
                <th class="r">Amount</th>
                <th class="r">USD now</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <tr>
                  <td class="small">{p.time ? when(p.time) : 'unconfirmed'}</td>
                  <td>
                    <a class="mono small" href={`/${r.coin}/tx/${p.txid}`}>
                      {p.txid.slice(0, 12)}…{p.txid.slice(-6)}
                    </a>
                  </td>
                  <td class="num r">
                    +{fmt(p.amount, 6)} {c.ticker}
                  </td>
                  <td class="num r muted">{price !== null ? money(p.amount * price) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {r.payments.length > shown.length ? <p class="muted small">{r.payments.length - shown.length} more in the last 30 days.</p> : null}
        </div>
      ) : !r.error ? (
        <p class="muted small">No incoming payments in the last 30 days.</p>
      ) : null}
    </Card>
  );
}

// ---------- hub home section ----------

export function MiningPromo() {
  return (
    <section class="features">
      <div>
        <h2>Merge-mining dashboard</h2>
        <p class="muted">Live price, difficulty and block reward for Litecoin and the ten chains merge-mined with it, plus which pools pay the aux coins.</p>
        <a href="/merge-mining">Merge mining</a>
      </div>
      <div>
        <h2>Merge mining calculator</h2>
        <p class="muted">What an L9, L7, DG1+ or any Scrypt miner earns per day across LTC, DOGE, BELLS, PEP and the rest, after pool fee and power.</p>
        <a href="/calculator">Calculator</a>
      </div>
      <div>
        <h2>Payout tracker</h2>
        <p class="muted">Balances and the last 30 days of payouts for your LTC, DOGE, BELLS, PEP and DINGO addresses on one page. Bookmarkable, nothing stored.</p>
        <a href="/tracker">Track payouts</a>
      </div>
    </section>
  );
}

// ---------- routes ----------

export const MINING_PATHS = ['/merge-mining', '/calculator', '/tracker'];

export async function miningRoute(p: string, url: URL, deps: MiningDeps): Promise<Response | null> {
  if (p === '/merge-mining') {
    const dash = await auxDash(deps.db, deps.ctx);
    return deps.render(p, 'Merge mining: Litecoin, Dogecoin and the Scrypt aux chains', <MergeMiningPage dash={dash} />, {
      description: 'Live merge-mining dashboard for Litecoin and its aux chains (DOGE, BELLS, PEP, DINGO and more): price, difficulty, reward, earnings per GH/s and pools.',
      crumbs: [['Home', '/'], ['Merge mining', '/merge-mining']],
      jsonld: [{ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: FAQ_MM.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }],
    });
  }
  if (p === '/calculator') {
    const dash = await auxDash(deps.db, deps.ctx);
    const input = parseCalc(url, dash);
    return deps.render(p, 'Merge Mining Calculator: LTC, DOGE, BELLS, PEP and more', <CalculatorPage dash={dash} input={input} />, {
      description: 'Scrypt merge mining calculator: daily earnings in LTC, DOGE and every aux coin for an Antminer L9, L7, DG1+ or any hashrate, after pool fee and power.',
      crumbs: [['Home', '/'], ['Merge mining', '/merge-mining'], ['Calculator', '/calculator']],
      // Only the bare page is canonical; every hashrate combination is not a separate page.
      noindex: url.search.length > 0,
    });
  }
  if (p === '/tracker') {
    const input = parseTrack(url);
    const [dash, reports] = await Promise.all([auxDash(deps.db, deps.ctx), Promise.all(input.list.map((x) => addrReport(x.coin, x.address, deps.ctx)))]);
    const res = deps.render(p, 'Merge-mined payout tracker', <TrackerPage input={input} reports={reports} dash={dash} />, {
      description: 'Track merge-mined payouts: balances, last 30 days of payments and totals in coins and USD for your LTC, DOGE, BELLS, PEP and DINGO payout addresses. Nothing stored.',
      crumbs: [['Home', '/'], ['Merge mining', '/merge-mining'], ['Payout tracker', '/tracker']],
      noindex: input.list.length > 0 || url.search.length > 0,
    });
    if (input.list.length) {
      res.headers.set('cache-control', 'private, no-store');
      res.headers.set('referrer-policy', 'no-referrer');
    }
    return res;
  }
  return null;
}
