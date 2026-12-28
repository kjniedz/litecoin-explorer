// /learn hub and /learn/<slug> guides on every family site. Each site renders the result with its own
// page helper (see guideRoute callers in index.tsx, esplora/index.tsx, soon.tsx and worker.tsx), so
// guides get that site's header, footer and nav.
import type { Child } from 'hono/jsx';
import { chainGuides } from '../guides/chain';
import { inscriptionsGuide, litvmGuide, mergeMiningGuide, mwebGuide, scryptCoinsGuide } from '../guides/extra';
import { deadCoinsGuide, otherScryptGuide, scryptHistoryGuide } from '../guides/history';
import { GUIDES_UPDATED, type Guide } from '../guides/types';
import { articleLd, faqLd, registerPaths } from '../lib/seo';
import { CHAIN_SITE_IDS, origin, SITES, type SiteId } from '../lib/sites';
import { Card } from './ui';

const cache = new Map<SiteId, Guide[]>();

/** Every guide a site carries, in hub order. */
export function guidesFor(site: SiteId): Guide[] {
  const hit = cache.get(site);
  if (hit) return hit;
  let list: Guide[];
  switch (site) {
    case 'ltc':
      list = [...chainGuides('ltc'), mwebGuide()];
      break;
    case 'doge':
    case 'dingo':
      list = chainGuides(site);
      break;
    case 'bells':
    case 'pep':
      list = [...chainGuides(site), inscriptionsGuide(site)];
      break;
    case 'litvm':
      list = [litvmGuide()];
      break;
    default:
      list = [mergeMiningGuide(), scryptCoinsGuide(), scryptHistoryGuide(), otherScryptGuide(), deadCoinsGuide()];
  }
  cache.set(site, list);
  return list;
}

/** A few guides worth linking from other pages ("Learn" cards, footer). */
export function topGuides(site: SiteId, n = 4): Guide[] {
  return guidesFor(site).slice(0, n);
}

registerPaths('*', 'guides', ({ site }) => [{ path: '/learn', lastmod: GUIDES_UPDATED, changefreq: 'monthly' }, ...guidesFor(site).map((g) => ({ path: `/learn/${g.slug}`, lastmod: GUIDES_UPDATED, changefreq: 'monthly' as const }))]);

export interface GuideView {
  title: string;
  description: string;
  body: Child;
  jsonld: object[];
  crumbs: [string, string][];
}

/** The /learn hub or one guide for `site`, or null when the path is not a guide. */
export function guideRoute(site: SiteId, path: string): GuideView | null {
  const p = path.replace(/\/+$/, '') || '/';
  const s = SITES[site];
  const subject = site === 'hub' ? 'Scrypt chains' : s.chain;
  if (p === '/learn') {
    return {
      title: site === 'hub' ? 'Learn: merge mining and the Scrypt chains' : `${s.chain} guides`,
      description:
        site === 'hub'
          ? 'Plain guides to merge mining, the Scrypt coin family and every chain ScryptScan covers: Litecoin, Dogecoin, Bellscoin, Pepecoin, Dingocoin and LitVM.'
          : `Plain-English ${s.chain} guides from ${s.name}: ${guidesFor(site)
              .slice(0, 4)
              .map((g) => g.title.replace(new RegExp(`^${s.chain} `), '').toLowerCase())
              .join(', ')} and more.`,
      body: <LearnHub site={site} />,
      jsonld: [],
      crumbs: [['Home', '/'], ['Learn', '/learn']],
    };
  }
  const m = p.match(/^\/learn\/([a-z0-9-]{1,60})$/);
  if (!m) return null;
  const g = guidesFor(site).find((x) => x.slug === m[1]);
  if (!g) return null;
  const url = `${origin(site)}/learn/${g.slug}`;
  return {
    title: g.seoTitle,
    description: g.description,
    body: <GuidePage site={site} g={g} subject={subject} />,
    jsonld: [articleLd({ headline: g.title, description: g.description, url, modified: GUIDES_UPDATED, site: s.name }), ...(g.faq?.length ? [faqLd(g.faq)] : [])],
    crumbs: [['Home', '/'], ['Learn', '/learn'], [g.title, `/learn/${g.slug}`]],
  };
}

function LearnHub(props: { site: SiteId }) {
  const s = SITES[props.site];
  const list = guidesFor(props.site);
  return (
    <div class="learn">
      <div class="page-h">
        <div class="kicker">Learn</div>
        <h1>{props.site === 'hub' ? 'Merge mining and the Scrypt chains' : `${s.chain} guides`}</h1>
        <p class="lead">
          {props.site === 'hub'
            ? 'Short, accurate guides to how the Scrypt chains work, checked against each chain’s own code. Every chain site has its own set of guides too.'
            : `How ${s.chain} works and how to read what ${s.name} shows you, checked against the ${s.chain} source code.`}
        </p>
      </div>
      <div class="learn-grid">
        {list.map((g) => (
          <a class="learn-card" href={`/learn/${g.slug}`}>
            <b>{g.title}</b>
            <span class="muted small">{g.blurb}</span>
          </a>
        ))}
      </div>
      {props.site === 'hub' ? (
        <>
          <h2 class="sec-h">Guides on each chain site</h2>
          <div class="learn-grid">
            {CHAIN_SITE_IDS.map((id) => (
              <a class="learn-card" href={`/${id}/learn`} style={`--c:${SITES[id].accent}`}>
                <b>{SITES[id].chain} guides</b>
                <span class="muted small">
                  On {SITES[id].name}: {guidesFor(id).length} guide{guidesFor(id).length === 1 ? '' : 's'}
                </span>
              </a>
            ))}
          </div>
        </>
      ) : null}
      <p class="muted small">Last checked {GUIDES_UPDATED}. Found a mistake? <a href="https://github.com/kjniedz/litecoin-explorer/issues">Tell us on GitHub</a>.</p>
    </div>
  );
}

function GuidePage(props: { site: SiteId; g: Guide; subject: string }) {
  const { g } = props;
  const others = guidesFor(props.site).filter((x) => x.slug !== g.slug);
  const related = [...(g.related ?? []).map((r) => others.find((x) => x.slug === r)).filter((x): x is Guide => !!x), ...others].filter((x, i, a) => a.indexOf(x) === i).slice(0, 4);
  return (
    <article class="narrow guide">
      <nav class="muted small crumbs" aria-label="Breadcrumb">
        <a href="/">Home</a> › <a href="/learn">Learn</a>
      </nav>
      <h1>{g.title}</h1>
      {g.body()}
      {g.faq?.length ? (
        <section>
          <h2>Questions people ask</h2>
          {g.faq.map(([q, a]) => (
            <details class="faq">
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </section>
      ) : null}
      {related.length ? (
        <Card title="More guides">
          <ul class="learn-more">
            {related.map((r) => (
              <li>
                <a href={`/learn/${r.slug}`}>{r.title}</a> <span class="muted small">{r.blurb}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <p class="muted small">
        Last checked against chain parameters on {GUIDES_UPDATED}. Not financial advice. {props.subject === 'Scrypt chains' ? 'ScryptScan' : SITES[props.site].name} is independent and not affiliated with {SITES[props.site].owners}.
      </p>
    </article>
  );
}
