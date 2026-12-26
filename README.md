# Litecoin Explorer

Litecoin rich list, open address label registry, and block explorer. One Cloudflare Worker (Hono, server-rendered JSX) with D1.

- **Rich list**: top 1,000 addresses by balance, refreshed hourly, with 24h / 7d / 30d changes from daily snapshots, tx count, last activity, % of supply, filters (labelled, unlabelled, moved, dormant, by category) and CSV export.
- **Registry**: anyone can add a label to any address, vote labels up or down, or suggest a correction. Labels at score -3 or lower are hidden. An admin can verify, hide or delete. Entities group addresses of one owner. Labels are CC0 and available over the API.
- **Explorer**: address pages (balance chart rebuilt from history, paginated txs with net change, received/sent filter, labels on every counterparty), transactions (inputs and outputs with labels, fee rate, RBF, OP_RETURN text, MWEB hints), blocks, mempool, search by address / txid / block / label.

## Data sources

| What | Source |
| --- | --- |
| Rich list | Blockchair `litecoin/addresses` (sorted by balance), SoChain page as fallback |
| Addresses, txs, blocks, mempool, price, hashrate | litecoinspace.org (Esplora / mempool API) |
| Supply, 24h volume | Blockchair `litecoin/stats` |
| Seed labels | BitInfoCharts wallet clusters, collected from archived copies of their rich list (2021 to 2026). BitInfoCharts only shows numeric cluster ids for Litecoin, not owner names. |

## Develop

```sh
npm install
echo 'ADMIN_TOKEN=localdev' > .dev.vars
npm run db:migrate:local
npm run dev            # http://localhost:8811
```

Admin: `/admin?token=...`. Manual jobs: `POST /admin/run/{richlist|enrich|stats}?token=...`.

## Deploy

```sh
npm run db:migrate:remote
npm run deploy
```

Optional secrets: `ADMIN_TOKEN` (moderation), `BLOCKCHAIR_KEY` (higher rate limit), `TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET` (bot check on label submissions).

Crons: `*/5` refreshes network stats and enriches 20 rich-list addresses per run; `:07` hourly rebuilds the rich list.

## API

See `/api` on the site. All endpoints are JSON with CORS enabled.
