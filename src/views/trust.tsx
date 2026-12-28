// Trust pages on the hub: Terms, Privacy, Contact, Status and Brand. Every family site links to them
// from the footer. Rendered outside any coin context.
import type { Child } from 'hono/jsx';
import { Card, HeroBand, Icon, Time } from './ui';
import { Logo } from './layout';
import { LIMITS, PAID_TIERS, TIERS } from '../lib/billing';
import { CHAIN_SITE_IDS, SITES, SITE_IDS, type SiteId } from '../lib/sites';
import { MARK_COLOR } from '../lib/marks';
import type { Level, StatusReport } from '../lib/health';

export const REPO = 'https://github.com/kjniedz/litecoin-explorer';
const UPDATED = '27 December 2026';
const DOMAINS = SITE_IDS.map((id) => SITES[id].host);

function Updated() {
  return <p class="small muted">Last updated {UPDATED}.</p>;
}

function Toc(props: { items: [string, string][] }) {
  return (
    <nav class="legal-toc small" aria-label="On this page">
      {props.items.map(([id, label]) => (
        <a href={`#${id}`}>{label}</a>
      ))}
    </nav>
  );
}

function Sec(props: { id: string; title: string; children: Child }) {
  return (
    <Card title={<span id={props.id}>{props.title}</span>}>
      {props.children}
    </Card>
  );
}

// ---------- terms ----------

export function TermsPage() {
  const paid = PAID_TIERS.map((t) => TIERS[t]);
  return (
    <div class="narrow prose legal">
      <HeroBand kicker="Legal" title="Terms of use" lead={<>These terms cover the {SITES.hub.name} family of explorers ({DOMAINS.join(', ')}), their JSON API, paid API plans and the MCP server. Using any of them means you accept these terms.</>} />
      <Updated />
      <Toc items={[['service', 'The service'], ['advice', 'Not financial advice'], ['warranty', 'No warranty'], ['api', 'API and MCP'], ['pro', 'Paid API plans'], ['sponsors', 'Sponsors and affiliates'], ['use', 'Acceptable use'], ['labels', 'Labels and content'], ['liability', 'Liability'], ['changes', 'Changes and contact']]} />
      <Sec id="service" title="The service">
        <p>The sites show public blockchain data for Litecoin, Dogecoin, Bellscoin, Pepecoin, Dingocoin and LitVM: blocks, transactions, addresses, rich lists, address labels and network statistics. They are free to use and need no account.</p>
        <p>{SITES.hub.name} is an independent project. It is not affiliated with, endorsed by or connected to {SITES.hub.owners}. Chain names are used only to describe which chain the data comes from.</p>
        <p>
          The code is open source under the MIT license at <a href={REPO}>GitHub</a>. The license covers the code; these terms cover the hosted sites and API.
        </p>
      </Sec>
      <Sec id="advice" title="Not financial advice">
        <p>Nothing on the sites is financial, investment, tax or legal advice, or a recommendation to buy, sell or hold any asset. Prices, rich lists, whale alerts, exchange flows and labels are information only. Make your own decisions and check important facts against a full node or another explorer.</p>
      </Sec>
      <Sec id="warranty" title="No warranty">
        <p>The sites, API and MCP server are provided "as is" and "as available", without warranties of any kind, express or implied, including accuracy, completeness, availability, merchantability or fitness for a particular purpose.</p>
        <p>Most data comes from third party sources (listed on each site and on the <a href="/status">status page</a>). It can be delayed, incomplete or wrong, and a source can stop answering. Balances, ranks and statistics may lag the chain. Never rely on this site alone to confirm a payment.</p>
      </Sec>
      <Sec id="api" title="API and MCP server">
        <ul class="ticks">
          <li>
            The free API allows {TIERS.free.perMin} requests a minute and {TIERS.free.perDay?.toLocaleString('en-US')} a day per IP address, and the MCP server {TIERS.free.mcpPerMin} calls a minute. Limits can change to protect the service; the current values are on the <a href="/developers">API docs</a> and in the response headers.
          </li>
          <li>The free API is for personal projects, research, journalism, open source and free community tools. Using it inside a product or service you charge for needs a plan that allows commercial use (see below).</li>
          <li>Do not resell or proxy bulk access to the API itself, rotate IP addresses or keys to get around rate limits, or share an API key publicly.</li>
          <li>The API and MCP server can change. We try to keep the v1 paths stable and to announce breaking changes in the repository first.</li>
        </ul>
      </Sec>
      <Sec id="pro" title="Paid API plans">
        <ul class="ticks">
          <li>
            Paid plans ({paid.map((t) => t.name).join(', ')}) raise the limits for the period you pay for, from {TIERS.hobby.perMin.toLocaleString('en-US')} to {TIERS.data.perMin.toLocaleString('en-US')} requests a minute. {paid.filter((t) => !t.commercial).map((t) => t.name).join(' and ')} keys are for non-commercial use; {paid.filter((t) => t.commercial).map((t) => t.name).join(' and ')} keys may be used in commercial products and services. Current prices and limits are on the <a href="/pricing">pricing page</a>.
          </li>
          <li>Plans are prepaid in LTC or DOGE through an invoice with an exact amount, and are not renewed automatically. Prices can change, but never for time you have already paid for.</li>
          <li>The key is shown on the paid invoice page until you hide it. Keep the invoice link private: anyone with it can see the key while it is shown. We store only a hash of the key and cannot show it again once hidden.</li>
          <li>On-chain payments cannot be reversed by us. If a payment goes wrong, an invoice was paid but no key appeared, or the service fails you in the first 7 days of a new plan, <a href="/contact">contact us</a> with the invoice link and it will be sorted out.</li>
          <li>We aim for high availability but do not offer an uptime guarantee outside Enterprise agreements. We may suspend a key that breaks these terms or puts the service at risk.</li>
        </ul>
      </Sec>
      <Sec id="sponsors" title="Sponsors and affiliate links">
        <p>Sponsored placements are always labelled "Sponsored". Links marked as affiliate links may earn the site a commission. Sponsors and affiliates never influence data, labels or rankings, and showing one is not an endorsement.</p>
      </Sec>
      <Sec id="use" title="Acceptable use">
        <p>Do not:</p>
        <ul class="ticks">
          <li>attack, overload or probe the sites or the upstream data sources, or scrape HTML pages at high rates (use the API instead);</li>
          <li>submit labels or comments that are false, defamatory, or reveal personal information about a private person;</li>
          <li>use the sites to break the law, including sanctions and anti money laundering laws, or to harass anyone;</li>
          <li>frame the sites on other domains (pages under <code>/embed/</code>, made for embedding, are the exception), or present them as an official site of any coin project.</li>
        </ul>
      </Sec>
      <Sec id="labels" title="Labels and on-chain content">
        <p>Address labels come from proof of reserves publications, public lists and community submissions. A label is a lead, not proof of ownership. The label registry is published under CC0.</p>
        <p>Inscriptions and other data written to a blockchain are created by third parties. The explorers display them as they are, untrusted markup only inside a sandboxed frame, and do not endorse them. To report content that is illegal, <a href="/contact">contact us</a>.</p>
      </Sec>
      <Sec id="liability" title="Limitation of liability">
        <p>To the fullest extent the law allows, the operator of the sites is not liable for any loss arising from use of the sites, the API or the data, including trading losses, lost funds, lost profits or data errors. Where liability cannot be excluded, it is limited to the amount you paid for API plans in the twelve months before the claim.</p>
      </Sec>
      <Sec id="changes" title="Changes and contact">
        <p>We may update these terms. The date at the top shows the latest version, and the history is public in the repository. Questions go to the <a href="/contact">contact page</a>.</p>
        <p class="small muted">
          See also the <a href="/privacy">privacy policy</a>.
        </p>
      </Sec>
    </div>
  );
}

// ---------- privacy ----------

export function PrivacyPage(props: { analytics: boolean; email?: string }) {
  return (
    <div class="narrow prose legal">
      <HeroBand kicker="Legal" title="Privacy policy" lead="The sites are built to need as little personal data as possible: no accounts, no ad trackers and no cookies. This page lists everything that is collected and how long it is kept." />
      <Updated />
      <Toc items={[['summary', 'Summary'], ['collected', 'What is collected'], ['retention', 'Retention'], ['processors', 'Who processes it'], ['rights', 'Your choices'], ['contact', 'Contact']]} />
      <Sec id="summary" title="Summary">
        <ul class="ticks">
          <li>No cookies, no ad networks, no cross-site tracking. The only browser storage is your light or dark theme choice, kept in your own browser.</li>
          <li>Blockchain data is public by design. Looking up an address does not tie it to you in our database.</li>
          <li>We never sell or share personal data.</li>
        </ul>
      </Sec>
      <Sec id="collected" title="What is collected">
        <div class="table-wrap">
          <table class="tbl legal-tbl">
            <thead>
              <tr>
                <th>Data</th>
                <th>When</th>
                <th>Why</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Aggregate traffic statistics (page views, referrer, country, browser)</td>
                <td>{props.analytics ? 'Every page view, through Cloudflare Web Analytics, which sets no cookies and does not fingerprint visitors' : 'Only if Cloudflare Web Analytics is turned on; it sets no cookies and does not fingerprint visitors'}</td>
                <td>To see which pages are used</td>
              </tr>
              <tr>
                <td>Request logs (URL, time, status, user agent and IP address as recorded by Cloudflare)</td>
                <td>Every request, in Cloudflare Workers logs</td>
                <td>Debugging and abuse prevention</td>
              </tr>
              <tr>
                <td>A salted hash of your IP address</td>
                <td>When you submit or vote on a label, call the free API or the MCP server, send an interest form or create an invoice</td>
                <td>Rate limiting and stopping duplicate votes. The hash cannot be turned back into the address without our secret salt.</td>
              </tr>
              <tr>
                <td>Email address and the list you signed up for</td>
                <td>Only if you join a launch-news list (for example on litvmscan.com), ask to hear about paid alerts, or request a sponsor quote</td>
                <td>To send that announcement or answer that request</td>
              </tr>
              <tr>
                <td>API plan invoices: coin, amount, payment address, paying transaction id, dates</td>
                <td>When you create an invoice</td>
                <td>To detect the payment and issue the key. No name is asked for; an email address is stored only if you choose to add one for renewal reminders.</td>
              </tr>
              <tr>
                <td>API keys, stored only as a SHA-256 hash with their expiry date</td>
                <td>When a key is issued</td>
                <td>To check the key on each request</td>
              </tr>
              <tr>
                <td>Label submissions: the address, label text, links and notes you enter</td>
                <td>When you submit a label</td>
                <td>Published on the site as part of the open label registry (CC0)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Sec>
      <Sec id="retention" title="Retention">
        <ul class="ticks">
          <li>Workers request logs: up to 7 days, then deleted by Cloudflare.</li>
          <li>Rate limit counters: overwritten when each window ends (one minute to one hour).</li>
          <li>Daily free API counters (keyed by a salted IP hash): deleted after 7 days.</li>
          <li>Launch-news, alerts-interest and quote emails: until the announcement is sent or the request answered, or sooner if you ask.</li>
          <li>Invoices and key hashes: kept while the key is valid and for accounting afterwards. They hold no personal details beyond public blockchain transactions and the optional reminder email, which you can clear on the invoice page.</li>
          <li>Labels and votes: kept as part of the public registry. Ask us to remove a label that is about you.</li>
          <li>Analytics: aggregate only, kept by Cloudflare under its own retention.</li>
        </ul>
      </Sec>
      <Sec id="processors" title="Who processes it">
        <p>The sites run on Cloudflare (Workers, D1 databases, Web Analytics, Turnstile for the label form). Cloudflare processes requests on our behalf under its own privacy policy. Your browser loads nothing from other companies, with three exceptions: inscription previews on Bellscoin and Pepecoin pages load from Nintondo's content servers, the label form loads Cloudflare Turnstile, and{props.analytics ? '' : ' (when it is turned on)'} the Cloudflare Web Analytics script.</p>
        <p>When you look up an address or transaction, the Worker asks third party data sources (listed on the <a href="/status">status page</a>) for it. Those requests come from Cloudflare, not from your browser, and carry no information about you.</p>
      </Sec>
      <Sec id="rights" title="Your choices">
        <p>You can browse every page without giving any personal data. To remove your email from a launch list, correct or remove a label about you, or ask what we hold that relates to you, use the <a href="/contact">contact page</a>. We answer within 30 days.</p>
      </Sec>
      <Sec id="contact" title="Contact">
        <p>
          {props.email ? (
            <>
              Privacy requests: <a href={`mailto:${props.email}`}>{props.email}</a>.{' '}
            </>
          ) : null}
          See the <a href="/contact">contact page</a> for all ways to reach us, and the <a href="/terms">terms of use</a>.
        </p>
      </Sec>
    </div>
  );
}

// ---------- contact ----------

export function ContactPage(props: { email?: string }) {
  const e = props.email;
  return (
    <div class="narrow prose legal">
      <HeroBand kicker="Contact" title={`Contact ${SITES.hub.name}`} lead="Bugs, wrong labels, API plan payments, press and security reports. Pick the channel that fits." />
      <div class="contact-grid">
        {e ? (
          <a class="contact-card" href={`mailto:${e}`}>
            <span class="retry-ic">
              <Icon name="mail" size={20} />
            </span>
            <b>Email</b>
            <span class="small muted break">{e}</span>
          </a>
        ) : null}
        <a class="contact-card" href={`${REPO}/issues`}>
          <span class="retry-ic">
            <Icon name="alert" size={20} />
          </span>
          <b>GitHub issues</b>
          <span class="small muted">Bugs, feature ideas and data problems, in public</span>
        </a>
        <a class="contact-card" href="/status">
          <span class="retry-ic">
            <Icon name="pulse" size={20} />
          </span>
          <b>Status</b>
          <span class="small muted">Is a data source down right now?</span>
        </a>
      </div>
      <Card title="What to send where">
        <ul class="ticks">
          <li>
            <strong>Wrong or missing label.</strong> Use the label form on the address page; corrections are public and visitors vote on them. For labels about you personally, {e ? <a href={`mailto:${e}`}>email us</a> : <a href={`${REPO}/issues`}>open an issue</a>}.
          </li>
          <li>
            <strong>Bug or broken page.</strong> <a href={`${REPO}/issues/new`}>Open an issue</a> with the URL and, if the page showed one, the request id.
          </li>
          <li>
            <strong>API plan payment.</strong> {e ? <a href={`mailto:${e}`}>Email us</a> : <a href={`${REPO}/issues`}>Open an issue</a>} with the invoice id and the transaction id. Never send the API key itself.
          </li>
          <li>
            <strong>Press and brand.</strong> Logos, colors and naming rules are on the <a href="/brand">brand page</a>.
          </li>
        </ul>
      </Card>
      <Card title={<span id="security">Security</span>}>
        <p>
          Found a vulnerability? Please report it privately through a <a href={`${REPO}/security/advisories/new`}>GitHub security advisory</a>
          {e ? (
            <>
              {' '}
              or by email to <a href={`mailto:${e}`}>{e}</a>
            </>
          ) : null}
          , not in a public issue. Give us a reasonable time to fix it before disclosure. Every site publishes this at <a href="/.well-known/security.txt">/.well-known/security.txt</a>.
        </p>
        <p class="small muted">Out of scope: rate limit responses, missing best-practice headers on third party hosts, and reports from automated scanners without a working proof of concept.</p>
      </Card>
      <p class="small muted center">{SITES.hub.name} is an independent project, not affiliated with {SITES.hub.owners}. We cannot help with lost coins, wallet recovery or exchange accounts.</p>
    </div>
  );
}

// ---------- status ----------

const LEVEL: Record<Level, [string, string]> = {
  ok: ['Operational', 'ok'],
  degraded: ['Degraded', 'warn'],
  down: ['Down', 'bad'],
  unknown: ['No data', 'none'],
};

function Dot(props: { level: Level }) {
  const [label, cls] = LEVEL[props.level];
  return <span class={`hs hs-${cls}`}>{label}</span>;
}

const SITE_ORDER: SiteId[] = ['ltc', 'doge', 'bells', 'pep', 'dingo', 'litvm', 'hub'];

export function StatusPage(props: { r: StatusReport }) {
  const { r } = props;
  const head = r.status === 'ok' ? 'All systems operational' : r.status === 'down' ? 'Major outage' : r.status === 'degraded' ? 'Some data sources are degraded' : 'Waiting for the first checks';
  return (
    <div class="status-page">
      <div class="page-h">
        <h1>Status</h1>
        <p class="lead">Live health of every data source, scheduled job and database behind the {SITES.hub.name} explorers.</p>
      </div>
      <section class={`status-banner sb-${LEVEL[r.status][1]}`} role="status">
        <b>{head}</b>
        <span class="small">
          Checked <Time ts={r.generated_at} />. Data sources marked "probed" are checked every 5 minutes; the others are measured from real traffic.
        </span>
      </section>
      <div class="status-grid">
        {SITE_ORDER.map((id) => {
          // The hub card lists only what nothing else shows (merge-mined coin explorers and price feeds).
          const list = r.sources.filter((s) => (id === 'hub' ? s.sites.length === 1 && s.sites[0] === 'hub' : s.sites.includes(id)));
          if (!list.length) return null;
          const worst = list.some((s) => s.status === 'down') ? 'down' : list.some((s) => s.status === 'degraded') ? 'degraded' : list.every((s) => s.status === 'unknown') ? 'unknown' : 'ok';
          return (
            <Card
              cls={id === 'hub' ? 'status-hub' : undefined}
              title={
                <span class="status-site">
                  <Logo id={id} size={22} />
                  {id === 'hub' ? 'Merge mining dashboard and prices' : SITES[id].name}
                </span>
              }
              right={<Dot level={worst as Level} />}
            >
              <ul class="status-list">
                {list.map((s) => (
                  <li>
                    <div class="sl-h">
                      <b>{s.name}</b>
                      <Dot level={s.status} />
                    </div>
                    <div class="small muted">{s.roles?.[id] ?? s.role}</div>
                    <div class="small sl-meta">
                      <span>
                        Last success {s.last_ok ? <Time ts={s.last_ok} /> : <span class="muted">none recorded</span>}
                        {s.last_ok_ms !== null ? <span class="muted"> ({s.last_ok_ms} ms)</span> : null}
                      </span>
                      {s.last_fail ? (
                        <span>
                          Last failure <Time ts={s.last_fail} />
                          {s.last_error ? <span class="muted"> ({s.last_error})</span> : null}
                        </span>
                      ) : null}
                      <span class="muted">{s.probed ? 'probed' : 'traffic'}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          );
        })}
      </div>
      {r.sources.some((s) => !s.sites.length) ? (
        <Card title="Other upstreams">
          <ul class="status-list">
            {r.sources
              .filter((s) => !s.sites.length)
              .map((s) => (
                <li>
                  <div class="sl-h">
                    <b class="mono">{s.host}</b>
                    <Dot level={s.status} />
                  </div>
                  <div class="small sl-meta">
                    <span>Last success {s.last_ok ? <Time ts={s.last_ok} /> : <span class="muted">none recorded</span>}</span>
                    {s.last_fail ? <span>Last failure <Time ts={s.last_fail} /></span> : null}
                  </div>
                </li>
              ))}
          </ul>
        </Card>
      ) : null}
      <div class="grid-2">
        <Card title="Scheduled jobs">
          <div class="table-wrap">
            <table class="tbl status-tbl">
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Last run</th>
                  <th>State</th>
                </tr>
              </thead>
              <tbody>
                {r.crons.map((c) => (
                  <tr>
                    <td>
                      {c.name}
                      <div class="small muted">
                        every {c.every >= 3600 ? `${c.every / 3600}h` : `${c.every / 60} min`}
                        {c.ms !== undefined ? `, took ${(c.ms / 1000).toFixed(1)}s` : ''}
                        {c.error ? `, ${c.error}` : ''}
                      </div>
                    </td>
                    <td>{c.last_run ? <Time ts={c.last_run} /> : <span class="muted">never</span>}</td>
                    <td>
                      <Dot level={c.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card title="Databases">
          <div class="table-wrap">
            <table class="tbl status-tbl">
              <thead>
                <tr>
                  <th>Database</th>
                  <th>Latency</th>
                  <th>State</th>
                </tr>
              </thead>
              <tbody>
                {r.databases.map((d) => (
                  <tr>
                    <td>
                      {d.label}
                      <div class="small muted mono">{d.binding}</div>
                      {d.error ? <div class="small muted">{d.error}</div> : null}
                    </td>
                    <td>{d.ms !== null ? `${d.ms} ms` : 'n/a'}</td>
                    <td>
                      <Dot level={d.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
      <p class="small muted">
        Machine-readable: <a href="/api/v1/status">/api/v1/status</a> (JSON, cached for 30 seconds, CORS open). Report a problem on the <a href="/contact">contact page</a>.
      </p>
    </div>
  );
}

// ---------- brand ----------

export function BrandPage() {
  return (
    <div class="brand-page">
      <HeroBand kicker="Press and brand" title="Brand kit" lead={`Logos, colors and naming for ${SITES.hub.name} and its explorers. Use them to link to or write about the sites.`} />
      <Card title="Logos">
        <p class="muted small">Each mark is a viewfinder (four scan brackets) around a block in the site color carrying a letter. These are our own marks; they are not and must not be mixed with the official logos of any coin.</p>
        <div class="brand-grid">
          {SITE_IDS.map((id) => {
            const s = SITES[id];
            const png = id === 'hub' ? '/icon-512.png' : `/icon-${id}-512.png`;
            const og = id === 'hub' ? '/og.png' : `/og-${id}.png`;
            return (
              <div class="brand-card">
                <div class="brand-marks">
                  <span class="bm-light">
                    <img src={`/brand/mark-${id}.svg`} width="56" height="56" alt={`${s.name} mark on a light background`} />
                  </span>
                  <span class="bm-dark">
                    <img src={`/brand/mark-${id}-dark.svg`} width="56" height="56" alt={`${s.name} mark on a dark background`} />
                  </span>
                </div>
                <b>{s.name}</b>
                <span class="small muted">{s.host}</span>
                <div class="brand-dl small">
                  <a href={`/brand/mark-${id}.svg`} download={`${s.name.toLowerCase()}-mark.svg`}>SVG</a>
                  <a href={`/brand/mark-${id}-dark.svg`} download={`${s.name.toLowerCase()}-mark-dark.svg`}>SVG dark</a>
                  <a href={png} download={`${s.name.toLowerCase()}-512.png`}>PNG 512</a>
                  <a href={og} download={`${s.name.toLowerCase()}-card.png`}>Share card</a>
                </div>
              </div>
            );
          })}
        </div>
      </Card>
      <div class="grid-2">
        <Card title="Colors">
          <div class="table-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Site</th>
                  <th>Mark block</th>
                  <th>Accent</th>
                </tr>
              </thead>
              <tbody>
                {SITE_IDS.map((id) => (
                  <tr>
                    <td>{SITES[id].name}</td>
                    <td>
                      <span class="swatch" style={`background:${MARK_COLOR[id]}`} /> <code>{MARK_COLOR[id]}</code>
                    </td>
                    <td>
                      <span class="swatch" style={`background:${SITES[id].accent}`} /> <code>{SITES[id].accent}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p class="small muted">Ink is #0e1a2e on light backgrounds and #eaf0fa on dark ones. Text is the system UI font; the wordmark is set in Inter Bold.</p>
        </Card>
        <Card title="Naming">
          <ul class="ticks">
            <li>
              Write each name as one word with a capital S: <strong>ScryptScan</strong>, <strong>LitecoinScan</strong>, <strong>DogecoinScan</strong>, <strong>BellscoinScan</strong>, <strong>PepecoinScan</strong>, <strong>DingocoinScan</strong>, <strong>LitVMScan</strong>.
            </li>
            <li>Not "Scrypt Scan", "Litecoin Scan", "LTCScan" or "LitecoinScan.io". The domain in lower case (litecoinscan.com) is fine.</li>
            <li>In the wordmark, the chain part is in ink and "Scan" is in the site accent.</li>
            <li>Describe the sites as independent explorers, never as the official explorer of a coin.</li>
            <li>Do not change the marks' colors or proportions, add effects, or combine them with a coin project's logo.</li>
          </ul>
        </Card>
      </div>
      <Card title="Not affiliated">
        <p>{SITES.hub.name} and its explorers are an independent project. They are not affiliated with, endorsed by or connected to:</p>
        <ul class="ticks small">
          {CHAIN_SITE_IDS.map((id) => (
            <li>
              <strong>{SITES[id].name}:</strong> {SITES[id].owners}.
            </li>
          ))}
        </ul>
        <p class="small muted">
          Coin names are used only to say which chain the data comes from. For press questions, see the <a href="/contact">contact page</a>.
        </p>
      </Card>
    </div>
  );
}

// ---------- plain text files ----------

/** RFC 9116 security.txt for one site. Expires rolls forward (180 days, on a day boundary). */
export function securityTxt(host: string, email?: string): string {
  const exp = new Date(Math.floor(Date.now() / 86_400_000) * 86_400_000 + 180 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const hub = `https://${SITES.hub.host}`;
  return [
    ...(email ? [`Contact: mailto:${email}`] : []),
    `Contact: ${REPO}/security/advisories/new`,
    `Expires: ${exp}`,
    'Preferred-Languages: en',
    `Canonical: https://${host}/.well-known/security.txt`,
    `Policy: ${hub}/contact#security`,
    '',
  ].join('\n');
}

export function humansTxt(): string {
  return [
    '/* TEAM */',
    `Project: ${SITES.hub.name}, an independent family of Scrypt chain explorers`,
    `Source: ${REPO}`,
    '',
    '/* SITE */',
    `Sites: ${DOMAINS.join(', ')}`,
    'Standards: HTML, CSS, JSON API, Model Context Protocol',
    'Components: Cloudflare Workers, D1, Hono',
    'Last update: 2026/12/27',
    '',
  ].join('\n');
}
