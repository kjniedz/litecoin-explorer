// The scanner family. One Worker answers for every domain; the hostname picks the site.
//   scryptscan.com        hub: cross-chain search, merge mining, API, MCP, About
//   litecoinscan.com      Litecoin explorer (per-coin app in index.tsx)
//   dogecoinscan.com      Dogecoin explorer (per-coin app in index.tsx)
//   bellscoinscan.com     Bellscoin explorer
//   pepecoinscan.com      Pepecoin explorer
//   dingocoinscan.com     Dingocoin explorer
//   litvmscan.com         LitVM (Litecoin's smart contract L2), testnet until mainnet
// Inside the code, links between sites are written as /{siteId}/path and resolved to the right
// origin by the response rewriter in worker.tsx (see absUrl below).

export type SiteId = 'hub' | 'ltc' | 'doge' | 'bells' | 'pep' | 'dingo' | 'litvm';

export interface Site {
  id: SiteId;
  host: string; // canonical hostname
  name: string; // LitecoinScan
  word: string; // wordmark prefix ("Litecoin" + "Scan")
  chain: string; // Litecoin
  ticker: string; // LTC
  accent: string;
  accent2: string;
  /** Who we are not affiliated with, for the footer and About notice. */
  owners: string;
  tagline: string;
}

export const SITES: Record<SiteId, Site> = {
  hub: {
    id: 'hub',
    host: 'scryptscan.com',
    name: 'ScryptScan',
    word: 'Scrypt',
    chain: 'Scrypt chains',
    ticker: '',
    accent: '#345d9d',
    accent2: '#4a7bd0',
    owners: 'the Litecoin Foundation, the Litecoin Project, the Dogecoin Foundation, the Dogecoin Project, the Bellscoin, Pepecoin or Dingocoin projects, LitVM, or any wallet or mining pool',
    tagline: 'Explorers, rich lists and address labels for Litecoin and the merge-mined Scrypt chains.',
  },
  ltc: {
    id: 'ltc',
    host: 'litecoinscan.com',
    name: 'LitecoinScan',
    word: 'Litecoin',
    chain: 'Litecoin',
    ticker: 'LTC',
    accent: '#345d9d',
    accent2: '#4a7bd0',
    owners: 'the Litecoin Foundation or the Litecoin Project',
    tagline: 'Litecoin block explorer, rich list, whale alerts and address labels.',
  },
  doge: {
    id: 'doge',
    host: 'dogecoinscan.com',
    name: 'DogecoinScan',
    word: 'Dogecoin',
    chain: 'Dogecoin',
    ticker: 'DOGE',
    accent: '#9a7a1c',
    accent2: '#c2a03a',
    owners: 'the Dogecoin Foundation or the Dogecoin Project',
    tagline: 'Dogecoin block explorer, rich list, whale alerts and address labels.',
  },
  bells: {
    id: 'bells',
    host: 'bellscoinscan.com',
    name: 'BellscoinScan',
    word: 'Bellscoin',
    chain: 'Bellscoin',
    ticker: 'BELLS',
    accent: '#b0452c',
    accent2: '#d0613f',
    owners: 'the Bellscoin project, Nintondo or any Bells wallet',
    tagline: 'Bellscoin block explorer, addresses, inscriptions and merge-mining data.',
  },
  pep: {
    id: 'pep',
    host: 'pepecoinscan.com',
    name: 'PepecoinScan',
    word: 'Pepecoin',
    chain: 'Pepecoin',
    ticker: 'PEP',
    accent: '#24783a',
    accent2: '#45a85d',
    owners: 'the Pepecoin project or any Pepecoin wallet',
    tagline: 'Pepecoin block explorer, addresses and merge-mining data.',
  },
  dingo: {
    id: 'dingo',
    host: 'dingocoinscan.com',
    name: 'DingocoinScan',
    word: 'Dingocoin',
    chain: 'Dingocoin',
    ticker: 'DINGO',
    accent: '#0b7480',
    accent2: '#119fae',
    owners: 'the Dingocoin project or any Dingocoin wallet',
    tagline: 'Dingocoin block explorer, addresses and merge-mining data.',
  },
  litvm: {
    id: 'litvm',
    host: 'litvmscan.com',
    name: 'LitVMScan',
    word: 'LitVM',
    chain: 'LitVM',
    ticker: 'zkLTC',
    accent: '#5a4fcf',
    accent2: '#7b70e6',
    owners: 'LitVM, the Litecoin Foundation, the Litecoin Project, Zeeve, Succinct or any LitVM bridge',
    tagline: 'Explorer for LitVM, the smart contract layer 2 for Litecoin.',
  },
};

export const SITE_IDS = Object.keys(SITES) as SiteId[];
/** Sites with their own domain (everything but the hub). */
export const CHAIN_SITE_IDS = SITE_IDS.filter((s) => s !== 'hub');

export const origin = (id: SiteId) => `https://${SITES[id].host}`;

/**
 * The site for a request hostname: the canonical host, its www, or "{label}.localhost" in local dev
 * (litecoinscan.localhost:8811 is LitecoinScan). Plain localhost is the hub. Unknown hosts: null.
 */
export function siteForHost(hostname: string): { site: Site; canonical: boolean } | null {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1') return { site: SITES.hub, canonical: true };
  // Design preview Workers: scryptscan-preview.<account>.workers.dev is the hub, litecoinscan-preview the LTC site.
  const pv = h.match(/^([a-z]+)-preview\./);
  if (pv) {
    const id = SITE_IDS.find((x) => SITES[x].host.split('.')[0] === pv[1]);
    if (id) return { site: SITES[id], canonical: true };
  }
  for (const id of SITE_IDS) {
    const s = SITES[id];
    if (h === s.host) return { site: s, canonical: true };
    if (h === `www.${s.host}`) return { site: s, canonical: false };
    if (h === `${s.host.split('.')[0]}.localhost`) return { site: s, canonical: true };
  }
  return null;
}

/** Origin to use when linking to site `id` from a page served on `hostname` (keeps local dev local). */
export function originFrom(id: SiteId, hostname: string, port = ''): string {
  const h = hostname.toLowerCase();
  const pv = h.match(/^[a-z]+-preview\.(.+)$/);
  if (pv && (id === 'hub' || id === 'ltc')) return `https://${SITES[id].host.split('.')[0]}-preview.${pv[1]}`;
  if (h === 'localhost' || h === '127.0.0.1' || h.endsWith('.localhost')) {
    const label = SITES[id].host.split('.')[0];
    return `http://${id === 'hub' ? 'localhost' : `${label}.localhost`}${port ? `:${port}` : ''}`;
  }
  return origin(id);
}

/** First path segment as a chain site id ("/ltc/rich-list" -> ltc). */
export function siteOfPath(path: string): SiteId | null {
  const first = path.slice(1).split(/[/?#]/)[0];
  return (CHAIN_SITE_IDS as string[]).includes(first) ? (first as SiteId) : null;
}

/** "/ltc/rich-list" -> "https://litecoinscan.com/rich-list"; other paths join `base`. */
export function absUrl(path: string, base: string): string {
  if (!path.startsWith('/') || path.startsWith('//')) return path;
  const id = siteOfPath(path);
  if (!id) return base.replace(/\/$/, '') + path;
  return origin(id) + (path.slice(id.length + 1) || '/');
}
