// Revenue surfaces (docs/audit/2026-12-27-swarm.md, phase 4): the Sponsored slot, affiliate "Buy or swap"
// links and the share box on chain sites, and the hub pages /advertise, /widgets and /terms.
// Rendered on several sites, so nothing here reads the active coin: callers pass the site.
import type { Child } from 'hono/jsx';
import { Card, Icon } from './ui';
import { SITES, origin, type SiteId } from '../lib/sites';
import type { Affiliate, Sponsor } from '../lib/promo';
import { TIERS } from '../lib/billing';

// ---------- chain site slots ----------

/** One clearly labelled sponsor, or a house ad for /advertise when the slot is free. */
export function SponsorSlot(props: { site: SiteId; sponsor: Sponsor | null; cls?: string }) {
  const s = SITES[props.site];
  const sp = props.sponsor;
  return (
    <aside class={`rv-slot ${props.cls ?? ''}`} aria-label="Sponsored">
      <span class="rv-tag">{sp ? 'Sponsored' : 'Ad space'}</span>
      {sp ? (
        <a class="rv-body" href={sp.url} rel="sponsored noopener" target="_blank">
          <strong>{sp.name}</strong>
          <span class="rv-text">{sp.text}</span>
          <span class="rv-cta">{sp.cta ?? 'Learn more'} →</span>
        </a>
      ) : (
        <a class="rv-body" href="/advertise" data-hub>
          <strong>Advertise on {s.name}</strong>
          <span class="rv-text">One sponsor per site, shown to people looking up {s.chain} addresses and blocks. No tracking scripts.</span>
          <span class="rv-cta">Rates and placements →</span>
        </a>
      )}
    </aside>
  );
}

/** "Buy or swap" affiliate links. Renders nothing until links are configured for the site. */
export function BuySwap(props: { site: SiteId; links: Affiliate[]; cls?: string }) {
  if (!props.links.length) return null;
  const s = SITES[props.site];
  const kind = { swap: 'Swap', exchange: 'Exchange', wallet: 'Wallet' };
  return (
    <section class={`card rv-buy ${props.cls ?? ''}`} aria-label={`Buy or swap ${s.ticker}`}>
      <div class="card-h">
        <h2>Buy or swap {s.ticker}</h2>
      </div>
      <ul class="rv-links">
        {props.links.map((l) => (
          <li>
            <a href={l.url} rel="sponsored noopener" target="_blank">
              {l.name}
            </a>
            <span class="muted small">{kind[l.kind]}</span>
          </li>
        ))}
      </ul>
      <p class="small muted">Affiliate links: {s.name} may earn a commission if you sign up. Not a recommendation; check fees and do your own research.</p>
    </section>
  );
}

/** Home page row: the sponsor slot, with the affiliate links beside it when there are any. */
export function PromoRow(props: { site: SiteId; sponsor: Sponsor | null; links: Affiliate[] }) {
  return (
    <div class={`rv-row ${props.links.length ? 'two' : ''}`}>
      <SponsorSlot site={props.site} sponsor={props.sponsor} />
      <BuySwap site={props.site} links={props.links} />
    </div>
  );
}

/** Share box for an address with a rank: the card image, a post to X and a copy link. */
export function ShareRank(props: { site: SiteId; address: string; rank: number; topPct?: number | null }) {
  const s = SITES[props.site];
  const url = `${origin(props.site)}/address/${props.address}`;
  const text = `Rank #${props.rank.toLocaleString('en-US')} on the ${s.chain} rich list${props.topPct ? ` (top ${fmtPct(props.topPct)} of ${s.ticker} addresses)` : ''}`;
  const card = `/card/${props.address}.png`;
  return (
    <section class="card rv-share" aria-label="Share this address">
      <div class="card-h">
        <h2>Share this rank</h2>
      </div>
      <a href={card} target="_blank" rel="noopener" class="rv-card">
        <img src={card} width="1200" height="630" alt={`Share card: ${text}`} loading="lazy" decoding="async" />
      </a>
      <div class="rv-share-btns">
        <a class="btn small" href={`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`} target="_blank" rel="noopener">
          Post on X
        </a>
        <button class="btn small ghost" type="button" data-copy={url}>
          Copy link
        </button>
        <a class="btn small ghost" href={card} download={`${s.name.toLowerCase()}-rank-${props.rank}.png`}>
          Download card
        </a>
      </div>
    </section>
  );
}

export function fmtPct(p: number): string {
  if (p >= 10) return `${Math.round(p)}%`;
  if (p >= 1) return `${p.toFixed(1).replace(/\.0$/, '')}%`;
  const digits = Math.max(2, 1 - Math.floor(Math.log10(p)));
  return `${p.toFixed(Math.min(digits, 6)).replace(/0+$/, '')}%`;
}

// ---------- interest capture ----------

/** Email interest form (signups table). POSTs to the hub's /interest; `website` is a bot trap. */
export function InterestForm(props: { topic: 'alerts' | 'advertise'; button: string; back: string; note?: Child }) {
  return (
    <form class="rv-interest" method="post" action="/interest">
      <input type="hidden" name="topic" value={props.topic} />
      <input type="hidden" name="back" value={props.back} />
      <label class="sr-only" for={`interest-${props.topic}`}>
        Email
      </label>
      <input id={`interest-${props.topic}`} type="email" name="email" required placeholder="you@example.com" autocomplete="email" />
      <input type="text" name="website" tabindex={-1} autocomplete="off" class="trap" aria-hidden="true" />
      <button class="btn" type="submit">
        {props.button}
      </button>
      {props.note ? <p class="small muted">{props.note}</p> : null}
    </form>
  );
}

export function interestNote(url: URL): Child {
  const v = url.searchParams.get('interest');
  if (v === 'ok') return <p class="notice ok" role="status">Thanks, you are on the list.</p>;
  if (v === 'bad') return <p class="notice bad" role="alert">That email address does not look right. Please try again.</p>;
  if (v === 'retry') return <p class="notice bad" role="alert">We could not save that just now. Please try again in a minute.</p>;
  return null;
}

// ---------- /advertise ----------

const CHAIN_IDS: SiteId[] = ['ltc', 'doge', 'bells', 'pep', 'dingo'];

const AUDIENCE: Record<string, string> = {
  ltc: 'Litecoin holders checking balances and rich list ranks, traders watching whale alerts and exchange flows, MWEB users and miners.',
  doge: 'Dogecoin holders and traders looking up addresses, whale moves and the rich list.',
  bells: 'Bellscoin holders, inscription collectors and merge miners.',
  pep: 'Pepecoin holders, traders and merge miners.',
  dingo: 'Dingocoin holders and merge miners.',
};

export function AdvertisePage(props: { email?: string; note?: Child }) {
  return (
    <div class="narrow prose">
      <section class="hero">
        <div class="kicker">Advertise</div>
        <h1>Sponsor a ScryptScan explorer</h1>
        <p class="lead">
          Reach the people who look up Litecoin, Dogecoin, Bellscoin, Pepecoin and Dingocoin addresses every day. One sponsor per site at a time, clearly labelled, with no tracking scripts, pop-ups or autoplay.
        </p>
      </section>
      <Card title="Who visits">
        <ul class="ticks">
          {CHAIN_IDS.map((id) => (
            <li>
              <strong>{SITES[id].name}.</strong> {AUDIENCE[id]}
            </li>
          ))}
          <li>
            <strong>Developers.</strong> Builders using the free API, the MCP server and the <a href="/widgets">embeddable widgets</a> read the {`ScryptScan`} hub pages.
          </li>
        </ul>
        <p class="small muted">Traffic figures for each site are shared on request with a quote.</p>
      </Card>
      <Card title="Placements">
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Placement</th>
                <th>Where it shows</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Home page slot</td>
                <td>Below the headline stats on the site's home page, on desktop and mobile.</td>
              </tr>
              <tr>
                <td>Address page slot</td>
                <td>Beside the transaction list on every address page (below the balance on phones). Address pages are the most visited pages on an explorer.</td>
              </tr>
              <tr>
                <td>Family bundle</td>
                <td>Both slots on every chain site in the family.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="small muted">A sponsor is a name, one line of text (up to 140 characters) and a link, rendered in the site's own type. Links carry rel="sponsored".</p>
      </Card>
      <Card title="Rate card">
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Site</th>
                <th class="r">Per month</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>LitecoinScan or DogecoinScan</td>
                <td class="n">$300 to $900</td>
              </tr>
              <tr>
                <td>BellscoinScan, PepecoinScan or DingocoinScan</td>
                <td class="n">$100 to $300</td>
              </tr>
              <tr>
                <td>Family bundle (every chain site)</td>
                <td class="n">$800 to $2,000</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="small muted">Ranges, not list prices: the quote depends on the site, the season and current traffic. Paid in LTC, DOGE or by arrangement. Discounts for three months or more.</p>
      </Card>
      <Card title="What we accept">
        <p>Wallets, exchanges, mining pools, hardware, infrastructure, analytics and developer tools. We decline token presales, promised returns, anything that imitates a coin project, wallet or exchange, and anything we would not be happy to show next to our own name. The explorers stay independent: sponsors never change data, labels or rankings.</p>
      </Card>
      <Card title="Get in touch">
        {props.email ? (
          <>
            <p>Tell us which site, which placement and the dates you have in mind.</p>
            <p>
              <a class="btn" href={`mailto:${props.email}?subject=${encodeURIComponent('Sponsoring ScryptScan')}`}>
                Email {props.email}
              </a>
            </p>
          </>
        ) : (
          <>
            <p>Leave an email and we will send a quote with current traffic for the sites you are interested in.</p>
            {props.note}
            <InterestForm topic="advertise" button="Request a quote" back="/advertise" note="Used only to reply to you. Not shared." />
          </>
        )}
      </Card>
    </div>
  );
}

// ---------- /widgets ----------

export const WIDGET_CHAINS: SiteId[] = ['ltc', 'doge', 'bells', 'pep', 'dingo'];

export const WIDGETS: { id: 'price' | 'whales' | 'richlist'; name: string; w: number; h: number; about: (s: (typeof SITES)[SiteId]) => string }[] = [
  { id: 'price', name: 'Price ticker', w: 320, h: 150, about: (s) => `${s.ticker} price in US dollars with the 24 hour change and block height, refreshed every minute.` },
  { id: 'whales', name: 'Whale alerts', w: 360, h: 380, about: (s) => (s.id === 'ltc' || s.id === 'doge' ? `The latest large ${s.ticker} moves, with exchange labels where known.` : `The largest ${s.ticker} transactions of the last 24 hours.`) },
  { id: 'richlist', name: 'Rich list', w: 360, h: 380, about: (s) => `The top ${s.ticker} addresses by balance, with owner labels where known.` },
];

export function widgetSnippet(site: SiteId, w: (typeof WIDGETS)[number], theme = '') {
  const s = SITES[site];
  const q = theme ? `?theme=${theme}` : '';
  return `<iframe src="${origin(site)}/embed/${w.id}${q}" width="${w.w}" height="${w.h}" style="border:0;max-width:100%" loading="lazy" title="${s.chain} ${w.name.toLowerCase()} by ${s.name}"></iframe>`;
}

export function WidgetsPage(props: { chain: SiteId }) {
  const s = SITES[props.chain];
  return (
    <div class="prose">
      <section class="hero narrow">
        <div class="kicker">Widgets</div>
        <h1>Embeddable crypto widgets</h1>
        <p class="lead">Free live price, whale alert and rich list widgets for Litecoin, Dogecoin, Bellscoin, Pepecoin and Dingocoin. Paste one iframe into any site, blog or dashboard. No script, no cookies, light and dark themes.</p>
      </section>
      <nav class="tabs rv-tabs" aria-label="Chain">
        {WIDGET_CHAINS.map((id) => (
          <a href={`/widgets?chain=${id}`} class={id === props.chain ? 'on' : ''} aria-current={id === props.chain ? 'page' : undefined}>
            {SITES[id].chain}
          </a>
        ))}
      </nav>
      <div class="rv-widgets">
        {WIDGETS.map((w) => (
          <Card title={`${s.chain} ${w.name.toLowerCase()}`}>
            <p class="small">{w.about(s)}</p>
            <div class="rv-preview">
              <iframe src={`/${props.chain}/embed/${w.id}`} width={String(w.w)} height={String(w.h)} style="border:0;max-width:100%" loading="lazy" title={`${s.chain} ${w.name.toLowerCase()} preview`}></iframe>
            </div>
            <label class="small muted rv-code-l" for={`code-${w.id}`}>
              HTML
            </label>
            <div class="rv-code">
              <pre class="code" id={`code-${w.id}`}>{widgetSnippet(props.chain, w)}</pre>
              <button class="btn small ghost" type="button" data-copy={widgetSnippet(props.chain, w)}>
                Copy code
              </button>
            </div>
          </Card>
        ))}
      </div>
      <Card title="Options" cls="narrow">
        <ul class="ticks">
          <li>
            <code>?theme=light</code> or <code>?theme=dark</code> fixes the theme. Without it the widget follows the reader's system setting.
          </li>
          <li>
            <code>?limit=3</code> to <code>?limit=10</code> sets how many rows the whale and rich list widgets show (default 5).
          </li>
          <li>Widgets are cached at the edge for a minute and keep a small "Powered by" link back to the explorer. Please leave it in place.</li>
          <li>
            Need the raw numbers instead? Use the free <a href="/developers">JSON API</a> ({TIERS.free.perMin} requests a minute).
          </li>
        </ul>
      </Card>
    </div>
  );
}

// ---------- /terms ----------

export function TermsPage() {
  const tiers = (['hobby', 'builder', 'business', 'data'] as const).map((t) => TIERS[t]);
  return (
    <div class="narrow prose">
      <section class="hero">
        <div class="kicker">Terms</div>
        <h1>Terms of use</h1>
        <p class="lead">The short version: the explorers and the free API are provided as is, paid plans buy higher limits for a fixed time, and the label data is yours to reuse under CC0.</p>
      </section>
      <Card title="The service">
        <p>ScryptScan and its chain sites show public blockchain data gathered from public sources and community submissions. We work to keep it accurate, but it is provided as is, without warranty of any kind, and may be incomplete, delayed or wrong. Nothing on the sites is financial, legal or tax advice. Address labels are leads, not proof of ownership.</p>
      </Card>
      <Card title="API plans">
        <ul class="ticks">
          <li>The free API may be used by anyone within its limits ({TIERS.free.perMin} requests a minute and {TIERS.free.perDay?.toLocaleString('en-US')} a day per IP) for personal, research and non-commercial use.</li>
          <li>
            {tiers.filter((t) => !t.commercial).map((t) => t.name).join(' and ')} keys are for personal projects, research, open source and non-commercial apps. {tiers.filter((t) => t.commercial).map((t) => t.name).join(' and ')} keys may be used in commercial products and services.
          </li>
          <li>A key is for one person or organisation. Do not resell raw API access or share a key publicly. Keys used to get around limits may be revoked.</li>
          <li>Plans are prepaid for the months chosen and are not renewed automatically. Prices can change, but never for time you have already paid for.</li>
          <li>We aim for high availability but do not offer an uptime guarantee outside Enterprise agreements.</li>
          <li>
            Refunds: if a payment goes wrong or the service fails you in the first 7 days of a new plan, <a href="https://github.com/kjniedz/litecoin-explorer/issues">get in touch</a> with your invoice link.
          </li>
        </ul>
      </Card>
      <Card title="Data license">
        <p>The address label registry is published under CC0 1.0: use it anywhere, for anything, without asking. Chain data is public. The plan terms above cover access to the API service, not the data itself.</p>
      </Card>
      <Card title="Sponsors and affiliate links">
        <p>Sponsored placements are always labelled "Sponsored". Links marked as affiliate links may earn the site a commission. Sponsors and affiliates never influence data, labels or rankings, and listing one is not an endorsement.</p>
      </Card>
      <Card title="Privacy">
        <p>No accounts and no tracking cookies. Payments are on chain. An email address is stored only if you give one (renewal reminders, launch news or a quote request) and is used only for that. Server logs with IP addresses are kept briefly to run rate limits and stop abuse.</p>
        <p class="small muted">ScryptScan is an independent project and is not affiliated with the Litecoin Foundation, the Dogecoin Foundation or any coin project, wallet or exchange.</p>
      </Card>
    </div>
  );
}

export { Icon };
