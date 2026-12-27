// ScryptScan Wallet, phase 1: a view-only portfolio for Litecoin, Dogecoin, Bellscoin and Pepecoin.

import qrcode from 'qrcode-generator';
import {
  addrTxs,
  addrUtxos,
  cachedPrices,
  inscriptionInfo,
  inscriptionLocation,
  inscriptions,
  pool,
  previewUrl,
  prices,
  type InscriptionItem,
  type Price,
  type Tx,
} from './api';
import { CHAINS, CHAIN_IDS, ENC_LABEL, encsFor, type ChainId, type Enc } from './chains';
import { branchesFromXpub, deriveFromSeed, detectAddress, isValidMnemonic, parseXpub, SEED_PRESETS, type Branch } from './derive';
import { append, clear, copy, h, icon, ICONS, toast, type Kid } from './dom';
import {
  addAccount,
  findAccount,
  lastSum,
  newId,
  receiveAddress,
  removeAccount,
  rescan,
  save,
  scanBranches,
  state,
  summary,
  watching,
  type Account,
  type AddrEntry,
} from './store';

const app = document.getElementById('app')!;
let priceData: Partial<Record<ChainId, Price>> = cachedPrices()?.data ?? {};
let refreshing = false;
let lastRefresh = 0;

// ---------- formatting ----------

function fmtCoin(sats: number, chain: ChainId, max = 8): string {
  const v = sats / 10 ** CHAINS[chain].decimals;
  const digits = Math.abs(v) >= 1000 ? 2 : Math.abs(v) >= 1 ? 4 : max;
  return v.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

function fmtUsd(v: number | null | undefined): string {
  if (v == null || !isFinite(v)) return '-';
  const digits = Math.abs(v) < 1 && v !== 0 ? 4 : 2;
  return v.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: digits });
}

function fmtPrice(v: number): string {
  if (v >= 1) return fmtUsd(v);
  const d = Math.max(2, -Math.floor(Math.log10(v)) + 3);
  return '$' + v.toFixed(Math.min(d, 10));
}

const usd = (sats: number, chain: ChainId) => {
  const p = priceData[chain]?.usd;
  return p == null ? null : (sats / 1e8) * p;
};

function short(a: string, n = 8) {
  return a.length <= n * 2 + 3 ? a : `${a.slice(0, n)}...${a.slice(-n)}`;
}

function ago(ts?: number) {
  if (!ts) return 'pending';
  const s = Math.floor(Date.now() / 1000 - ts);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`;
  return new Date(ts * 1000).toLocaleDateString();
}

const txUrl = (chain: ChainId, txid: string) => `${CHAINS[chain].explorer}/tx/${txid}`;
const addrUrl = (chain: ChainId, a: string) => `${CHAINS[chain].explorer}/address/${a}`;

function ext(href: string, ...kids: Kid[]) {
  return h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, ...kids);
}

function extRow(href: string, cls: string, ...kids: Kid[]) {
  return h('a', { href, class: cls, target: '_blank', rel: 'noopener noreferrer' }, ...kids);
}

// ---------- balances ----------

function accountBalance(acc: Account) {
  let confirmed = 0;
  let pending = 0;
  let inscribed = 0;
  let insValue = 0;
  let known = false;
  for (const x of acc.addrs) {
    const s = lastSum(acc.chain, x.address);
    if (!s) continue;
    known = true;
    confirmed += s.confirmed;
    pending += s.unconfirmed;
    inscribed += s.inscribedCount ?? 0;
    insValue += s.inscribedValue ?? 0;
  }
  return { confirmed, pending, total: confirmed + pending, inscribed, insValue, known };
}

function chainTotals() {
  const out: Partial<Record<ChainId, number>> = {};
  for (const acc of state.accounts) out[acc.chain] = (out[acc.chain] ?? 0) + accountBalance(acc).total;
  return out;
}

const usedAddrs = (acc: Account) => acc.addrs.filter((x) => x.used || (lastSum(acc.chain, x.address)?.txCount ?? 0) > 0);

async function refreshAll(force = true) {
  if (refreshing) return;
  refreshing = true;
  document.body.classList.add('busy');
  try {
    const jobs: [Account, AddrEntry][] = [];
    for (const acc of state.accounts) for (const x of acc.addrs) jobs.push([acc, x]);
    const pricesP = prices(force).then((p) => (priceData = p));
    const grow: Account[] = [];
    await pool(jobs, 6, async ([acc, x]) => {
      try {
        const s = await summary(acc.chain, x.address, force);
        if (s.txCount > 0 && !x.used) {
          x.used = true;
          if (acc.branches.length && !grow.includes(acc)) grow.push(acc);
        }
      } catch {
        /* keep the last known value */
      }
    });
    await pricesP;
    save();
    // a receive address got used: extend the gap scan in the background
    for (const acc of grow) rescan(acc).then(() => route()).catch(() => {});
    lastRefresh = Date.now();
  } finally {
    refreshing = false;
    document.body.classList.remove('busy');
  }
}

// ---------- shell ----------

function header(title?: string, back?: string) {
  return h(
    'header',
    { class: 'top' },
    h(
      'div',
      { class: 'top-in' },
      back
        ? h('a', { class: 'iconbtn', href: back, 'aria-label': 'Back' }, icon(ICONS.back))
        : h('a', { class: 'brand', href: '#/', 'aria-label': 'ScryptScan Wallet home' }, logo(), h('span', { class: 'wordmark' }, 'Scrypt', h('b', null, 'Scan'), h('small', null, ' Wallet'))),
      title ? h('h1', { class: 'top-title' }, title) : null,
      h(
        'div',
        { class: 'tools' },
        h(
          'button',
          {
            class: 'iconbtn spin-on-busy',
            type: 'button',
            'aria-label': 'Refresh',
            title: 'Refresh',
            onclick: async () => {
              await refreshAll(true);
              route();
            },
          },
          icon(ICONS.refresh),
        ),
        h('button', { class: 'iconbtn', type: 'button', 'aria-label': 'Toggle dark mode', title: 'Toggle dark mode', onclick: toggleTheme }, icon(ICONS.moon)),
        h('a', { class: 'iconbtn', href: '#/settings', 'aria-label': 'Settings', title: 'Settings' }, icon(ICONS.gear)),
      ),
    ),
  );
}

function logo() {
  const img = h('img', { src: '/logo.svg', width: 28, height: 28, alt: '', class: 'logo' });
  return img;
}

function footer() {
  return h(
    'footer',
    { class: 'foot' },
    h('p', { class: 'safe' }, icon(ICONS.shield, 16), ' View-only. Your keys never leave this device.'),
    h(
      'p',
      null,
      'ScryptScan Wallet is independent and not affiliated with the Litecoin, Dogecoin, Bellscoin or Pepecoin projects or with Nintondo.',
    ),
    h(
      'p',
      null,
      'Data: litecoinspace.org (Litecoin), Nintondo public APIs (Dogecoin, Bellscoin, Pepecoin, inscriptions), CoinGecko (prices). ',
      h('a', { href: 'https://scryptscan.com/' }, 'Back to ScryptScan'),
      ' · ',
      ext('https://github.com/kjniedz/litecoin-explorer', 'Source (MIT)'),
    ),
  );
}

function page(title: string | undefined, back: string | undefined, ...body: Kid[]) {
  clear(app, header(title, back), h('main', { class: 'main' }, ...body), footer());
  window.scrollTo(0, 0);
}

function toggleTheme() {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = dark ? 'light' : 'dark';
  try {
    localStorage.setItem('theme', root.dataset.theme);
  } catch {
    /* private mode */
  }
}

function chainDot(chain: ChainId) {
  return h('span', { class: `dot dot-${chain}`, 'aria-hidden': 'true' }, CHAINS[chain].ticker.slice(0, 1));
}

function errorBox(e: unknown) {
  return h('div', { class: 'err' }, (e as Error)?.message || String(e));
}

// ---------- home ----------

function viewHome() {
  if (!state.accounts.length) {
    page(
      undefined,
      undefined,
      h(
        'section',
        { class: 'hero card' },
        h('h1', null, 'A simple view-only wallet for the Scrypt chains'),
        h('p', { class: 'muted' }, 'Watch Litecoin, Dogecoin, Bellscoin and Pepecoin balances, history and Bells inscriptions in one place. Nothing to install, no account, no keys stored.'),
        h('p', { class: 'safe' }, icon(ICONS.shield, 16), ' View-only. Your keys never leave this device.'),
        h(
          'div',
          { class: 'choices' },
          h('a', { class: 'choice', href: '#/add/address' }, h('b', null, 'Paste an address'), h('span', null, 'LTC, DOGE, BELLS or PEP, detected automatically')),
          h('a', { class: 'choice', href: '#/add/xpub' }, h('b', null, 'Extended public key'), h('span', null, 'xpub, ypub, zpub, Ltub, Mtub or dgub, all addresses found for you')),
          h('a', { class: 'choice', href: '#/add/seed' }, h('b', null, 'Seed phrase (view-only)'), h('span', null, 'Derive addresses in this browser, including Nintondo wallets. The seed is never stored')),
        ),
      ),
    );
    return;
  }
  const totals = chainTotals();
  let total = 0;
  let missingPrice = false;
  for (const id of CHAIN_IDS) {
    if (totals[id] == null) continue;
    const u = usd(totals[id]!, id);
    if (u == null) missingPrice = true;
    else total += u;
  }
  const coinRows = CHAIN_IDS.filter((id) => totals[id] != null).map((id) => {
    const p = priceData[id];
    return h(
      'div',
      { class: 'row coin' },
      chainDot(id),
      h('div', { class: 'grow' }, h('div', { class: 'b' }, CHAINS[id].name), h('div', { class: 'muted small' }, p ? fmtPrice(p.usd) : 'price unavailable', p?.change != null ? h('span', { class: p.change >= 0 ? 'pos' : 'neg' }, ` ${p.change >= 0 ? '+' : ''}${p.change.toFixed(2)}%`) : null)),
      h('div', { class: 'r' }, h('div', { class: 'b' }, `${fmtCoin(totals[id]!, id)} ${CHAINS[id].ticker}`), h('div', { class: 'muted small' }, fmtUsd(usd(totals[id]!, id)))),
    );
  });
  const accRows = state.accounts.map((acc) => {
    const b = accountBalance(acc);
    return h(
      'a',
      { class: 'row acc', href: `#/a/${acc.id}` },
      chainDot(acc.chain),
      h('div', { class: 'grow' }, h('div', { class: 'b' }, acc.label), h('div', { class: 'muted small' }, kindLabel(acc), b.inscribed ? ` · ${b.inscribed.toLocaleString()} inscription${b.inscribed === 1 ? '' : 's'}` : '')),
      h('div', { class: 'r' }, h('div', { class: 'b' }, b.known ? `${fmtCoin(b.total, acc.chain)} ${CHAINS[acc.chain].ticker}` : '...'), h('div', { class: 'muted small' }, b.known ? fmtUsd(usd(b.total, acc.chain)) : '')),
    );
  });
  const activity = h('div', { class: 'list' }, h('div', { class: 'muted small pad' }, 'Loading activity...'));
  page(
    undefined,
    undefined,
    h(
      'section',
      { class: 'total card' },
      h('div', { class: 'muted small' }, 'Portfolio value'),
      h('div', { class: 'big' }, fmtUsd(total), missingPrice ? h('span', { class: 'muted small' }, ' (some prices unavailable)') : null),
      h('div', { class: 'safe small' }, icon(ICONS.eye, 14), ' View-only. Your keys never leave this device.'),
      h('div', { class: 'actions' }, h('a', { class: 'btn', href: '#/receive' }, icon(ICONS.qr, 18), ' Receive'), h('a', { class: 'btn ghost', href: '#/add/address' }, icon(ICONS.plus, 18), ' Add')),
    ),
    h('h2', { class: 'sec' }, 'Coins'),
    h('div', { class: 'list card' }, coinRows),
    h('h2', { class: 'sec' }, 'Accounts'),
    h('div', { class: 'list card' }, accRows),
    h('h2', { class: 'sec' }, 'Recent activity'),
    h('div', { class: 'card' }, activity),
  );
  loadActivity(state.accounts, activity, 12);
}

function kindLabel(acc: Account) {
  const n = acc.addrs.filter((x) => x.used).length || acc.addrs.length;
  const what = acc.kind === 'address' ? 'Watched address' : acc.kind === 'xpub' ? 'Extended public key' : 'From seed (view-only)';
  return `${what} · ${n} address${n === 1 ? '' : 'es'}`;
}

// ---------- activity ----------

interface Row {
  chain: ChainId;
  acc: Account;
  tx: Tx;
  delta: number;
}

async function txRows(accs: Account[], maxAddrs = 40): Promise<Row[]> {
  const jobs: { acc: Account; a: string }[] = [];
  for (const acc of accs) for (const x of usedAddrs(acc)) jobs.push({ acc, a: x.address });
  const res = await pool(jobs.slice(0, maxAddrs), 4, async (j) => {
    try {
      return await addrTxs(CHAINS[j.acc.chain], j.a);
    } catch {
      return [] as Tx[];
    }
  });
  const rows = new Map<string, Row>();
  jobs.slice(0, maxAddrs).forEach((j, i) => {
    const mine = new Set(j.acc.addrs.map((x) => x.address));
    for (const tx of res[i]) {
      const key = `${j.acc.id}:${tx.txid}`;
      if (rows.has(key)) continue;
      let delta = 0;
      for (const o of tx.vout) if (o.scriptpubkey_address && mine.has(o.scriptpubkey_address)) delta += o.value;
      for (const v of tx.vin) if (v.prevout?.scriptpubkey_address && mine.has(v.prevout.scriptpubkey_address)) delta -= v.prevout.value;
      rows.set(key, { chain: j.acc.chain, acc: j.acc, tx, delta });
    }
  });
  return [...rows.values()].sort((a, b) => {
    const ta = a.tx.status.confirmed ? a.tx.status.block_time ?? 0 : Infinity;
    const tb = b.tx.status.confirmed ? b.tx.status.block_time ?? 0 : Infinity;
    return tb - ta;
  });
}

async function loadActivity(accs: Account[], into: HTMLElement, limit: number) {
  try {
    const rows = await txRows(accs);
    if (!into.isConnected) return;
    if (!rows.length) return clear(into, h('div', { class: 'muted small pad' }, 'No transactions yet.'));
    clear(
      into,
      rows.slice(0, limit).map((r) =>
        extRow(
          txUrl(r.chain, r.tx.txid),
          'row tx',
          chainDot(r.chain),
          h('div', { class: 'grow' }, h('div', { class: 'b' }, r.delta >= 0 ? 'Received' : 'Sent'), h('div', { class: 'muted small' }, h('span', { class: 'mono' }, short(r.tx.txid, 6)), ' · ', r.tx.status.confirmed ? ago(r.tx.status.block_time) : h('span', { class: 'pending' }, 'Unconfirmed'))),
          h('div', { class: 'r' }, h('div', { class: `b ${r.delta >= 0 ? 'pos' : 'neg'}` }, `${r.delta >= 0 ? '+' : ''}${fmtCoin(r.delta, r.chain)} ${CHAINS[r.chain].ticker}`), h('div', { class: 'muted small' }, fmtUsd(usd(Math.abs(r.delta), r.chain)))),
        ),
      ),
    );
  } catch (e) {
    clear(into, errorBox(e));
  }
}

// ---------- account ----------

function viewAccount(id: string, tab: string) {
  const acc = findAccount(id);
  if (!acc) return (location.hash = '#/');
  const c = CHAINS[acc.chain];
  const b = accountBalance(acc);
  const tabs: [string, string][] = [['activity', 'Activity'], ['addresses', 'Addresses'], ['utxos', 'UTXOs']];
  if (c.search) tabs.push(['inscriptions', 'Inscriptions']);
  if (!tabs.some(([t]) => t === tab)) tab = 'activity';
  const body = h('div', { class: 'card' });
  page(
    acc.label,
    '#/',
    h(
      'section',
      { class: 'total card' },
      h('div', { class: 'muted small' }, chainDot(acc.chain), ` ${c.name} · ${kindLabel(acc)}`),
      h('div', { class: 'big' }, `${fmtCoin(b.total, acc.chain)} ${c.ticker}`),
      h('div', { class: 'muted' }, fmtUsd(usd(b.total, acc.chain)), b.pending ? ` · ${b.pending > 0 ? '+' : ''}${fmtCoin(b.pending, acc.chain)} unconfirmed` : ''),
      b.inscribed ? h('div', { class: 'small prot' }, icon(ICONS.shield, 14), ` ${b.inscribed.toLocaleString()} inscription${b.inscribed === 1 ? '' : 's'} holding ${fmtCoin(b.insValue, acc.chain)} ${c.ticker} (protected, never spent as fees)`) : null,
      h('div', { class: 'actions' }, h('a', { class: 'btn', href: `#/receive/${acc.id}` }, icon(ICONS.qr, 18), ' Receive'), h('button', { class: 'btn ghost', type: 'button', disabled: true, title: 'Sending arrives in phase 2' }, 'Send (soon)')),
    ),
    h('nav', { class: 'tabs', role: 'tablist' }, tabs.map(([t, l]) => h('a', { href: `#/a/${acc.id}/${t}`, class: t === tab ? 'on' : '', role: 'tab', 'aria-selected': String(t === tab) }, l))),
    body,
    accountTools(acc),
  );
  if (tab === 'activity') {
    const into = h('div', { class: 'list' }, h('div', { class: 'muted small pad' }, 'Loading...'));
    append(body, [into]);
    loadActivity([acc], into, 50);
  } else if (tab === 'addresses') renderAddresses(acc, body);
  else if (tab === 'utxos') renderUtxos(acc, body);
  else renderInscriptions(acc, body);
}

function accountTools(acc: Account) {
  const status = h('div', { class: 'muted small' });
  return h(
    'section',
    { class: 'tools-row' },
    h(
      'button',
      {
        class: 'btn ghost small',
        type: 'button',
        onclick: () => {
          const v = prompt('Account name', acc.label);
          if (v && v.trim()) {
            acc.label = v.trim().slice(0, 60);
            save();
            route();
          }
        },
      },
      'Rename',
    ),
    acc.branches.length
      ? h(
          'button',
          {
            class: 'btn ghost small',
            type: 'button',
            onclick: async (e: Event) => {
              (e.currentTarget as HTMLButtonElement).disabled = true;
              try {
                await rescan(acc, (m) => (status.textContent = m));
                toast('Rescan complete');
                route();
              } catch (err) {
                status.textContent = (err as Error).message;
              }
            },
          },
          'Rescan addresses',
        )
      : null,
    h(
      'button',
      {
        class: 'btn danger small',
        type: 'button',
        onclick: () => {
          if (confirm(`Stop watching "${acc.label}"? This only removes it from this device.`)) {
            removeAccount(acc.id);
            location.hash = '#/';
          }
        },
      },
      icon(ICONS.trash, 16),
      ' Remove',
    ),
    status,
  );
}

function renderAddresses(acc: Account, body: HTMLElement) {
  const c = CHAINS[acc.chain];
  const rows = acc.addrs.map((x) => {
    const s = lastSum(acc.chain, x.address);
    const br = x.branch >= 0 ? acc.branches[x.branch] : null;
    return h(
      'div',
      { class: 'row addr' },
      h(
        'div',
        { class: 'grow minw' },
        h('div', { class: 'mono break' }, x.address),
        h('div', { class: 'muted small' }, x.path ?? 'Pasted address', br ? ` · ${ENC_LABEL[br.enc]}` : '', br?.change ? ' · change' : '', s ? ` · ${s.txCount} tx` : '', !x.used && !s?.txCount ? ' · unused' : ''),
      ),
      h('div', { class: 'r' }, h('div', { class: 'b' }, s ? `${fmtCoin(s.confirmed + s.unconfirmed, acc.chain)} ${c.ticker}` : '...'), h('div', { class: 'linkrow' }, h('button', { class: 'link', type: 'button', onclick: () => copy(x.address) }, 'Copy'), ext(addrUrl(acc.chain, x.address), 'Explorer'))),
    );
  });
  append(body, [h('div', { class: 'list' }, rows)]);
  if (acc.branches.length) {
    append(body, [h('p', { class: 'muted small pad' }, `Scanned with a gap limit of ${acc.gap}. Only used addresses and the next unused receive address are listed.`)]);
  }
}

async function renderUtxos(acc: Account, body: HTMLElement) {
  const c = CHAINS[acc.chain];
  const wrap = h('div', { class: 'list' }, h('div', { class: 'muted small pad' }, 'Loading UTXOs...'));
  append(body, [wrap]);
  try {
    const addrs = usedAddrs(acc);
    const utxoLists = await pool(addrs, 4, (x) => addrUtxos(c, x.address).catch(() => []));
    // Inscription locations: these outputs must never be spent as plain coins.
    const protectedMap = new Map<string, { id: string; number: number; value: number; address: string }[]>();
    if (c.search) {
      for (const x of addrs) {
        const s = lastSum(acc.chain, x.address);
        if (!s?.inscribedCount) continue;
        const page1 = await inscriptions(c, x.address, 1).catch(() => null);
        const items = page1?.inscriptions ?? [];
        const locs = await pool(items, 4, (it) => inscriptionLocation(c, it.id).catch(() => null));
        locs.forEach((l, i) => {
          if (!l) return;
          const k = `${l.txid}:${l.vout}`;
          const arr = protectedMap.get(k) ?? [];
          arr.push({ id: items[i].id, number: items[i].number, value: l.value, address: x.address });
          protectedMap.set(k, arr);
        });
      }
    }
    const rows: HTMLElement[] = [];
    let spendable = 0;
    utxoLists.forEach((list, i) => {
      for (const u of list) {
        const k = `${u.txid}:${u.vout}`;
        const prot = protectedMap.get(k);
        if (!prot) spendable += u.value;
        const conf = u.status ? u.status.confirmed : u.confirmed !== false;
        rows.push(
          h(
            'div',
            { class: `row utxo${prot ? ' is-prot' : ''}` },
            h('div', { class: 'grow minw' }, ext(txUrl(acc.chain, u.txid), h('span', { class: 'mono small' }, `${short(u.txid, 8)}:${u.vout}`)), h('div', { class: 'muted small mono' }, short(addrs[i].address, 10))),
            h('div', { class: 'r' }, h('div', { class: 'b' }, `${fmtCoin(u.value, acc.chain)} ${c.ticker}`), prot ? h('span', { class: 'tag prot' }, icon(ICONS.shield, 12), ' Protected') : h('span', { class: `tag ${conf ? 'ok' : 'pending'}` }, conf ? 'Spendable' : 'Unconfirmed')),
          ),
        );
      }
    });
    for (const [k, items] of protectedMap) {
      if (utxoLists.some((l) => l.some((u) => `${u.txid}:${u.vout}` === k))) continue;
      const [txid, vout] = k.split(':');
      rows.push(
        h(
          'div',
          { class: 'row utxo is-prot' },
          h('div', { class: 'grow minw' }, ext(txUrl(acc.chain, txid), h('span', { class: 'mono small' }, `${short(txid, 8)}:${vout}`)), h('div', { class: 'muted small' }, items.map((x) => `#${x.number}`).join(', '), ' · ', h('span', { class: 'mono' }, short(items[0].address, 10)))),
          h('div', { class: 'r' }, h('div', { class: 'b' }, `${fmtCoin(items[0].value, acc.chain)} ${c.ticker}`), h('span', { class: 'tag prot' }, icon(ICONS.shield, 12), ' Inscription')),
        ),
      );
    }
    const b = accountBalance(acc);
    clear(
      wrap,
      h(
        'div',
        { class: 'pad small' },
        h('div', null, h('b', null, `${fmtCoin(spendable, acc.chain)} ${c.ticker}`), ' spendable in plain UTXOs.'),
        c.search
          ? h(
              'div',
              { class: 'muted' },
              b.inscribed
                ? `${b.inscribed.toLocaleString()} output${b.inscribed === 1 ? '' : 's'} holding inscriptions (${fmtCoin(b.insValue, acc.chain)} ${c.ticker}) are marked protected. The wallet will never use them as fees or change when sending arrives. Shown below: the first 24 per address.`
                : 'No inscriptions found on these addresses.'
            )
          : h('div', { class: 'muted' }, 'Inscription detection is not available for Litecoin yet. Phase 2 will check every output before spending.'),
      ),
      rows.length ? rows : h('div', { class: 'muted small pad' }, 'No unspent outputs.'),
    );
  } catch (e) {
    clear(wrap, errorBox(e));
  }
}

function renderInscriptions(acc: Account, body: HTMLElement) {
  const c = CHAINS[acc.chain];
  const grid = h('div', { class: 'grid' });
  const more = h('button', { class: 'btn ghost', type: 'button', hidden: true }, 'Load more');
  const note = h('div', { class: 'muted small pad' }, 'Loading inscriptions...');
  append(body, [note, grid, h('div', { class: 'center pad' }, more)]);
  const addrs = usedAddrs(acc);
  const pages = new Map<string, { page: number; pages: number }>();
  let total = 0;
  const load = async () => {
    more.hidden = true;
    const todo = addrs.filter((x) => {
      const p = pages.get(x.address);
      return !p || p.page < p.pages;
    });
    const res = await pool(todo, 3, async (x) => {
      const p = pages.get(x.address);
      const next = (p?.page ?? 0) + 1;
      try {
        const r = await inscriptions(c, x.address, next);
        pages.set(x.address, { page: next, pages: r.pages });
        if (!p) total += r.count;
        return r.inscriptions;
      } catch {
        pages.set(x.address, { page: next, pages: 0 });
        return [] as InscriptionItem[];
      }
    });
    for (const list of res) append(grid, list.map((it) => card(acc, it)));
    note.textContent = total ? `${total.toLocaleString()} inscription${total === 1 ? '' : 's'} on this account. Previews are images rendered by Nintondo; tap one for details.` : 'No inscriptions on this account yet.';
    more.hidden = ![...pages.values()].some((p) => p.page < p.pages);
  };
  more.addEventListener('click', load);
  if (!addrs.length) note.textContent = 'No used addresses yet.';
  else load();
}

function card(acc: Account, it: InscriptionItem) {
  const c = CHAINS[acc.chain];
  return h(
    'button',
    { class: 'ins', type: 'button', onclick: () => openInscription(acc, it) },
    h('img', { src: previewUrl(c, it.id), alt: `Inscription #${it.number}`, loading: 'lazy', referrerpolicy: 'no-referrer', decoding: 'async' }),
    h('span', { class: 'ins-meta' }, h('b', null, `#${it.number.toLocaleString()}`), h('span', null, it.file_type)),
  );
}

async function openInscription(acc: Account, it: InscriptionItem) {
  const c = CHAINS[acc.chain];
  const info = h('dl', { class: 'kv' }, h('dt', null, 'Loading'), h('dd', null, '...'));
  const dlg = h(
    'dialog',
    { class: 'modal' },
    h(
      'div',
      { class: 'modal-in' },
      h('button', { class: 'iconbtn close', type: 'button', 'aria-label': 'Close', onclick: () => dlg.close() }, '×'),
      h('img', { class: 'ins-big', src: previewUrl(c, it.id), alt: `Inscription #${it.number}`, referrerpolicy: 'no-referrer' }),
      h('h3', null, `Inscription #${it.number.toLocaleString()}`),
      h('div', { class: 'mono small break muted' }, it.id),
      info,
    ),
  );
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => e.target === dlg && dlg.close());
  document.body.appendChild(dlg);
  dlg.showModal();
  try {
    const [d, loc] = await Promise.all([inscriptionInfo(c, it.id), inscriptionLocation(c, it.id).catch(() => null)]);
    const rows: [string, Kid][] = [
      ['Type', d.mime ?? d.file_type],
      ['Size', d.file_size != null ? `${d.file_size.toLocaleString()} bytes` : '-'],
      ['Created', d.created ? new Date(d.created * 1000).toLocaleString() : '-'],
      ['Block', d.creation_block != null ? d.creation_block.toLocaleString() : '-'],
    ];
    if (d.protocol?.name) rows.push(['Protocol', `${d.protocol.name}${d.protocol.valid === false ? ' (invalid)' : ''}`]);
    const col = typeof d.collection === 'string' ? d.collection : d.collection?.name;
    if (col) rows.push(['Collection', col]);
    rows.push(['Genesis tx', ext(txUrl(acc.chain, it.id.replace(/i\d+$/, '')), short(it.id.replace(/i\d+$/, ''), 10))]);
    if (loc) {
      rows.push(['Held in', ext(txUrl(acc.chain, loc.txid), `${short(loc.txid, 8)}:${loc.vout}`)]);
      rows.push(['Output value', `${fmtCoin(loc.value, acc.chain)} ${c.ticker}`]);
      rows.push(['Owner', h('span', { class: 'mono small break' }, loc.owner)]);
      rows.push(['Status', h('span', { class: 'tag prot' }, icon(ICONS.shield, 12), ' Protected UTXO')]);
    }
    clear(info, rows.map(([k, v]) => [h('dt', null, k), h('dd', null, v)]));
  } catch (e) {
    clear(info, h('dt', null, 'Error'), h('dd', null, (e as Error).message));
  }
}

// ---------- receive ----------

function viewReceive(id?: string) {
  const accs = state.accounts;
  if (!accs.length) return (location.hash = '#/add/address');
  const acc = (id && findAccount(id)) || accs[0];
  const c = CHAINS[acc.chain];
  const recvList = acc.addrs.filter((x) => x.branch < 0 || !acc.branches[x.branch]?.change);
  let current = receiveAddress(acc);
  const qrBox = h('div', { class: 'qr' });
  const addrText = h('div', { class: 'mono break addr-big' });
  const draw = () => {
    const qr = qrcode(0, 'M');
    qr.addData(current.address);
    qr.make();
    // The SVG is generated locally from a validated address string.
    qrBox.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    addrText.textContent = current.address;
  };
  const accSel = h(
    'select',
    { 'aria-label': 'Account', onchange: (e: Event) => (location.hash = `#/receive/${(e.target as HTMLSelectElement).value}`) },
    accs.map((a) => h('option', { value: a.id, selected: a.id === acc.id }, `${a.label} (${CHAINS[a.chain].ticker})`)),
  );
  const addrSel =
    recvList.length > 1
      ? h(
          'select',
          {
            'aria-label': 'Address',
            onchange: (e: Event) => {
              current = recvList[Number((e.target as HTMLSelectElement).value)];
              draw();
            },
          },
          recvList.map((x, i) => h('option', { value: i, selected: x === current }, `${short(x.address, 8)}${x.path ? ` (${x.path})` : ''}${x.used || lastSum(acc.chain, x.address)?.txCount ? ' used' : ' new'}`)),
        )
      : null;
  page(
    'Receive',
    id ? `#/a/${acc.id}` : '#/',
    h(
      'section',
      { class: 'card receive' },
      h('label', { class: 'field' }, h('span', null, 'Account'), accSel),
      addrSel ? h('label', { class: 'field' }, h('span', null, 'Address'), addrSel) : null,
      qrBox,
      addrText,
      h('div', { class: 'actions center' }, h('button', { class: 'btn', type: 'button', onclick: () => copy(current.address) }, icon(ICONS.copy, 18), ' Copy address'), ext(addrUrl(acc.chain, current.address), 'View on explorer')),
      h('p', { class: 'warn small' }, `Send only ${c.name} (${c.ticker}) to this address.`, acc.chain === 'bells' ? ' Bells inscriptions sent here show up in the Inscriptions tab.' : ''),
      acc.kind === 'address' ? null : h('p', { class: 'muted small' }, 'A fresh unused address is picked when one is available. Any listed address can receive.'),
    ),
  );
  draw();
}

// ---------- add ----------

function chainSelect(withAuto: boolean, only?: ChainId[], selected?: string) {
  const ids = only ?? CHAIN_IDS;
  return h(
    'select',
    { name: 'chain' },
    withAuto ? h('option', { value: 'auto' }, 'Auto-detect') : null,
    ids.map((id) => h('option', { value: id, selected: id === selected }, `${CHAINS[id].name} (${CHAINS[id].ticker})`)),
  );
}

function viewAdd(tab: string) {
  const tabs: [string, string][] = [['address', 'Address'], ['xpub', 'Public key'], ['seed', 'Seed phrase']];
  if (!tabs.some(([t]) => t === tab)) tab = 'address';
  const body = tab === 'address' ? addAddressForm() : tab === 'xpub' ? addXpubForm() : addSeedForm();
  page(
    'Add account',
    '#/',
    h('nav', { class: 'tabs', role: 'tablist' }, tabs.map(([t, l]) => h('a', { href: `#/add/${t}`, class: t === tab ? 'on' : '', role: 'tab', 'aria-selected': String(t === tab) }, l))),
    body,
  );
}

function formStatus() {
  return h('div', { class: 'status small', role: 'status', 'aria-live': 'polite' });
}

function addAddressForm() {
  const ta = h('textarea', { rows: 3, placeholder: 'ltc1q... or D... or B... or P...\nOne or more, separated by spaces or new lines', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', required: true });
  const chain = chainSelect(true);
  const label = h('input', { type: 'text', placeholder: 'Optional name', maxlength: 60 });
  const status = formStatus();
  const btn = h('button', { class: 'btn', type: 'submit' }, 'Watch');
  return h(
    'form',
    {
      class: 'card form',
      onsubmit: async (e: Event) => {
        e.preventDefault();
        btn.disabled = true;
        status.textContent = 'Checking...';
        try {
          const parts = ta.value.split(/[\s,;]+/).filter(Boolean);
          if (!parts.length) throw new Error('Paste at least one address');
          const byChain = new Map<ChainId, string[]>();
          for (const p of parts) {
            const d = detectAddress(p);
            let id: ChainId;
            const want = chain.value as ChainId | 'auto';
            if (want !== 'auto') {
              if (!d.chains.includes(want)) throw new Error(`${short(d.address)} is not a ${CHAINS[want].name} address`);
              id = want;
            } else if (d.chains.length === 1) id = d.chains[0];
            else {
              // Shared version byte (D... is Dogecoin P2PKH and Bellscoin P2SH): pick the chain with history.
              status.textContent = `Checking which chain ${short(d.address)} is on...`;
              const s = await Promise.all(d.chains.map((cid) => summary(cid, d.address).catch(() => null)));
              const hit = d.chains.filter((_, i) => (s[i]?.txCount ?? 0) > 0);
              id = hit[0] ?? d.chains[0];
            }
            if (watching(id, d.address)) continue;
            byChain.set(id, [...(byChain.get(id) ?? []), d.address]);
          }
          if (!byChain.size) throw new Error('Already watching those addresses');
          let lastId = '';
          for (const [id, list] of byChain) {
            const acc: Account = {
              id: newId(),
              chain: id,
              label: label.value.trim() || `${CHAINS[id].name}${list.length > 1 ? ` (${list.length})` : ''}`,
              kind: 'address',
              branches: [],
              addrs: [...new Set(list)].map((a) => ({ address: a, branch: -1, index: 0 })),
              gap: 0,
              created: Date.now(),
            };
            await pool(acc.addrs, 4, async (x) => {
              const s = await summary(id, x.address).catch(() => null);
              if (s?.txCount) x.used = true;
            });
            addAccount(acc);
            lastId = acc.id;
          }
          location.hash = byChain.size === 1 ? `#/a/${lastId}` : '#/';
        } catch (err) {
          status.textContent = (err as Error).message;
          status.classList.add('bad');
        } finally {
          btn.disabled = false;
        }
      },
    },
    h('label', { class: 'field' }, h('span', null, 'Address'), ta),
    h('div', { class: 'two' }, h('label', { class: 'field' }, h('span', null, 'Chain'), chain), h('label', { class: 'field' }, h('span', null, 'Name'), label)),
    h('p', { class: 'muted small' }, 'Litecoin L, M, 3 and ltc1 · Dogecoin D, A and 9 · Bellscoin B and bel1 · Pepecoin P. A D address could be Dogecoin or Bellscoin; the chain with history is picked, or choose one above.'),
    status,
    btn,
  );
}

function encSelect(chain: ChainId, selected?: Enc) {
  return h('select', { name: 'enc' }, encsFor(CHAINS[chain]).map((e) => h('option', { value: e, selected: e === selected }, ENC_LABEL[e])));
}

function addXpubForm() {
  const inp = h('textarea', { rows: 3, placeholder: 'xpub..., zpub..., Ltub..., Mtub..., dgub...', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', required: true });
  let chain = chainSelect(false, undefined, 'ltc');
  let enc = encSelect('ltc');
  const encWrap = h('label', { class: 'field' }, h('span', null, 'Address type'), enc);
  const chainWrap = h('label', { class: 'field' }, h('span', null, 'Chain'), chain);
  const label = h('input', { type: 'text', placeholder: 'Optional name', maxlength: 60 });
  const gap = h('input', { type: 'number', min: 5, max: 100, value: 20 });
  const status = formStatus();
  const btn = h('button', { class: 'btn', type: 'submit' }, 'Find addresses');
  const sync = () => {
    let parsed: ReturnType<typeof parseXpub> | null = null;
    try {
      parsed = inp.value.trim() ? parseXpub(inp.value) : null;
      status.textContent = parsed ? `${parsed.name} at depth ${parsed.depth}${parsed.depth <= 3 ? ', receive and change addresses will be scanned' : ''}` : '';
      status.classList.remove('bad');
    } catch (e) {
      status.textContent = (e as Error).message;
      status.classList.add('bad');
    }
    if (parsed?.chain && chain.value !== parsed.chain) chain.value = parsed.chain;
    const c = chain.value as ChainId;
    const next = encSelect(c, parsed && encsFor(CHAINS[c]).includes(parsed.enc) ? parsed.enc : 'p2pkh');
    enc.replaceWith(next);
    enc = next;
  };
  inp.addEventListener('input', sync);
  chain.addEventListener('change', sync);
  return h(
    'form',
    {
      class: 'card form',
      onsubmit: async (e: Event) => {
        e.preventDefault();
        btn.disabled = true;
        status.classList.remove('bad');
        try {
          const p = parseXpub(inp.value);
          const id = chain.value as ChainId;
          const en = enc.value as Enc;
          const branches = branchesFromXpub(p, en, p.depth <= 3 ? `${p.name} (depth ${p.depth})` : p.name);
          const g = Math.max(5, Math.min(100, Number(gap.value) || 20));
          const addrs = await scanBranches(id, branches, g, (m) => (status.textContent = m));
          const acc: Account = { id: newId(), chain: id, label: label.value.trim() || `${CHAINS[id].name} ${p.name}`, kind: 'xpub', branches, addrs, gap: g, created: Date.now(), scanned: Date.now() };
          addAccount(acc);
          location.hash = `#/a/${acc.id}`;
        } catch (err) {
          status.textContent = (err as Error).message;
          status.classList.add('bad');
        } finally {
          btn.disabled = false;
        }
      },
    },
    h('label', { class: 'field' }, h('span', null, 'Extended public key'), inp),
    h('div', { class: 'two' }, chainWrap, encWrap),
    h('div', { class: 'two' }, h('label', { class: 'field' }, h('span', null, 'Name'), label), h('label', { class: 'field' }, h('span', null, 'Gap limit'), gap)),
    h('p', { class: 'muted small' }, 'A public key can only show balances and addresses, it cannot spend. Bitcoin style xpub/ypub/zpub keys work for any chain: pick the chain and address type they were exported for. Never paste a key that starts with xprv, zprv or Ltpv.'),
    status,
    btn,
  );
}

function addSeedForm() {
  const presetSel = h('select', { name: 'preset' }, SEED_PRESETS.map((p) => h('option', { value: p.id }, p.label)), h('option', { value: 'custom' }, 'Custom derivation path'));
  const presetNote = h('p', { class: 'muted small' });
  const chainWrap = h('label', { class: 'field' }, h('span', null, 'Chain'));
  let chain = h('select');
  const customPath = h('input', { type: 'text', value: "m/44'/2'/0'/0", autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none' });
  const customEncWrap = h('label', { class: 'field' }, h('span', null, 'Address type'));
  let customEnc = encSelect('ltc');
  const customBox = h('div', { class: 'two', hidden: true }, h('label', { class: 'field' }, h('span', null, 'Path to the receive chain (addresses are path/0, path/1, ...)'), customPath), customEncWrap);
  append(customEncWrap, [customEnc]);
  const words = h('textarea', { rows: 3, placeholder: '12 or 24 words', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', 'data-lpignore': 'true', class: 'secret' });
  const pass = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Optional BIP39 passphrase (25th word)', 'data-lpignore': 'true' });
  const passNote = h('span', { class: 'muted small' });
  const ack = h('input', { type: 'checkbox', required: true });
  const status = formStatus();
  const btn = h('button', { class: 'btn', type: 'submit' }, 'Derive view-only addresses');

  const wipe = () => {
    words.value = '';
    pass.value = '';
  };
  const syncPreset = () => {
    const p = SEED_PRESETS.find((x) => x.id === presetSel.value);
    const ids = p ? p.chains : CHAIN_IDS;
    const next = h('select', { name: 'chain' }, ids.length > 1 && p ? h('option', { value: 'all' }, 'All chains listed') : null, ids.map((id) => h('option', { value: id }, `${CHAINS[id].name} (${CHAINS[id].ticker})`)));
    chain.replaceWith(next);
    chain = next;
    if (!chain.isConnected) append(chainWrap, [chain]);
    chain.addEventListener('change', syncEnc);
    presetNote.textContent = p ? p.note : 'Enter the path to the receive chain node. All four chains and address types are supported.';
    customBox.hidden = !!p;
    if (p?.passphrase != null) {
      pass.value = '';
      pass.disabled = true;
      pass.placeholder = `Passphrase "${p.passphrase}" is used automatically`;
    } else {
      pass.disabled = false;
      pass.placeholder = 'Optional BIP39 passphrase (25th word)';
    }
    syncEnc();
  };
  const syncEnc = () => {
    if (presetSel.value !== 'custom') return;
    const next = encSelect(chain.value as ChainId);
    customEnc.replaceWith(next);
    customEnc = next;
  };
  presetSel.addEventListener('change', syncPreset);
  // Wipe the inputs if the user leaves the page without submitting.
  const onHide = () => wipe();
  window.addEventListener('pagehide', onHide, { once: true });
  window.addEventListener('hashchange', onHide, { once: true });

  const form = h(
    'form',
    {
      class: 'card form',
      autocomplete: 'off',
      onsubmit: async (e: Event) => {
        e.preventDefault();
        status.classList.remove('bad');
        const preset = SEED_PRESETS.find((x) => x.id === presetSel.value);
        // Read the secrets once, then clear the inputs immediately.
        let mnemonic = words.value;
        let passphrase = preset?.passphrase ?? pass.value;
        wipe();
        if (!isValidMnemonic(mnemonic)) {
          mnemonic = '';
          passphrase = '';
          status.textContent = 'That is not a valid BIP39 English seed phrase. Check the words and their order. The field was cleared for safety.';
          status.classList.add('bad');
          return;
        }
        btn.disabled = true;
        try {
          const ids: ChainId[] = chain.value === 'all' ? preset!.chains : [chain.value as ChainId];
          const plan: { id: ChainId; branches: Branch[]; defaultIdx: number }[] = [];
          for (const id of ids) {
            const items = preset ? preset.paths(CHAINS[id]) : [{ path: customPath.value.trim(), enc: customEnc.value as Enc }];
            plan.push({ id, branches: deriveFromSeed({ mnemonic, passphrase, chain: id, items }), defaultIdx: preset?.id === 'nintondo' ? 1 : 0 });
          }
          // Secrets are no longer needed: drop every reference before any network request.
          mnemonic = '';
          passphrase = '';
          let made = 0;
          let lastId = '';
          for (const p of plan) {
            const found = await scanBranches(p.id, p.branches, preset?.id === 'nintondo' ? 5 : 20, (m) => (status.textContent = `${CHAINS[p.id].ticker}: ${m}`));
            const usedBranches = new Set(found.filter((x) => x.used).map((x) => x.branch));
            if (!usedBranches.size && ids.length > 1) continue; // nothing on this chain
            const keep = usedBranches.size ? [...usedBranches].sort((a, b) => a - b) : [p.defaultIdx, ...(p.branches[p.defaultIdx + 1]?.change ? [p.defaultIdx + 1] : [])].filter((i) => p.branches[i]);
            // keep change branches next to used receive branches
            for (const i of [...keep]) if (p.branches[i + 1]?.change && !keep.includes(i + 1)) keep.push(i + 1);
            keep.sort((a, b) => a - b);
            const remap = new Map(keep.map((old, i) => [old, i]));
            const branches = keep.map((i) => p.branches[i]);
            const addrs = found.filter((x) => remap.has(x.branch)).map((x) => ({ ...x, branch: remap.get(x.branch)! }));
            const acc: Account = {
              id: newId(),
              chain: p.id,
              label: `${CHAINS[p.id].name} ${preset?.id === 'nintondo' ? 'Nintondo' : preset ? preset.label.split(' (')[0].replace('Standard ', '').replace('Litecoin ', '') : 'custom'}`,
              kind: 'seed',
              branches,
              addrs,
              gap: preset?.id === 'nintondo' ? 5 : 20,
              created: Date.now(),
              scanned: Date.now(),
            };
            addAccount(acc);
            made++;
            lastId = acc.id;
          }
          if (!made) {
            status.textContent = 'No history found on any of those chains. Nothing was saved. Try another preset, or pick a single chain to add it anyway.';
            return;
          }
          toast('Seed phrase discarded. Only public keys were saved.');
          location.hash = made === 1 ? `#/a/${lastId}` : '#/';
        } catch (err) {
          mnemonic = '';
          passphrase = '';
          status.textContent = (err as Error).message;
          status.classList.add('bad');
        } finally {
          btn.disabled = false;
        }
      },
    },
    h(
      'div',
      { class: 'danger-box' },
      h('b', null, 'Read this first.'),
      ' Your seed phrase controls your coins. Anyone who sees it can take them. Only continue on your own device, with no one watching and no screen recording. ScryptScan Wallet derives your public keys right here in your browser, keeps only the resulting addresses and public keys, and then discards the seed. The seed is never saved, never sent over the network and the field is cleared the moment you press the button. If you can, paste an extended public key instead.',
    ),
    h('label', { class: 'field' }, h('span', null, 'Wallet type'), presetSel),
    presetNote,
    h('div', { class: 'two' }, chainWrap, h('label', { class: 'field' }, h('span', null, 'Passphrase'), pass, passNote)),
    customBox,
    h('label', { class: 'field' }, h('span', null, 'Seed phrase'), words),
    h('label', { class: 'check' }, ack, h('span', null, 'I understand. Only public keys will be stored, and this wallet cannot send.')),
    status,
    btn,
  );
  append(chainWrap, [chain]);
  syncPreset();
  return form;
}

// ---------- settings ----------

function viewSettings() {
  const file = h('input', { type: 'file', accept: 'application/json', hidden: true });
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      const list: Account[] = Array.isArray(d?.accounts) ? d.accounts : [];
      let n = 0;
      for (const a of list) {
        if (!a || !CHAINS[a.chain as ChainId] || !Array.isArray(a.addrs) || !Array.isArray(a.branches)) continue;
        if (a.branches.some((b: Branch) => typeof b.xpub !== 'string' || !b.xpub.startsWith('xpub'))) continue; // public keys only
        if (state.accounts.some((x) => x.id === a.id)) continue;
        state.accounts.push(a);
        n++;
      }
      save();
      toast(`Imported ${n} account${n === 1 ? '' : 's'}`);
      route();
    } catch {
      toast('That file is not a ScryptScan Wallet export');
    }
  });
  page(
    'Settings',
    '#/',
    h(
      'section',
      { class: 'card form' },
      h('h3', null, 'Your watch list'),
      h('p', { class: 'muted small' }, 'Accounts live only in this browser (localStorage). Export a backup to move them to another device. The file contains public addresses and public keys only.'),
      h(
        'div',
        { class: 'actions' },
        h(
          'button',
          {
            class: 'btn ghost',
            type: 'button',
            onclick: () => {
              const blob = new Blob([JSON.stringify({ app: 'scryptscan-wallet', v: 1, accounts: state.accounts }, null, 2)], { type: 'application/json' });
              const a = h('a', { href: URL.createObjectURL(blob), download: 'scryptscan-wallet-watchlist.json' });
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            },
          },
          'Export watch list',
        ),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => file.click() }, 'Import watch list'),
        file,
      ),
      h('h3', null, 'Privacy'),
      h('p', { class: 'muted small' }, 'View-only. Your keys never leave this device. To show balances, this page asks public APIs about your public addresses: litecoinspace.org for Litecoin and Nintondo for Dogecoin, Bellscoin, Pepecoin and inscriptions. Those services can see which addresses you look up and your IP address. Prices come from CoinGecko. ScryptScan runs no server for the wallet and keeps no logs of it.'),
      h('h3', null, 'Coming next'),
      h('p', { class: 'muted small' }, 'Phase 2 adds sending with keys encrypted on your device, with inscription carrying outputs always protected from being spent as fees.'),
      h('h3', null, 'Reset'),
      h(
        'button',
        {
          class: 'btn danger',
          type: 'button',
          onclick: () => {
            if (!confirm('Remove every account and cached data from this device?')) return;
            for (const k of Object.keys(localStorage)) if (k.startsWith('ssw:')) localStorage.removeItem(k);
            state.accounts = [];
            location.hash = '#/';
            route();
          },
        },
        'Remove all data',
      ),
    ),
  );
}

// ---------- router ----------

function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const [r, a, b] = parts;
  document.querySelectorAll('dialog').forEach((d) => d.remove());
  if (r === 'add') return viewAdd(a ?? 'address');
  if (r === 'a' && a) return viewAccount(a, b ?? 'activity');
  if (r === 'receive') return viewReceive(a);
  if (r === 'settings') return viewSettings();
  return viewHome();
}

window.addEventListener('hashchange', route);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - lastRefresh > 120_000 && state.accounts.length) refreshAll(true).then(route);
});

route();
if (state.accounts.length) refreshAll(false).then(() => {
  const r = location.hash.replace(/^#\/?/, '').split('/')[0];
  if (r !== 'add' && r !== 'settings') route();
});
else prices().then((p) => (priceData = p));

if ('serviceWorker' in navigator && isSecureContext) {
  navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
}
