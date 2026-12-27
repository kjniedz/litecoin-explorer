// Watch list in localStorage. Only public data is ever stored here: addresses, public extended
// keys and derivation paths. No seed phrase, passphrase or private key is written anywhere.

import { addrSummary, pool, type AddrSummary } from './api';
import { CHAINS, type ChainId } from './chains';
import { deriveAt, type Branch } from './derive';

export interface AddrEntry {
  address: string;
  path?: string;
  branch: number; // -1 for pasted addresses
  index: number;
  used?: boolean;
}

export interface Account {
  id: string;
  chain: ChainId;
  label: string;
  kind: 'address' | 'xpub' | 'seed';
  branches: Branch[];
  addrs: AddrEntry[];
  gap: number;
  created: number;
  scanned?: number;
}

interface State {
  v: 1;
  accounts: Account[];
}

const KEY = 'ssw:v1';
const SUM_KEY = 'ssw:sums';

export function load(): State {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && s.v === 1 && Array.isArray(s.accounts)) return s;
  } catch {
    /* fall through */
  }
  return { v: 1, accounts: [] };
}

export const state = load();

export function save() {
  localStorage.setItem(KEY, JSON.stringify(state));
}

export function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export function findAccount(id: string) {
  return state.accounts.find((a) => a.id === id);
}

export function addAccount(a: Account) {
  state.accounts.push(a);
  save();
}

export function removeAccount(id: string) {
  state.accounts = state.accounts.filter((a) => a.id !== id);
  save();
}

/** True if this address is already watched on this chain. */
export function watching(chain: ChainId, address: string) {
  return state.accounts.some((a) => a.chain === chain && a.addrs.some((x) => x.address === address));
}

// ---------- last known summaries, so the portfolio paints instantly on open ----------

let sums: Record<string, AddrSummary> = {};
try {
  sums = JSON.parse(localStorage.getItem(SUM_KEY) || '{}');
} catch {
  sums = {};
}

export function lastSum(chain: ChainId, a: string): AddrSummary | undefined {
  return sums[`${chain}:${a}`];
}

let sumTimer = 0;
export function putSum(chain: ChainId, a: string, s: AddrSummary) {
  sums[`${chain}:${a}`] = s;
  clearTimeout(sumTimer);
  sumTimer = window.setTimeout(() => {
    // keep only watched addresses
    const keep: Record<string, AddrSummary> = {};
    for (const acc of state.accounts) for (const x of acc.addrs) {
      const k = `${acc.chain}:${x.address}`;
      if (sums[k]) keep[k] = sums[k];
    }
    sums = keep;
    localStorage.setItem(SUM_KEY, JSON.stringify(sums));
  }, 300);
}

export async function summary(chain: ChainId, a: string, force = false): Promise<AddrSummary> {
  const s = await addrSummary(CHAINS[chain], a, force);
  putSum(chain, a, s);
  return s;
}

// ---------- gap limit scanning ----------

export interface ScanProgress {
  (msg: string): void;
}

/**
 * Walk each branch until `gap` addresses in a row have no history. Keeps every used address,
 * plus the first unused receive address of each branch (for the Receive screen).
 */
export async function scanBranches(chain: ChainId, branches: Branch[], gap: number, progress?: ScanProgress, force = false): Promise<AddrEntry[]> {
  const c = CHAINS[chain];
  const out: AddrEntry[] = [];
  let checked = 0;
  for (let bi = 0; bi < branches.length; bi++) {
    const b = branches[bi];
    const g = b.change ? Math.min(gap, 10) : gap;
    let i = b.includeSelf ? -1 : 0;
    let misses = 0;
    let firstUnused: AddrEntry | null = null;
    while (misses < g) {
      const batch: AddrEntry[] = [];
      for (let k = 0; k < Math.min(5, g - misses); k++, i++) {
        const d = deriveAt(b, bi, i, c);
        batch.push({ address: d.address, path: d.path, branch: bi, index: d.index });
      }
      const res = await pool(batch, 5, (x) => summary(chain, x.address, force));
      checked += batch.length;
      progress?.(`Checked ${checked} addresses on ${b.path} (${b.enc})`);
      for (let k = 0; k < batch.length; k++) {
        if (res[k].txCount > 0) {
          batch[k].used = true;
          out.push(batch[k]);
          misses = 0;
          firstUnused = null;
        } else {
          misses++;
          if (!firstUnused && !b.change) firstUnused = batch[k];
        }
      }
    }
    if (firstUnused) out.push(firstUnused);
  }
  return out;
}

/** Re-scan an HD account, keeping its existing entries. */
export async function rescan(acc: Account, progress?: ScanProgress) {
  if (!acc.branches.length) return;
  const found = await scanBranches(acc.chain, acc.branches, acc.gap, progress, true);
  acc.addrs = found;
  acc.scanned = Date.now();
  save();
}

/** Next address to hand out for receiving: first unused receive address, else the first address. */
export function receiveAddress(acc: Account): AddrEntry {
  const recv = acc.addrs.filter((x) => x.branch < 0 || !acc.branches[x.branch]?.change);
  return recv.find((x) => !x.used && !lastSum(acc.chain, x.address)?.txCount) ?? recv[0] ?? acc.addrs[0];
}
