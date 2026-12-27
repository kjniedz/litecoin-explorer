// Per-chain settings for the explorers in src/esplora. Bellscoin and Pepecoin read Nintondo's public
// Esplora APIs; Dingocoin reads the REST API of the official Dingocoin explorer (explorer.dingocoin.com),
// mapped onto the same shapes in source.ts.
import type { SiteId } from '../lib/sites';

export interface InscConf {
  search: string; // Nintondo inscription search host
  content: string; // Nintondo content host (/content/:id, /preview/:id)
}

export interface ChainConf {
  id: SiteId;
  kind: 'esplora' | 'dingo';
  /** API bases in order; later ones are fallbacks when the first is down. */
  bases: string[];
  name: string; // Bellscoin
  ticker: string; // BELLS
  p2pkh: number; // base58 version bytes
  p2sh: number;
  hrp?: string; // bech32 human readable part, when the chain has segwit
  insc?: InscConf;
  blockSeconds: number;
  title: string; // home page SEO title
  description: string;
  /** Footer data credit (plain text). */
  sources: string;
  /** About page credit: [name, url] pairs. */
  credits: [string, string][];
  sample: { address: string };
}

export const CHAINS: Partial<Record<SiteId, ChainConf>> = {
  bells: {
    id: 'bells',
    kind: 'esplora',
    bases: ['https://bells-mainnet-api.nintondo.io', 'https://bells.quark.blue/api'],
    name: 'Bellscoin',
    ticker: 'BELLS',
    p2pkh: 25, // B...
    p2sh: 30, // D...
    hrp: 'bel',
    insc: { search: 'https://bells-mainnet-search.nintondo.io', content: 'https://bells-mainnet-content.nintondo.io' },
    blockSeconds: 60,
    title: 'Bellscoin Explorer: BELLS blocks, addresses and inscriptions',
    description: 'Free Bellscoin block explorer: BELLS address balances and history, transactions, blocks, inscriptions by owner and a free JSON API.',
    sources: 'Nintondo public Esplora and inscription APIs (bells.quark.blue as a fallback)',
    credits: [
      ['Nintondo', 'https://nintondo.io/'],
      ['bells.quark.blue', 'https://bells.quark.blue/'],
    ],
    sample: { address: 'BN4ha46SLeH3Wqxt87P7i8hPBWHG1ZbuZg' },
  },
  pep: {
    id: 'pep',
    kind: 'esplora',
    bases: ['https://pepe-mainnet-api.nintondo.io'],
    name: 'Pepecoin',
    ticker: 'PEP',
    p2pkh: 56, // P...
    p2sh: 22, // 9... or A...
    insc: { search: 'https://pepe-mainnet-search.nintondo.io', content: 'https://pepe-mainnet-content.nintondo.io' },
    blockSeconds: 60,
    title: 'Pepecoin Explorer: PEP blocks, addresses and inscriptions',
    description: 'Free Pepecoin block explorer: PEP address balances and history, transactions, blocks, inscriptions and a free JSON API.',
    sources: 'Nintondo public Esplora and inscription APIs',
    credits: [['Nintondo', 'https://nintondo.io/']],
    sample: { address: 'PnwWuuRmEVMWCQtbm3oyj2sRicMeer8mMp' },
  },
  dingo: {
    id: 'dingo',
    kind: 'dingo',
    bases: ['https://explorer.dingocoin.com/api'],
    name: 'Dingocoin',
    ticker: 'DINGO',
    p2pkh: 30, // D... (same version byte as Dogecoin, so a D address can belong to either chain)
    p2sh: 22, // 9... or A...
    blockSeconds: 60,
    title: 'Dingocoin Explorer: DINGO blocks, addresses and transactions',
    description: 'Free Dingocoin block explorer: DINGO address balances and history, transactions, blocks and a free JSON API.',
    sources: 'the public API of the Dingocoin Explorer (explorer.dingocoin.com)',
    credits: [['Dingocoin Explorer', 'https://explorer.dingocoin.com/']],
    sample: { address: 'DMbTqcxm81Yrrfq972xh4fNdJbhbMhyYYy' },
  },
};

export const LIVE_IDS = Object.keys(CHAINS) as SiteId[];
