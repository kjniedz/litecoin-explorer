// Site-wide pages at the root: About, Developers, API Pro pricing and invoices.
// Rendered outside any coin context, so nothing here reads the active coin.
import qrcode from 'qrcode-generator';
import { raw } from 'hono/html';
import { Card } from './ui';
import { COIN_LABEL, INVOICE_TTL, LIMITS, PAID_TIERS, PERIODS, TIERS, tierOf, type Invoice, type PaidTier, type PayCoin } from '../lib/billing';
import { InterestForm } from './revenue';

function qr(text: string, cell = 5) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return raw(q.createSvgTag({ cellSize: cell, margin: 2, scalable: true }));
}

const coins = (n: number) => (n / 1e8).toFixed(8).replace(/0+$/, '').replace(/\.$/, '');

export const FAQ: [string, string][] = [
  ['What is a crypto rich list?', 'A ranking of the addresses holding the most coins. ScryptScan ranks the top 10,000 Litecoin and Dogecoin addresses by balance and shows who owns them when that is known, plus how each balance changed over the last day, week and month.'],
  ['How often is the data updated?', 'Blocks, transactions and the mempool are read live. The top 1,000 of each rich list refresh every hour, and ranks 1,001 to 10,000 refresh in slices through the day.'],
  ['Where do the address labels come from?', 'From exchange proof of reserves publications, public reserve lists, archived wallet clusters and community submissions. Every label shows its source. Community labels can be voted on and corrected, and anything voted down is hidden.'],
  ['Are the labels accurate?', 'Sourced labels are as good as their source. Community labels are not verified unless marked with a tick. Treat labels as leads, not proof of ownership.'],
  ['Is the API free?', `Yes. The JSON API is free for anyone at ${LIMITS.free.perMin} requests a minute and ${LIMITS.free.perDay!.toLocaleString('en-US')} a day per IP. Paid plans, paid in LTC or DOGE, start at ${LIMITS.pro.perMin} requests a minute with no daily cap and allow larger pages.`],
  ['Can I use the label data commercially?', 'Yes. The label registry is published under CC0, so you can use it anywhere without asking. A link back is appreciated.'],
  ['What is MWEB?', 'The MimbleWimble Extension Block, an optional privacy layer on Litecoin. Coins moved into MWEB (peg-ins) and out of it (peg-outs) are public, but balances and transfers inside it are not. ScryptScan tracks the total held in MWEB and every peg-in and peg-out.'],
  ['What is the MCP server?', 'A Model Context Protocol endpoint that lets AI assistants such as Claude look up rich lists, labels, addresses, transactions and blocks directly. It is free and read-only.'],
  ['How do I add or correct a label?', 'Open the address and use the label form, or suggest a correction on an existing label. Submissions are public and other visitors can vote on them.'],
  ['Which chains are supported?', 'Litecoin (litecoinscan.com), Dogecoin (dogecoinscan.com), Bellscoin (bellscoinscan.com), Pepecoin (pepecoinscan.com) and Dingocoin (dingocoinscan.com), plus LitVM (litvmscan.com) when its mainnet launches. The merge-mining dashboard also tracks Luckycoin, Junkcoin, Shibacoin, TrumPOW and CraftCoin.'],
];

export function AboutPage(props: { donate: { ltc?: string; doge?: string } }) {
  const d = props.donate;
  return (
    <div class="narrow prose">
      <section class="hero">
        <h1>About ScryptScan</h1>
        <p class="lead">ScryptScan is a free explorer for the Scrypt proof of work chains, with its own site for each chain: LitecoinScan, DogecoinScan, BellscoinScan, PepecoinScan, DingocoinScan and LitVMScan. It answers the questions a plain block explorer does not: who holds the most coins, who those addresses belong to, and where the money is moving.</p>
      </section>
      <Card title="What you can do here">
        <ul class="ticks">
          <li>
            <strong>Rich lists.</strong> The top 10,000 addresses on each chain with owner labels, balance changes, distribution charts and CSV export: <a href="/ltc/rich-list">Litecoin</a>, <a href="/doge/rich-list">Dogecoin</a>.
          </li>
          <li>
            <strong>An open label registry.</strong> Exchanges, custodians, funds, miners and known whales, sourced from proof of reserves and community submissions, free to reuse under CC0.
          </li>
          <li>
            <strong>A full explorer.</strong> Addresses, transactions, <a href="/ltc/blocks">live blocks</a>, mempool and fee estimates for both chains.
          </li>
          <li>
            <strong>Litecoin network data.</strong> <a href="/ltc/mweb">MWEB</a> supply and peg flows, <a href="/ltc/mining">mining pools</a> and <a href="/ltc/graphs">network charts</a>.
          </li>
          <li>
            <strong>Tools for builders.</strong> A free <a href="/developers">JSON API</a> and an <a href="/mcp">MCP server</a> so AI assistants can query the chains directly.
          </li>
        </ul>
      </Card>
      <Card title="Where the data comes from">
        <p>
          Chain data comes from public sources: litecoinspace.org for Litecoin, SoChain and Blockchair for Dogecoin and the deeper rich list ranks. Labels come from exchange proof of reserves publications, the DefiLlama reserves list, archived BitInfoCharts wallet clusters and the community. Every label on the site shows where it came from.
        </p>
        <p>The code is open source under the MIT license, so anyone can check how the numbers are made.</p>
        <p>
          <a class="btn ghost" href="https://github.com/kjniedz/litecoin-explorer">View the source on GitHub</a>
        </p>
      </Card>
      {d.ltc || d.doge ? (
        <Card title="Support ScryptScan">
          <div id="donate"></div>
          <p>ScryptScan is free and has no ads. Donations pay for hosting and for running our own full nodes, which will make the rich lists faster and more complete.</p>
          <div class="donate-cards">
            {d.ltc ? <DonateCard coin="ltc" addr={d.ltc} /> : null}
            {d.doge ? <DonateCard coin="doge" addr={d.doge} /> : null}
          </div>
          <p class="small muted">
            Building something on the data? <a href="/pricing">API Pro</a> also supports the site.
          </p>
        </Card>
      ) : null}
      <Card title="Frequently asked questions">
        <div id="faq"></div>
        {FAQ.map(([q, a]) => (
          <details class="faq">
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
      </Card>
      <Card title="Contact">
        <p>
          Found a wrong label, a bug or a missing feature? <a href="https://github.com/kjniedz/litecoin-explorer/issues">Open an issue on GitHub</a>. Label corrections can also be made directly on any address page.
        </p>
        <p class="small muted">ScryptScan is an independent project and is not affiliated with the Litecoin Foundation, the Dogecoin Foundation or any exchange.</p>
      </Card>
    </div>
  );
}

function DonateCard(props: { coin: PayCoin; addr: string }) {
  const c = COIN_LABEL[props.coin];
  return (
    <div class="donate-card">
      <div class="qr">{qr(`${c.uri}:${props.addr}`, 4)}</div>
      <div>
        <div class="foot-h">{c.name}</div>
        <p class="mono small break">
          {props.addr} <button class="copy" type="button" data-copy={props.addr} aria-label={`Copy ${c.ticker} address`}>⧉</button>
        </p>
      </div>
    </div>
  );
}

export function DevelopersPage(props: { root: string }) {
  const r = props.root;
  return (
    <div class="narrow prose">
      <section class="hero">
        <h1>Developers</h1>
        <p class="lead">Every number on ScryptScan is available as JSON: rich lists, owner labels, addresses, transactions, blocks, fees, mining and MWEB. CORS is open, so it works from the browser too.</p>
      </section>
      <Card title="Endpoints">
        <p>Each chain has the same API under its own path. The full endpoint list with live examples:</p>
        <div class="hub-links">
          <a href="/ltc/api">Litecoin API reference</a>
          <a href="/doge/api">Dogecoin API reference</a>
        </div>
        <pre class="code">{`curl https://litecoinscan.com/api/v1/rich-list?limit=10
curl https://dogecoinscan.com/api/v1/address/DEgDVFa2DoW1533dxeDVdTxQFhMzs1pMke`}</pre>
      </Card>
      <Card title="Limits">
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th></th>
                <th>Free</th>
                <th>Paid plans</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Requests per minute</td>
                <td>{LIMITS.free.perMin} per IP</td>
                <td>
                  {n(TIERS.hobby.perMin)} to {n(TIERS.data.perMin)} per key
                </td>
              </tr>
              <tr>
                <td>Requests per day</td>
                <td>{n(LIMITS.free.perDay!)} per IP</td>
                <td>No cap</td>
              </tr>
              <tr>
                <td>Rich list rows per call</td>
                <td>{LIMITS.free.rows}</td>
                <td>
                  {n(TIERS.hobby.rows)} to {n(TIERS.data.rows)}
                </td>
              </tr>
              <tr>
                <td>Labels per call</td>
                <td>{LIMITS.free.labels}</td>
                <td>
                  {n(TIERS.hobby.labels)} to the whole registry
                </td>
              </tr>
              <tr>
                <td>CSV exports</td>
                <td>No</td>
                <td>Data plan</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          <a class="btn" href="/pricing">
            Compare plans
          </a>
        </p>
      </Card>
      <Card title="Using a key">
        <p>Send the key in a header. Every response says which plan it was served on in the <code>x-api-plan</code> header.</p>
        <pre class="code">{`curl -H "x-api-key: ssk_..." https://litecoinscan.com/api/v1/rich-list?limit=1000
curl -H "Authorization: Bearer ssk_..." https://dogecoinscan.com/api/v1/labels?limit=5000
curl -H "x-api-key: ssk_..." ${r}/api/key   # plan and expiry`}</pre>
        <p class="small muted">Over the limit you get HTTP 429 with a retry-after header (free calls also carry x-ratelimit-daily-remaining). An expired key gets HTTP 402 with a renewal link.</p>
        <p class="small muted">Data plan keys can also download CSV files: <code>/api/v1/rich-list.csv</code>, <code>/api/v1/labels.csv</code> and <code>/api/v1/whales.csv?days=30</code> on litecoinscan.com and dogecoinscan.com.</p>
      </Card>
      <Card title="MCP server for AI agents">
        <p>
          Connect Claude or any MCP client to <code>{r}/mcp</code> and ask questions in plain language. Free and read-only; Pro keys work here too as a Bearer token. <a href="/mcp">Setup and tool list</a>.
        </p>
      </Card>
      <Card title="Label data">
        <p>The label registry is CC0: copy it, ship it, sell products on it. Sync it incrementally with <code>/api/v1/labels?since=</code>, and send corrections back with <code>POST /api/v1/labels</code>.</p>
      </Card>
    </div>
  );
}

const n = (v: number) => v.toLocaleString('en-US');
const months = (m: number) => (m === 1 ? '1 month' : `${m} months`);
const DAY = 86400;

/** Comparison of every tier, Enterprise and the coming alerts plan. Scrolls sideways on phones. */
function TierTable() {
  const cols: (PaidTier | 'free')[] = ['free', ...PAID_TIERS];
  const yes = <span class="rv-yes" aria-label="Yes">Yes</span>;
  const no = <span class="muted" aria-label="No">No</span>;
  const rows: [string, (t: (typeof TIERS)['free']) => any, string][] = [
    ['Price', (t) => (t.usd ? <><strong>${n(t.usd[1])}</strong><span class="muted small"> / month</span></> : <strong>$0</strong>), 'Contact us'],
    ['3 months', (t) => (t.usd ? `$${n(t.usd[3])}` : '-'), 'Custom'],
    ['12 months', (t) => (t.usd ? `$${n(t.usd[12])}` : '-'), 'Custom'],
    ['Requests per minute', (t) => n(t.perMin) + (t.usd ? '' : ' per IP'), 'Custom'],
    ['Requests per day', (t) => (t.perDay ? n(t.perDay) + ' per IP' : 'No cap'), 'No cap'],
    ['Rich list and whale rows per call', (t) => n(t.rows), '10,000'],
    ['Labels per call', (t) => (t.labels >= 100_000 ? 'Whole registry' : n(t.labels)), 'Whole registry'],
    ['MCP requests per minute', (t) => n(t.mcpPerMin), 'Custom'],
    ['CSV bulk exports', (t) => (t.bulk ? yes : no), 'Yes'],
    ['Commercial use', (t) => (t.commercial ? yes : no), 'Yes'],
    ['Support', (t) => (t.usd ? (t.commercial ? 'Priority, by email' : 'GitHub issues') : 'Community'), 'Dedicated, with an SLA'],
  ];
  return (
    <div class="table-wrap rv-tiers">
      <table class="tbl">
        <caption class="sr-only">API plans compared</caption>
        <thead>
          <tr>
            <th scope="col"></th>
            {cols.map((c) => (
              <th scope="col" class={c === 'business' ? 'rv-best' : ''}>
                {TIERS[c].name}
              </th>
            ))}
            <th scope="col">Enterprise</th>
          </tr>
        </thead>
        <tbody>
          <tr class="rv-pitch">
            <th scope="row">
              <span class="sr-only">Best for</span>
            </th>
            {cols.map((c) => (
              <td class="small muted">{TIERS[c].pitch}</td>
            ))}
            <td class="small muted">Custom limits, invoicing, an SLA and data feeds.</td>
          </tr>
          {rows.map(([label, f, ent]) => (
            <tr>
              <th scope="row">{label}</th>
              {cols.map((c) => (
                <td class={c === 'business' ? 'rv-best' : ''}>{f(TIERS[c])}</td>
              ))}
              <td>{ent}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PricingPage(props: { pay: Partial<Record<PayCoin, string>>; error?: string; plan?: string; note?: any }) {
  const avail = (Object.keys(COIN_LABEL) as PayCoin[]).filter((c) => props.pay[c]);
  const tickers = avail.map((c) => COIN_LABEL[c].ticker).join(' or ');
  const pick = PAID_TIERS.includes(props.plan as PaidTier) ? (props.plan as PaidTier) : 'hobby';
  return (
    <div class="prose">
      <section class="hero narrow">
        <div class="kicker">API plans</div>
        <h1>API pricing</h1>
        <p class="lead">
          The sites and the free API stay free. Paid plans are for apps, bots, research and businesses that need more: higher rate limits, no daily cap, bigger pages and CSV exports, on every chain in the family. Paid in {tickers || 'crypto'}, no account needed.
        </p>
      </section>
      <TierTable />
      <p class="small muted rv-under">
        Every plan covers Litecoin, Dogecoin, Bellscoin, Pepecoin and Dingocoin on one key. CSV exports cover the Litecoin and Dogecoin rich lists, labels and whale alerts. See the <a href="/terms">terms of use</a>.
      </p>
      <div class="narrow">
        <Card title="Buy or renew">
          <div id="buy"></div>
          {props.error ? <p class="err">{props.error}</p> : null}
          {avail.length ? (
            <form class="label-form" method="post" action="/pricing/checkout">
              <label>
                Plan
                <select name="plan">
                  {PAID_TIERS.map((t) => (
                    <option value={t} selected={t === pick}>
                      {TIERS[t].name}: ${n(TIERS[t].usd![1])} a month, {n(TIERS[t].perMin)} requests a minute
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Length
                <select name="months">
                  {PERIODS.map((p, i) => (
                    <option value={String(p.months)} selected={i === 0}>
                      {p.label}
                      {p.months === 3 ? ' (save 10%)' : p.months === 12 ? ' (save about 28%)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Pay with
                <select name="coin">
                  {avail.map((c) => (
                    <option value={c}>
                      {COIN_LABEL[c].name} ({COIN_LABEL[c].ticker})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Existing key to renew (optional)
                <input name="key" placeholder="ssk_..." autocomplete="off" spellcheck={false} />
              </label>
              <label>
                Email for a renewal reminder (optional)
                <input name="email" type="email" placeholder="you@example.com" autocomplete="email" />
              </label>
              <button class="btn" type="submit">
                Create invoice
              </button>
              <p class="small muted">
                The price in {tickers} is set from the current market rate. Your key appears on the invoice page as soon as the payment has one confirmation. Bookmark that page: it is your receipt. Renewing with a different plan converts the time left on your key at the two plans' monthly prices.
              </p>
            </form>
          ) : (
            <p>Payments are not open yet.</p>
          )}
        </Card>
        <Card title="Enterprise">
          <p>Higher limits than Data, a dedicated endpoint, an uptime SLA, invoicing in USD and custom data feeds such as webhooks for whale alerts or label changes. <a href="https://github.com/kjniedz/litecoin-explorer/issues/new?title=Enterprise%20API">Tell us what you need</a>.</p>
        </Card>
        <Card title={<>Alerts <span class="chip">Coming soon</span></>}>
          <div id="alerts"></div>
          <p>Paid alerts by email, Telegram or webhook: a balance change on any address you watch, whale moves above your own threshold, and exchange inflow spikes, on every chain. Leave your email to hear when it opens.</p>
          {props.note}
          <InterestForm topic="alerts" button="Notify me" back="/pricing#alerts" note="One email when alerts launch. Not shared." />
        </Card>
        <Card title="Questions">
          <details class="faq">
            <summary>What do I get?</summary>
            <p>An API key that raises your limits on the JSON API and the MCP server for every chain on ScryptScan, for the months you paid for. Renewing adds time to the same key. Keys bought before plans existed are Hobby keys and keep working as before.</p>
          </details>
          <details class="faq">
            <summary>Which plan do I need?</summary>
            <p>Hobby suits a bot or a personal dashboard. Builder fits apps that poll several chains. Business is for commercial products: wallets, exchanges, trading tools and funds. Data adds the full 10,000 address rich list in one call and CSV exports of the rich lists, the label registry and whale alerts.</p>
          </details>
          <details class="faq">
            <summary>What counts as commercial use?</summary>
            <p>Using the API in a product or service you charge for, or inside a company's own operations. Personal projects, research, journalism, open source and free community tools are fine on Hobby and Builder. The label data itself stays CC0 whatever plan you are on.</p>
          </details>
          <details class="faq">
            <summary>Is there a daily cap?</summary>
            <p>The free API allows {n(TIERS.free.perDay!)} calls a day per IP, reset at 00:00 UTC, on top of {TIERS.free.perMin} a minute. Paid plans have no daily cap, only the per minute limit.</p>
          </details>
          <details class="faq">
            <summary>Why crypto only?</summary>
            <p>ScryptScan is built for the Litecoin and Dogecoin communities, so it is paid in their coins. No account, email or card is needed. Enterprise can be invoiced in USD.</p>
          </details>
          <details class="faq">
            <summary>My wallet rounded the amount. Is that a problem?</summary>
            <p>No. Paste the transaction id on the invoice page and it is matched by hand, as long as it pays at least the plan price.</p>
          </details>
          <details class="faq">
            <summary>Refunds?</summary>
            <p>
              If something goes wrong with a payment, <a href="https://github.com/kjniedz/litecoin-explorer/issues">open an issue</a> with your invoice link and it will be sorted out. See the <a href="/terms">terms</a>.
            </p>
          </details>
        </Card>
      </div>
    </div>
  );
}

/** Plain text receipt, served as a download from /pay/{id}/receipt.txt. Never contains the full key. */
export function receiptText(inv: Invoice, o: { root: string; keyExpires: number | null; brand: string }): string {
  const c = COIN_LABEL[inv.coin];
  const t = TIERS[tierOf(inv.plan)];
  const iso = (s: number | null) => (s ? new Date(s * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '-');
  const lines = [
    `${o.brand} receipt`,
    '',
    `Receipt number   ${inv.id.slice(0, 12).toUpperCase()}`,
    `Invoice          ${o.root}/pay/${inv.id}`,
    `Status           ${inv.status === 'paid' ? 'Paid' : inv.status === 'expired' ? 'Expired, unpaid' : 'Awaiting payment'}`,
    `Issued           ${iso(inv.created_at)}`,
    `Paid             ${iso(inv.paid_at)}`,
    '',
    `Item             API ${t.name} plan, ${months(inv.months)}${inv.extend_key_id ? ' (renewal)' : ''}`,
    `Price            $${n(inv.usd)} USD`,
    `Paid with        ${(inv.amount_sats / 1e8).toFixed(8)} ${c.ticker} (${c.name}) at $${inv.rate.toFixed(inv.rate < 1 ? 4 : 2)} per ${c.ticker}`,
    `To address       ${inv.address}`,
    `Transaction      ${inv.txid ?? '-'}`,
    '',
    `Key              ${inv.key_plain ? inv.key_plain.slice(0, 8) + '...' + inv.key_plain.slice(-4) : inv.key_id ? 'existing key' : '-'}`,
    `Key valid until  ${iso(o.keyExpires)}`,
    '',
    `Limits           ${n(t.perMin)} requests a minute, ${n(t.rows)} rows per call${t.commercial ? ', commercial use' : ''}${t.bulk ? ', CSV exports' : ''}`,
    `Terms            ${o.root}/terms`,
    '',
    'Payments in cryptocurrency are final once confirmed. Keep this receipt with your records.',
    '',
  ];
  return lines.join('\r\n');
}

export function InvoicePage(props: { inv: Invoice; error?: string; root: string; keyExpires?: number | null; saved?: boolean }) {
  const { inv } = props;
  const c = COIN_LABEL[inv.coin];
  const tier = TIERS[tierOf(inv.plan)];
  const amt = coins(inv.amount_sats);
  const uri = `${c.uri}:${inv.address}?amount=${amt}`;
  const t = Math.floor(Date.now() / 1000);
  const left = inv.created_at + INVOICE_TTL - t;
  const exp = props.keyExpires ?? null;
  const daysLeft = exp ? Math.ceil((exp - t) / DAY) : null;
  const renewSoon = inv.status === 'paid' && daysLeft !== null && daysLeft <= 14;
  return (
    <div class="narrow prose" data-invoice={inv.status === 'pending' ? inv.id : undefined}>
      <section class="hero">
        <div class="kicker">Invoice</div>
        <h1>
          API {tier.name}, {months(inv.months)}
        </h1>
        <p class="lead">
          ${n(inv.usd)} paid in {c.name}. {inv.extend_key_id ? 'Renews your existing key.' : inv.status === 'paid' ? 'Your new key is below.' : 'A new key is issued when the payment confirms.'}
        </p>
      </section>
      {renewSoon ? (
        <div class={`notice rv-renew ${daysLeft! <= 0 ? 'bad' : ''}`} role="status">
          <p>
            <strong>{daysLeft! <= 0 ? 'Your key has expired.' : `Your key expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`}</strong>
            {daysLeft! <= 0 ? ' Requests with it get HTTP 402 until it is renewed.' : ` (${new Date(exp! * 1000).toISOString().slice(0, 10)}). Renew now and the new time is added to the end.`}
          </p>
          <RenewForm inv={inv} />
        </div>
      ) : null}
      {inv.status === 'paid' ? (
        <Card title="Paid, thank you">
          {inv.key_plain ? (
            <div class="rv-key">
              <p class="rv-key-h">
                <strong>Save this key now.</strong> It is shown on this page until you hide it, and we cannot recover it for you afterwards: only a hash is kept.
              </p>
              <p class="keybox mono">
                {inv.key_plain} <button class="copy" type="button" data-copy={inv.key_plain} aria-label="Copy key">⧉</button>
              </p>
              <div class="rv-share-btns">
                <a class="btn small" download="scryptscan-api-key.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(`ScryptScan API key (${tier.name})\r\n${inv.key_plain}\r\nInvoice: ${props.root}/pay/${inv.id}\r\n`)}`}>
                  Download key file
                </a>
                <form method="post" action={`/pay/${inv.id}/hide`} class="rv-hide">
                  <button class="btn small ghost" type="submit">
                    I saved it, hide the key
                  </button>
                </form>
              </div>
              <p class="small muted">Anyone with this page's link can see the key until you hide it. Keep the link private.</p>
            </div>
          ) : inv.key_hidden_at ? (
            <p>Your key was hidden from this page on {new Date(inv.key_hidden_at * 1000).toISOString().slice(0, 10)}. Use the copy you saved.</p>
          ) : (
            <p>Your existing key has been extended by {months(inv.months)}{inv.extend_key_id ? ` on the ${tier.name} plan` : ''}.</p>
          )}
          {exp ? (
            <p class="small">
              Plan: <strong>{tier.name}</strong>, {n(tier.perMin)} requests a minute. Valid until <strong>{new Date(exp * 1000).toISOString().slice(0, 10)}</strong>.
            </p>
          ) : null}
          <p class="small">
            Payment: <a href={`/${inv.coin}/tx/${inv.txid}`}>{inv.txid?.slice(0, 16)}…</a>
          </p>
          <pre class="code">{`curl -H "x-api-key: ${inv.key_plain ?? 'ssk_...'}" ${props.root}/api/key`}</pre>
          <div class="rv-share-btns">
            <a class="btn small ghost" href={`/pay/${inv.id}/receipt.txt`} download>
              Download receipt
            </a>
            <a class="btn small ghost" href="/developers">
              How to use the key
            </a>
          </div>
        </Card>
      ) : inv.status === 'expired' ? (
        <Card title="Expired">
          <p>
            No payment arrived within 24 hours. <a href="/pricing">Create a new invoice</a>. If you did pay, paste the transaction id below.
          </p>
          <ClaimForm id={inv.id} error={props.error} />
        </Card>
      ) : (
        <Card title={inv.seen_txid ? 'Payment seen, waiting for a confirmation' : `Send exactly ${amt} ${c.ticker}`}>
          <div class="pay">
            <div class="qr big">{qr(uri, 6)}</div>
            <div class="pay-d">
              <div class="foot-h">Amount</div>
              <p class="mono big">
                {amt} {c.ticker} <button class="copy" type="button" data-copy={amt} aria-label="Copy amount">⧉</button>
              </p>
              <div class="foot-h">To</div>
              <p class="mono small break">
                {inv.address} <button class="copy" type="button" data-copy={inv.address} aria-label="Copy address">⧉</button>
              </p>
              <p>
                <a class="btn" href={uri}>
                  Open in wallet
                </a>
              </p>
              <p class="small muted">
                {inv.seen_txid ? (
                  <>
                    Seen <a href={`/${inv.coin}/tx/${inv.seen_txid}`}>{inv.seen_txid.slice(0, 16)}…</a>. Your key appears here after one confirmation, usually {inv.coin === 'ltc' ? 'within a few minutes' : 'within a minute or two'}.
                  </>
                ) : (
                  <>
                    The exact amount identifies your payment. This page checks for it on its own{left > 0 ? `, for the next ${Math.ceil(left / 3600)} hours` : ''}. Rate: ${inv.rate.toFixed(inv.rate < 1 ? 4 : 2)} per {c.ticker}.
                  </>
                )}
              </p>
              <p class="live" data-invoice-status>
                <i></i> Watching the chain
              </p>
            </div>
          </div>
          <details class="faq">
            <summary>Sent a different amount?</summary>
            <ClaimForm id={inv.id} error={props.error} />
          </details>
        </Card>
      )}
      {inv.status !== 'expired' ? <ReminderCard inv={inv} saved={props.saved} /> : null}
    </div>
  );
}

function RenewForm(props: { inv: Invoice }) {
  const cur = tierOf(props.inv.plan);
  return (
    <form class="rv-renew-f" method="post" action="/pricing/checkout">
      <input type="hidden" name="from" value={props.inv.id} />
      <input type="hidden" name="coin" value={props.inv.coin} />
      {props.inv.email ? <input type="hidden" name="email" value={props.inv.email} /> : null}
      <label class="sr-only" for="renew-plan">
        Plan
      </label>
      <select id="renew-plan" name="plan">
        {PAID_TIERS.map((t) => (
          <option value={t} selected={t === cur}>
            {TIERS[t].name}
          </option>
        ))}
      </select>
      <label class="sr-only" for="renew-months">
        Length
      </label>
      <select id="renew-months" name="months">
        {PERIODS.map((p) => (
          <option value={String(p.months)} selected={p.months === props.inv.months}>
            {p.label}
          </option>
        ))}
      </select>
      <button class="btn small" type="submit">
        Renew
      </button>
    </form>
  );
}

/** Optional email for a renewal reminder. No email transport is configured yet, so it is stored and said so. */
function ReminderCard(props: { inv: Invoice; saved?: boolean }) {
  const { inv } = props;
  return (
    <Card title="Renewal reminder">
      {props.saved ? (
        <p class="notice ok" role="status">
          Saved.
        </p>
      ) : null}
      <form class="label-form" method="post" action={`/pay/${inv.id}/email`}>
        <label>
          Email (optional)
          <input name="email" type="email" value={inv.email ?? ''} placeholder="you@example.com" autocomplete="email" />
        </label>
        <button class="btn small ghost" type="submit">
          {inv.email ? 'Update' : 'Save'}
        </button>
      </form>
      <p class="small muted">
        Stored with this invoice only, to remind you before the key expires. Reminder emails are not switched on yet, so this page also shows a renewal banner from 14 days before expiry. Leave the field empty and save to remove your address.
      </p>
    </Card>
  );
}

function ClaimForm(props: { id: string; error?: string }) {
  return (
    <form class="label-form" method="post" action={`/pay/${props.id}/claim`}>
      {props.error ? <p class="err">{props.error}</p> : null}
      <label>
        Transaction id
        <input name="txid" placeholder="64 hex characters" autocomplete="off" spellcheck={false} required />
      </label>
      <button class="btn" type="submit">
        Check transaction
      </button>
    </form>
  );
}
