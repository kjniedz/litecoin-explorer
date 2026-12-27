// Live explorers for bellscoinscan.com, pepecoinscan.com and dingocoinscan.com. Each chain registers a
// handler with views/soon.tsx; anything a handler does not answer (POST /notify, unknown methods)
// falls through to the family fallback there. Imported once from worker.tsx.
import type { Child } from 'hono/jsx';
import { registerChain, renderSite, SiteAbout, type SiteDeps } from '../views/soon';
import { origin, SITES, type Site, type SiteId } from '../lib/sites';
import type { PageMeta } from '../views/layout';
import { CHAINS, LIVE_IDS, type ChainConf } from './config';
import { addressKind, HEX64, INSC_ID, inscriptionInfo, inscriptionsOf, inscriptionText, looksLikeAddress, NotFound, sourceFor, type Ctx, type Source } from './source';
import { AboutText, AddressInscPage, AddressPage, ApiDocs, BlockPage, BlocksPage, HomePage, InscriptionPage, Message, TxPage } from './views';

export { CHAINS } from './config';

const NAV: [string, string][] = [
  ['/', 'Home'],
  ['/blocks', 'Blocks'],
  ['/api', 'API'],
  ['/about', 'About'],
];

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, OPTIONS' };

function page(site: Site, c: ChainConf, deps: SiteDeps, path: string, title: string, body: Child, opts: Partial<PageMeta> = {}, status = 200): Response {
  return renderSite(site, deps, path, title, body, { nav: NAV, sources: c.sources, ...opts }, status);
}

function jsonRes(data: unknown, status = 200, maxAge = 15): Response {
  return Response.json(data, { status, headers: { ...CORS, 'cache-control': status === 200 ? `public, max-age=${maxAge}` : 'no-store' } });
}

const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });

/** Hashes and heights: a tx first, then a block. */
async function findHash(src: Source, id: string): Promise<'tx' | 'block' | null> {
  const [tx, block] = await Promise.all([src.tx(id).then(() => true, () => false), src.block(id).then(() => true, () => false)]);
  return tx ? 'tx' : block ? 'block' : null;
}

async function handle(c: ChainConf, site: Site, req: Request, ctx: ExecutionContext, deps: SiteDeps): Promise<Response | null> {
  const url = new URL(req.url);
  const p = url.pathname.replace(/\/+$/, '') || '/';
  if (req.method === 'OPTIONS' && p.startsWith('/api/')) return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'GET' && req.method !== 'HEAD') return null;
  const src = sourceFor(c, ctx);
  const q = url.searchParams;
  const o = origin(site.id);

  if (p.startsWith('/api/v1/')) return api(c, src, p.slice(7), q, ctx);

  try {
    if (p === '/') {
      const [stats, blocks, insc] = await Promise.all([
        src.stats(),
        src.blocks(undefined, 10),
        c.insc ? inscriptionsOf(c.insc, null, 1, 12, ctx).then((r) => r.items, () => []) : Promise.resolve(null),
      ]);
      return page(site, c, deps, '/', c.title, <HomePage c={c} stats={stats} blocks={blocks} insc={insc} />, {
        title: c.title,
        description: c.description,
        jsonld: [
          {
            '@context': 'https://schema.org',
            '@type': 'WebSite',
            name: site.name,
            url: o + '/',
            potentialAction: { '@type': 'SearchAction', target: { '@type': 'EntryPoint', urlTemplate: `${o}/search?q={search_term_string}` }, 'query-input': 'required name=search_term_string' },
          },
        ],
      });
    }

    if (p === '/blocks') {
      const from = /^\d{1,9}$/.test(q.get('from') ?? '') ? Number(q.get('from')) : null;
      const blocks = await src.blocks(from ?? undefined, 20);
      return page(site, c, deps, '/blocks', from === null ? `Latest ${c.name} blocks` : `${c.name} blocks from #${from}`, <BlocksPage c={c} blocks={blocks} from={from} />, {
        description: `The latest ${c.name} (${c.ticker}) blocks: height, time, transactions and size.`,
        crumbs: [['Home', '/'], ['Blocks', '/blocks']],
        noindex: from !== null,
      });
    }

    let m = p.match(/^\/block\/([0-9a-fA-F]{64}|\d{1,9})$/);
    if (m) {
      const [b, tip] = await Promise.all([src.block(m[1]), src.tip()]);
      const pg = Math.max(1, Math.min(Math.ceil(b.txCount / 25), Number(q.get('page')) || 1));
      const { txs, pageSize } = await src.blockTxs(b, pg);
      return page(site, c, deps, `/block/${b.height}`, `${c.name} block #${b.height}`, <BlockPage c={c} b={b} txs={txs} tip={tip} page={pg} pageSize={pageSize} />, {
        description: `${c.name} block ${b.height}: ${b.txCount} transactions, mined ${new Date(b.time * 1000).toISOString().slice(0, 10)}.`,
        crumbs: [['Home', '/'], ['Blocks', '/blocks'], [`Block ${b.height}`, `/block/${b.height}`]],
        noindex: pg > 1,
      });
    }

    m = p.match(/^\/tx\/([0-9a-fA-F]{64})$/);
    if (m) {
      const [tx, tip] = await Promise.all([src.tx(m[1]), src.tip()]);
      return page(site, c, deps, `/tx/${tx.txid}`, `${c.name} transaction ${tx.txid.slice(0, 12)}`, <TxPage c={c} tx={tx} tip={tip} />, {
        description: `${c.name} transaction ${tx.txid}: ${tx.vin.length} inputs, ${tx.vout.length} outputs${tx.height !== null ? `, block ${tx.height}` : ', unconfirmed'}.`,
        crumbs: [['Home', '/'], ['Transaction', `/tx/${tx.txid}`]],
      });
    }

    m = p.match(/^\/address\/([0-9A-Za-z]{14,90})(\/inscriptions)?$/);
    if (m) {
      const a = m[1];
      const kind = await addressKind(a, c);
      if (!kind && !looksLikeAddress(a, c)) return notFound(site, c, deps, p, `That is not a ${c.name} address.`);
      if (m[2]) {
        if (!c.insc) return null;
        const pg = Math.max(1, Math.min(10000, Number(q.get('page')) || 1));
        const r = await inscriptionsOf(c.insc, a, pg, 24, ctx);
        return page(site, c, deps, `/address/${a}/inscriptions`, `Inscriptions held by ${a}`, <AddressInscPage c={c} insc={c.insc} address={a} items={r.items} count={r.count} page={pg} pages={r.pages} />, {
          description: `${r.count} ${c.name} inscriptions held by ${a}.`,
          crumbs: [['Home', '/'], ['Address', `/address/${a}`], ['Inscriptions', `/address/${a}/inscriptions`]],
          noindex: true,
        });
      }
      const cursor = q.get('after');
      const [info, list, tip, insc] = await Promise.all([
        src.address(a),
        src.addressTxs(a, cursor),
        src.tip(),
        c.insc && !cursor ? inscriptionsOf(c.insc, a, 1, 12, ctx).catch(() => null) : Promise.resolve(null),
      ]);
      // Dingocoin and Dogecoin share the D prefix: point an unused D address at DogecoinScan.
      const other =
        c.id === 'dingo' && info.txCount === 0 && a.startsWith('D') ? (
          <p class="note small">
            No {c.name} activity for this address. If it is a Dogecoin address, <a href={`/doge/address/${a}`}>view it on DogecoinScan</a>.
          </p>
        ) : undefined;
      return page(site, c, deps, `/address/${a}`, `${c.name} address ${a}`, <AddressPage c={c} info={info} kind={kind} txs={list.txs} next={list.next} cursor={cursor} total={list.total} tip={tip} insc={insc} other={other} />, {
        description: `${c.name} address ${a}: balance, total received and sent, and transaction history${c.insc ? ', plus inscriptions held' : ''}.`,
        crumbs: [['Home', '/'], ['Address', `/address/${a}`]],
        noindex: !!cursor || info.txCount === 0,
      });
    }

    m = p.match(/^\/inscription\/([0-9a-fA-F]{64}i\d{1,6})$/);
    if (m && c.insc) {
      const id = m[1].toLowerCase();
      const i = await inscriptionInfo(c.insc, id, ctx);
      const mime = (i.mime || '').toLowerCase();
      const textual = (mime.startsWith('text/plain') || mime.includes('json') || mime.startsWith('text/markdown')) && (i.file_size ?? 0) <= 20_000;
      const text = textual ? await inscriptionText(c.insc, id, ctx) : null;
      return page(site, c, deps, `/inscription/${id}`, `${c.name} inscription #${i.number}`, <InscriptionPage c={c} insc={c.insc} i={i} text={text} />, {
        description: `${c.name} inscription #${i.number} (${i.file_type}), created in block ${i.creation_block}.`,
        crumbs: [['Home', '/'], ['Inscription', `/inscription/${id}`]],
      });
    }

    if (p === '/search') return search(c, site, src, deps, (q.get('q') ?? '').trim());

    if (p === '/api') {
      return page(site, c, deps, '/api', `${c.name} API`, <ApiDocs c={c} origin={o} />, {
        description: `Free ${c.name} (${c.ticker}) JSON API: blocks, transactions, addresses${c.insc ? ', inscriptions' : ''} and stats. No key, CORS enabled.`,
        crumbs: [['Home', '/'], ['API', '/api']],
      });
    }

    if (p === '/about') {
      return page(
        site,
        c,
        deps,
        '/about',
        'About',
        <SiteAbout site={site}>
          <AboutText c={c} />
        </SiteAbout>,
        { description: `About ${site.name}: ${site.tagline}`, crumbs: [['Home', '/'], ['About', '/about']] },
      );
    }

    if (p === '/robots.txt') return new Response(`User-agent: *\nAllow: /\nDisallow: /search\nDisallow: /api/v1/\nSitemap: ${o}/sitemap.xml\n`, { headers: { 'content-type': 'text/plain' } });
    if (p === '/sitemap.xml') {
      const urls = ['/', '/blocks', '/about', '/api'].map((u) => `<url><loc>${o}${u}</loc></url>`).join('');
      return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`, { headers: { 'content-type': 'application/xml' } });
    }

    // Static files and anything else: let the family fallback decide (404 page).
    if (p.includes('.') || p.startsWith('/notify')) return null;
    return notFound(site, c, deps, p, 'There is nothing at this address.');
  } catch (e) {
    if (e instanceof NotFound) return notFound(site, c, deps, p, `Nothing on the ${c.name} chain matches that.`);
    console.error('esplora', c.id, p, String(e));
    return page(
      site,
      c,
      deps,
      p,
      'Data source unavailable',
      <Message title="The data source is not answering" body={<>{site.name} reads {c.name} data from {c.sources}, and it did not answer in time. Please try again in a minute.</>} />,
      { noindex: true },
      503,
    );
  }
}

function notFound(site: Site, c: ChainConf, deps: SiteDeps, p: string, body: string): Response {
  return page(site, c, deps, p, 'Not found', <Message title="Not found" body={body} />, { noindex: true }, 404);
}

async function search(c: ChainConf, site: Site, src: Source, deps: SiteDeps, q: string): Promise<Response> {
  if (!q) return redirect('/');
  const id = q.toLowerCase();
  if (c.insc && INSC_ID.test(id)) return redirect(`/inscription/${id}`);
  if (/^\d{1,9}$/.test(q)) {
    const tip = await src.tip().catch(() => Infinity);
    if (Number(q) <= tip) return redirect(`/block/${Number(q)}`);
  } else if (HEX64.test(q)) {
    const kind = await findHash(src, id);
    if (kind) return redirect(`/${kind}/${id}`);
  } else if ((await addressKind(q, c)) || (c.hrp && looksLikeAddress(q, c))) {
    return redirect(`/address/${c.hrp && q.toLowerCase().startsWith(c.hrp + '1') ? q.toLowerCase() : q}`);
  }
  return page(site, c, deps, '/search', `Search: ${q}`, <Message title="No results" body={<>Nothing on the {c.name} chain matches "{q}". Try an address, a transaction id, a block height or a block hash.</>} />, { q, noindex: true }, 404);
}

async function api(c: ChainConf, src: Source, p: string, q: URLSearchParams, ctx: Ctx): Promise<Response> {
  try {
    if (p === '/stats') return jsonRes({ chain: c.name, ticker: c.ticker, ...(await src.stats()) });
    if (p === '/blocks') {
      const from = /^\d{1,9}$/.test(q.get('from') ?? '') ? Number(q.get('from')) : undefined;
      return jsonRes({ blocks: await src.blocks(from, 20) }, 200, from === undefined ? 15 : 300);
    }
    let m = p.match(/^\/block\/([0-9a-fA-F]{64}|\d{1,9})$/);
    if (m) {
      const [b, tip] = await Promise.all([src.block(m[1]), src.tip()]);
      const pg = Math.max(1, Math.min(Math.ceil(b.txCount / 25), Number(q.get('page')) || 1));
      const { txs, pageSize } = await src.blockTxs(b, pg);
      return jsonRes({ ...b, confirmations: tip - b.height + 1, page: pg, page_size: pageSize, txs }, 200, 60);
    }
    m = p.match(/^\/tx\/([0-9a-fA-F]{64})$/);
    if (m) {
      const [tx, tip] = await Promise.all([src.tx(m[1]), src.tip()]);
      return jsonRes({ ...tx, confirmations: tx.height === null ? 0 : tip - tx.height + 1 }, 200, tx.height === null ? 15 : 60);
    }
    m = p.match(/^\/address\/([0-9A-Za-z]{14,90})(\/txs|\/inscriptions)?$/);
    if (m) {
      const a = m[1];
      if (!(await addressKind(a, c)) && !looksLikeAddress(a, c)) return jsonRes({ error: `not a ${c.name} address` }, 400);
      if (m[2] === '/txs') {
        const r = await src.addressTxs(a, q.get('after'));
        return jsonRes({ address: a, txs: r.txs, next: r.next, total: r.total });
      }
      if (m[2] === '/inscriptions') {
        if (!c.insc) return jsonRes({ error: 'not found' }, 404);
        const pg = Math.max(1, Math.min(10000, Number(q.get('page')) || 1));
        const r = await inscriptionsOf(c.insc, a, pg, 24, ctx);
        return jsonRes({ address: a, count: r.count, pages: r.pages, page: pg, inscriptions: r.items }, 200, 60);
      }
      return jsonRes(await src.address(a));
    }
    m = p.match(/^\/inscription\/([0-9a-fA-F]{64}i\d{1,6})$/);
    if (m && c.insc) {
      const i = await inscriptionInfo(c.insc, m[1].toLowerCase(), ctx);
      return jsonRes({ ...i, content_url: `${c.insc.content}/content/${i.id}`, preview_url: `${c.insc.content}/preview/${i.id}` }, 200, 300);
    }
    return jsonRes({ error: 'not found', docs: `${origin(c.id)}/api` }, 404);
  } catch (e) {
    if (e instanceof NotFound) return jsonRes({ error: 'not found' }, 404);
    return jsonRes({ error: 'data source unavailable, try again shortly' }, 503);
  }
}

for (const id of LIVE_IDS) {
  const c = CHAINS[id]!;
  registerChain(id, (site, req, ctx, deps) => handle(c, site, req, ctx, deps));
}

// ---------- cross-chain search for the hub ----------

export interface EsploraHit {
  site: SiteId;
  kind: 'address' | 'tx' | 'block' | 'inscription';
  href: string; // /{siteId}/path, resolved by the worker's link rewriter
  text: string;
}

/**
 * Which live Esplora-style chains know `q` (address, txid, block hash or inscription id). Each check
 * is bounded to a few seconds; unknown or failed lookups are left out. Heights are not checked: every
 * chain has most heights.
 */
export async function esploraSearchHits(q: string, ctx?: Ctx, timeoutMs = 5000): Promise<EsploraHit[]> {
  const s = q.trim();
  if (!s) return [];
  const within = <T,>(p: Promise<T>) => Promise.race([p, new Promise<T>((_, r) => setTimeout(() => r(new Error('timeout')), timeoutMs))]);
  const hits: EsploraHit[] = [];
  await Promise.all(
    LIVE_IDS.map(async (id) => {
      const c = CHAINS[id]!;
      const src = sourceFor(c, ctx);
      const name = SITES[id].chain;
      try {
        const lower = s.toLowerCase();
        if (c.insc && INSC_ID.test(lower)) {
          await within(inscriptionInfo(c.insc, lower, ctx));
          hits.push({ site: id, kind: 'inscription', href: `/${id}/inscription/${lower}`, text: `${name} inscription ${lower.slice(0, 12)}…` });
        } else if (HEX64.test(s)) {
          const kind = await within(findHash(src, lower));
          if (kind) hits.push({ site: id, kind, href: `/${id}/${kind}/${lower}`, text: `${name} ${kind === 'tx' ? 'transaction' : 'block'} ${lower.slice(0, 16)}…` });
        } else if (await addressKind(s, c)) {
          // Version bytes overlap between chains (D is Dingocoin, Dogecoin and Bellscoin P2SH): ask the chain.
          const a = await within(src.address(c.hrp && lower.startsWith(c.hrp + '1') ? lower : s));
          if (a.txCount + a.pendingTxs > 0) hits.push({ site: id, kind: 'address', href: `/${id}/address/${a.address}`, text: `${name} address ${shortAddr(a.address)}` });
        }
      } catch {
        // not on this chain, or the source is down
      }
    }),
  );
  return hits.sort((a, b) => LIVE_IDS.indexOf(a.site) - LIVE_IDS.indexOf(b.site));
}

const shortAddr = (a: string) => (a.length > 20 ? `${a.slice(0, 10)}…${a.slice(-6)}` : a);
