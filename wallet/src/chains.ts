// Chain parameters for the four wallet chains. Version bytes checked against each chain's
// chainparams.cpp (Litecoin, Dogecoin, BellsChain/bellscoin, pepecoinppc/pepecoin) and SLIP-44.

export type ChainId = 'ltc' | 'doge' | 'bells' | 'pep';
export type Enc = 'p2pkh' | 'p2sh-p2wpkh' | 'p2wpkh' | 'p2tr';

export interface Chain {
  id: ChainId;
  name: string;
  ticker: string;
  decimals: number;
  p2pkh: number;
  p2sh: number[]; // first entry is the current one (Litecoin still accepts legacy version 5 "3" addresses)
  hrp?: string; // bech32 prefix, chains without segwit have none
  taproot: boolean;
  coinType: number; // SLIP-44
  api: string; // Esplora compatible REST base
  nintondo: boolean; // api has /address/:a/stats with inscription counts and /location/:id
  search?: string; // inscription search (Nintondo)
  content?: string; // inscription previews (Nintondo)
  explorer: string;
  gecko: string; // CoinGecko id
  color: string;
}

export const CHAINS: Record<ChainId, Chain> = {
  ltc: {
    id: 'ltc',
    name: 'Litecoin',
    ticker: 'LTC',
    decimals: 8,
    p2pkh: 48,
    p2sh: [50, 5],
    hrp: 'ltc',
    taproot: true,
    coinType: 2,
    api: 'https://litecoinspace.org/api',
    nintondo: false,
    explorer: 'https://litecoinscan.com',
    gecko: 'litecoin',
    color: '#345d9d',
  },
  doge: {
    id: 'doge',
    name: 'Dogecoin',
    ticker: 'DOGE',
    decimals: 8,
    p2pkh: 30,
    p2sh: [22],
    taproot: false,
    coinType: 3,
    api: 'https://doge-mainnet-api.nintondo.io',
    nintondo: true,
    search: 'https://doge-mainnet-search.nintondo.io/pub',
    content: 'https://doge-mainnet-content.nintondo.io',
    explorer: 'https://dogecoinscan.com',
    gecko: 'dogecoin',
    color: '#b8962e',
  },
  bells: {
    id: 'bells',
    name: 'Bellscoin',
    ticker: 'BELLS',
    decimals: 8,
    p2pkh: 25,
    p2sh: [30],
    hrp: 'bel',
    taproot: true,
    coinType: 762,
    api: 'https://bells-mainnet-api.nintondo.io',
    nintondo: true,
    search: 'https://bells-mainnet-search.nintondo.io/pub',
    content: 'https://bells-mainnet-content.nintondo.io',
    explorer: 'https://bellscoinscan.com',
    gecko: 'bellscoin',
    color: '#d0613f',
  },
  pep: {
    id: 'pep',
    name: 'Pepecoin',
    ticker: 'PEP',
    decimals: 8,
    p2pkh: 56,
    p2sh: [22],
    taproot: false,
    coinType: 3434,
    api: 'https://pepe-mainnet-api.nintondo.io',
    nintondo: true,
    search: 'https://pepe-mainnet-search.nintondo.io/pub',
    content: 'https://pepe-mainnet-content.nintondo.io',
    explorer: 'https://pepecoinscan.com',
    gecko: 'pepecoin-network',
    color: '#45a85d',
  },
};

export const CHAIN_IDS: ChainId[] = ['ltc', 'doge', 'bells', 'pep'];

export const ENC_LABEL: Record<Enc, string> = {
  p2pkh: 'Legacy (P2PKH)',
  'p2sh-p2wpkh': 'Nested SegWit (P2SH-P2WPKH)',
  p2wpkh: 'Native SegWit (P2WPKH)',
  p2tr: 'Taproot (P2TR)',
};

export function encsFor(c: Chain): Enc[] {
  if (!c.hrp) return ['p2pkh'];
  return c.taproot ? ['p2pkh', 'p2sh-p2wpkh', 'p2wpkh', 'p2tr'] : ['p2pkh', 'p2sh-p2wpkh', 'p2wpkh'];
}
