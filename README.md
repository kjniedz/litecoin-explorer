# ScryptScan (Litecoin and Dogecoin)

Rich lists, open address label registries and block explorers for the Scrypt chains. One Cloudflare Worker (Hono, server-rendered JSX) serves every chain, each with its own D1 database:

- `/`: all-chains home; `/search?q=` finds the right chain for an address, txid, block height or label
- `/ltc/...`: Litecoin (`DB_LTC`, `migrations/`)
- `/doge/...`: Dogecoin (`DB_DOGE`, `migrations-doge/`)

Live: https://scryptscan.com (the workers.dev address redirects here; old root Litecoin URLs redirect to `/ltc/...`; the old dogecoin-explorer Worker redirects to `/doge/...`).

`src/worker.tsx` is the entry: it picks the coin from the first path segment, runs the per-coin app (`src/index.tsx`) inside an AsyncLocalStorage coin context (`src/lib/ctx.ts`), and rewrites root-relative links in the HTML to carry the `/{coin}` prefix. Per-coin settings (ticker, address formats, units, supply cap) live in `src/lib/coin.ts`; chain data adapters in `src/lib/chain.ts`. Adding a chain = a `Coin` entry, a `DB_<ID>` binding, and its migrations.

- **Rich list**: top 10,000 addresses by balance. Ranks 1-1,000 refresh hourly; ranks 1,001-10,000 refresh once a day, a few Blockchair pages per cron tick, paged by balance (`q=balance(..X)`) because offset paging repeats and skips addresses that share round balances. Writes are diffed, so a refresh only touches ranks that changed. 24h / 7d / 30d changes from daily snapshots, tx count, last activity, % of supply, concentration and balance-band tables, jump to rank, filters (labelled, unlabelled, moved, dormant, by category) and CSV export.
- **MWEB (Litecoin only)**: `/mweb` dashboard (coins held in MWEB, 24h peg-ins / peg-outs / kernels, supply chart since activation, 90-day peg chart, MWEB blocks, pending MWEB transactions, where MWEB would rank on the rich list), kernel and output pages, an MWEB section on block pages, and peg-in / HogEx markers on transaction pages. Data comes from litecoinspace.org's `/api/v1/mweb` indexer. A cron indexer stores every peg-in (with the largest funding input address) and peg-out (with its destination) in `mweb_flow`, so address, entity and `/mweb` pages show which public addresses move coins into and out of MWEB. It backfills 30 days from its first run.
- **Network (Litecoin only)**: everything litecoinspace.org shows except Lightning (off on their side). `/mining` (hashrate, difficulty adjustment estimate, miner revenue, pool share, latest blocks by pool, adjustment history), `/mining/pools?range=` and `/mining/pool/{slug}` (hashrate and share history, blocks mined, payout addresses with registry labels, coinbase tags), `/graphs` (hashrate, difficulty, pool dominance, block fees, rewards, fee rate percentiles, sizes, block health, mempool by fee rate, incoming tx rate, 2h to all-time), `/mempool` (fee tiers, projected blocks, mempool by fee band, incoming rate, recent RBF replacements), block pages (pool, fee rate distribution, median and average rate, health, audit of left-out and added txs, coinbase text), tx pages (ETA, first seen, CPFP effective rate, replacement history), `/tx/push` broadcast, and `/api/v1/fees` and `/api/v1/mining`. Charts are stored in D1 (kv `chart:*`), served stale while refreshing, and kept warm by the cron because upstream long-range queries can take over 40 seconds cold.
- **MCP server**: `/mcp` is a free, read-only remote MCP server (Streamable HTTP, stateless) covering every chain: `list_chains`, `search`, `network_stats`, `rich_list`, `address`, `transaction`, `block`, `recent_blocks`, `entity`, `fees`, `mining`, `mweb`. Tools read through the per-coin JSON API in-process (`src/mcp.ts`), so pages, API and MCP agree. Opening `/mcp` in a browser shows connection steps and the live tool list. Rate limit 120 requests a minute per client.
- **Registry**: anyone can add a label to any address, vote labels up or down, or suggest a correction. Labels at score -3 or lower are hidden. An admin can verify, hide or delete. Entities group addresses of one owner. Labels are CC0 and available over the API.
- **Explorer**: address pages (balance chart rebuilt from history, paginated txs with net change, received/sent filter, labels on every counterparty), transactions (inputs and outputs with labels, fee rate, RBF, OP_RETURN text, MWEB hints), blocks, mempool, search by address / txid / block / label.

## Own infrastructure (in progress)

The goal is to stop depending on third-party APIs. Three parts, all in this repo:

- `server/`: provisioning kit for one dedicated server: full nodes plus Trezor Blockbook per coin, a Cloudflare Tunnel protected by Access (no public ports), health checks, optional mempool.space backend for Litecoin. Runbook in `server/README.md`.
- `indexer/`: our own rich-list indexer. Builds a full address-balance table per coin from Blockbook into Postgres (reorg-safe, resumable), with rank, distribution, dormancy and daily snapshots over a small HTTP API. `cd indexer && npm test` (19 tests against a throwaway Postgres and a mock Blockbook).
- Worker switches, all off until the server is synced: `BLOCKBOOK_LTC` / `BLOCKBOOK_DOGE` (addresses, txs and blocks from our nodes, third parties as fallback), `INDEXER_URL` + `INDEXER_TOKEN` secret (rich list from our indexer, full 10,000 ranks hourly), `CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET` secrets (tunnel service token).

## Site pages and API Pro

- `/about` (with FAQ), `/developers`, `/pricing`, `/mcp`: site-wide pages in `src/views/site.tsx`.
- Brand assets: `public/logo.svg` (also the favicon), icons and share cards (`og.png`, `og-ltc.png`, `og-doge.png`). Re-render the PNGs with `SHARP_FROM=<folder with sharp> node brand/render.mjs`.
- Donation addresses: `DONATE_LTC` / `DONATE_DOGE` vars (footer and About page).
- API limits: free 60 requests a minute per IP (`RL_FREE` rate limit binding), Pro 600 a minute per key (`RL_PRO`); row caps in `LIMITS` in `src/lib/billing.ts`.
- API Pro is paid in LTC or DOGE to `PAY_LTC` / `PAY_DOGE` (unset = coin not offered). Invoices get a unique amount for automatic matching; buyers can also paste a txid. Keys and invoices live in the Litecoin D1 (`migrations/0005_api_billing.sql`); the 5-minute cron settles open invoices.
- Mint a key by hand (grants, partners): `curl -X POST -H "x-admin-token: $ADMIN_TOKEN" "https://scryptscan.com/admin/keys?months=12&note=who"`.

## Data sources

| What | Litecoin | Dogecoin |
| --- | --- | --- |
| Rich list | SoChain v3 `rich_list` (with tx counts, first/last activity, 24h/7d deltas), then Blockchair `addresses`, then the SoChain HTML page | same |
| Addresses, txs, blocks | litecoinspace.org (Esplora / mempool API) | Blockchair dashboards, SoChain v3 as fallback (SoChain first when `SOCHAIN_KEY` is set) |
| Mempool, price, hashrate, fees | litecoinspace.org | Blockchair stats / SoChain `network_info` |
| Supply, 24h activity | SoChain rich list supply, Blockchair stats, SoChain hourly tx chart; LTC supply from the halving schedule as last resort | same (no supply cap) |

SoChain's keyless quota is 2,500 calls a day per IP and Cloudflare egress IPs are shared, so from a Worker it is usually exhausted. A free key (75,000 calls a month) fixes that: `wrangler secret put SOCHAIN_KEY` (add `--env dogecoin` for the Dogecoin worker).

### Seed labels

Nothing is inferred from balances or behaviour. Every seeded label carries its source link and a one-line note on what the source shows.

| Source (`labels.source`) | What it is | Status |
| --- | --- | --- |
| `por` | The exchange's own published proof-of-reserves address list: Binance PoR address API, OKX PoR file (2026-11-01), Bybit PoR file (2026-12), Coinbase cbLTC / cbDOGE reserve pages (archived) | verified |
| `defillama` | DefiLlama-Adapters CEX reserve address lists (Gate, KuCoin, HTX, Bitget, Bitfinex, OSL and others), linked to the exact file and commit | active, open to votes |
| `bitinfocharts` | Dogecoin: owner tags on archived BitInfoCharts rich list pages (Robinhood, Upbit, Bithumb, Kraken, Crypto.com and others). Litecoin: numeric wallet-cluster ids only (`cluster` category) | active, open to votes |

Migrations: `migrations/0002` (LTC clusters), `migrations/0003` (361 LTC labels), `migrations-doge/0002` (195 DOGE labels). Exchange reserve lists change; community votes and corrections handle drift.

## Develop

```sh
npm install
echo 'ADMIN_TOKEN=localdev' > .dev.vars
npm run db:migrate:local
npm run db:migrate:local:doge
npm run db:migrate:local:alts
npm run dev            # the hub on http://localhost:8811
# each site answers on its own *.localhost name: http://litecoinscan.localhost:8811,
# http://dogecoinscan.localhost:8811, http://pepecoinscan.localhost:8811 and so on
```

`npm run dev` passes `--infer-origin-from-routes=false`: without it wrangler presents every request as
`http://scryptscan.com/`, the Worker's https redirect fires, and the page redirects to itself.

Admin: `/{coin}/admin?token=...`. Manual jobs: `POST /{coin}/admin/run/{richlist|enrich|stats|deep|mweb|charts}?token=...`.

## Deploy

```sh
npm run db:migrate:remote && npm run db:migrate:remote:doge && npm run deploy
npm run deploy:doge    # only for the old dogecoin-explorer redirect Worker
```

Optional secrets: `ADMIN_TOKEN` (moderation), `SOCHAIN_KEY` (free SoChain key, recommended), `BLOCKCHAIR_KEY` (higher rate limit), `TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET` (bot check on label submissions).

Crons: `*/5` refreshes network stats (Dogecoin every 15 min without a SoChain key) and fills tx counts for rich-list addresses the rich list source did not cover; `:07` hourly rebuilds the rich list.

## API

See `/api` on the site. All endpoints are JSON with CORS enabled.
