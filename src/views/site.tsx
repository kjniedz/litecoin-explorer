// Site-wide pages at the root: About, Developers, API Pro pricing and invoices.
// Rendered outside any coin context, so nothing here reads the active coin.
import qrcode from 'qrcode-generator';
import { raw } from 'hono/html';
import { Card } from './ui';
import { COIN_LABEL, INVOICE_TTL, LIMITS, PLANS, type Invoice, type PayCoin } from '../lib/billing';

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
  ['Is the API free?', `Yes. The JSON API is free for anyone at ${LIMITS.free.perMin} requests a minute per IP. API Pro, paid in LTC or DOGE, raises that to ${LIMITS.pro.perMin} requests a minute and allows larger pages.`],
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
        <table class="tbl">
          <thead>
            <tr>
              <th></th>
              <th>Free</th>
              <th>API Pro</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Requests per minute</td>
              <td>{LIMITS.free.perMin} per IP</td>
              <td>{LIMITS.pro.perMin} per key</td>
            </tr>
            <tr>
              <td>Rich list rows per call</td>
              <td>{LIMITS.free.rows}</td>
              <td>{LIMITS.pro.rows.toLocaleString('en-US')}</td>
            </tr>
            <tr>
              <td>Labels per call</td>
              <td>{LIMITS.free.labels}</td>
              <td>{LIMITS.pro.labels.toLocaleString('en-US')}</td>
            </tr>
            <tr>
              <td>MCP requests per minute</td>
              <td>{LIMITS.free.mcpPerMin}</td>
              <td>{LIMITS.pro.mcpPerMin}</td>
            </tr>
          </tbody>
        </table>
        <p>
          <a class="btn" href="/pricing">Get API Pro</a>
        </p>
      </Card>
      <Card title="Using a key">
        <p>Send the key in a header. Every response says which plan it was served on in the <code>x-api-plan</code> header.</p>
        <pre class="code">{`curl -H "x-api-key: ssk_..." https://litecoinscan.com/api/v1/rich-list?limit=1000
curl -H "Authorization: Bearer ssk_..." https://dogecoinscan.com/api/v1/labels?limit=5000
curl -H "x-api-key: ssk_..." ${r}/api/key   # plan and expiry`}</pre>
        <p class="small muted">Over the limit you get HTTP 429 with a retry-after header. An expired key gets HTTP 402 with a renewal link.</p>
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

export function PricingPage(props: { pay: Partial<Record<PayCoin, string>>; error?: string }) {
  const avail = (Object.keys(COIN_LABEL) as PayCoin[]).filter((c) => props.pay[c]);
  return (
    <div class="narrow prose">
      <section class="hero">
        <h1>API Pro</h1>
        <p class="lead">
          The site and the API stay free. API Pro is for apps, bots and research that need more: {LIMITS.pro.perMin} requests a minute instead of {LIMITS.free.perMin}, {LIMITS.pro.rows.toLocaleString('en-US')} rich list rows per call and bigger label exports, on every chain. Paid in {avail.map((c) => COIN_LABEL[c].ticker).join(' or ')}, no account needed.
        </p>
      </section>
      <div class="plans">
        {PLANS.map((p, i) => (
          <div class={`plan ${i === 2 ? 'best' : ''}`}>
            {i === 2 ? <span class="chip">Best value</span> : null}
            <div class="plan-h">{p.label}</div>
            <div class="plan-p">
              ${p.usd}
              <span class="muted small"> {p.months > 1 ? `($${(p.usd / p.months).toFixed(2)} a month)` : ''}</span>
            </div>
          </div>
        ))}
      </div>
      <Card title="Buy or renew">
        {props.error ? <p class="err">{props.error}</p> : null}
        {avail.length ? (
          <form class="label-form" method="post" action="/pricing/checkout">
            <label>
              Plan
              <select name="months">
                {PLANS.map((p, i) => (
                  <option value={String(p.months)} selected={i === 0}>
                    {p.label}: ${p.usd}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Pay with
              <select name="coin">
                {avail.map((c) => (
                  <option value={c}>{COIN_LABEL[c].name} ({COIN_LABEL[c].ticker})</option>
                ))}
              </select>
            </label>
            <label>
              Existing key to renew (optional)
              <input name="key" placeholder="ssk_..." autocomplete="off" spellcheck={false} />
            </label>
            <button class="btn" type="submit">
              Create invoice
            </button>
            <p class="small muted">The price in {avail.map((c) => COIN_LABEL[c].ticker).join(' or ')} is set from the current market rate. Your key appears on the invoice page as soon as the payment has one confirmation. Bookmark that page: it is your receipt.</p>
          </form>
        ) : (
          <p>Payments are not open yet.</p>
        )}
      </Card>
      <Card title="Questions">
        <details class="faq">
          <summary>What do I get?</summary>
          <p>An API key that raises your limits on the JSON API and the MCP server for every chain on ScryptScan, for the months you paid for. Renewing adds time to the same key.</p>
        </details>
        <details class="faq">
          <summary>Why crypto only?</summary>
          <p>ScryptScan is built for the Litecoin and Dogecoin communities, so it is paid in their coins. No account, email or card is needed.</p>
        </details>
        <details class="faq">
          <summary>My wallet rounded the amount. Is that a problem?</summary>
          <p>No. Paste the transaction id on the invoice page and it is matched by hand, as long as it pays at least the plan price.</p>
        </details>
        <details class="faq">
          <summary>Refunds?</summary>
          <p>
            If something goes wrong with a payment, <a href="https://github.com/kjniedz/litecoin-explorer/issues">open an issue</a> with your invoice link and it will be sorted out.
          </p>
        </details>
      </Card>
    </div>
  );
}

export function InvoicePage(props: { inv: Invoice; error?: string; root: string }) {
  const { inv } = props;
  const c = COIN_LABEL[inv.coin];
  const amt = coins(inv.amount_sats);
  const uri = `${c.uri}:${inv.address}?amount=${amt}`;
  const left = inv.created_at + INVOICE_TTL - Math.floor(Date.now() / 1000);
  return (
    <div class="narrow prose" data-invoice={inv.status === 'pending' ? inv.id : undefined}>
      <section class="hero">
        <div class="kicker">Invoice</div>
        <h1>API Pro, {inv.months === 1 ? '1 month' : `${inv.months} months`}</h1>
        <p class="lead">
          ${inv.usd} paid in {c.name}. {inv.extend_key_id ? 'Renews your existing key.' : 'A new key is issued when the payment confirms.'}
        </p>
      </section>
      {inv.status === 'paid' ? (
        <Card title="Paid, thank you">
          {inv.key_plain ? (
            <>
              <p>Your API key:</p>
              <p class="keybox mono">
                {inv.key_plain} <button class="copy" type="button" data-copy={inv.key_plain} aria-label="Copy key">⧉</button>
              </p>
              <p class="small muted">Keep it secret, and keep this page bookmarked. Anyone with this link can see the key.</p>
            </>
          ) : (
            <p>Your existing key has been extended by {inv.months === 1 ? '1 month' : `${inv.months} months`}.</p>
          )}
          <p class="small">
            Payment: <a href={`/${inv.coin}/tx/${inv.txid}`}>{inv.txid?.slice(0, 16)}…</a>
          </p>
          <pre class="code">{`curl -H "x-api-key: ${inv.key_plain ?? 'ssk_...'}" ${props.root}/api/key`}</pre>
          <p>
            <a href="/developers">How to use the key</a>
          </p>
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
    </div>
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
