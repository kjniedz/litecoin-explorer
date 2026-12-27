# Optional: Litecoin mempool backend (step 8)

Goal: stop depending on litecoinspace.org for mining, pools, difficulty, fee and graph
data by running the same software ourselves against our own litecoind.

## What litecoinspace.org actually runs (checked 2026-12-26)

`GET https://litecoinspace.org/api/v1/backend-info` returns:

```json
{"hostname":"mempool","version":"3.3.1","gitCommit":"0d8b65e64","lightning":false,
 "backend":"esplora","coreVersion":"/LitecoinCore:0.21.2.2/","osVersion":"Linux 6.8.0-151-generic"}
```

and its frontend config reports `GIT_COMMIT_HASH = 58ad40d7e`, `PACKAGE_JSON_VERSION = 3.3.1`,
`LIGHTNING = false`, `AUDIT = true`.

- **Backend software**: not upstream mempool. Commit `58ad40d7e06c400a0a598b0f5db9a7fb509e519b`
  is 18 commits ahead of upstream tag v3.3.1 and 0 behind; all 18 are by losh11 (Litecoin
  Core maintainer) with messages like "ltc: backend chain config, LTC pool feed",
  "ltc: frontend LTC chain parameters", "mwebexplorer proxy", "ltc: mweb explorer".
  The backend chain commit sets `BLOCK_SECONDS_TARGET` 600 to 150, points pool detection at
  `litecoin-foundation/mining-pools-ltc`, sets `BACKEND: esplora` and Core RPC port 9332.
  These commits are reachable through the `mempool/mempool` fork network (the GitHub API
  and `git fetch <sha>` both resolve them) but I could not find the named fork repo, so we
  pin by SHA. License at that commit: AGPL-3.0 **or** GPL-3.0 at our option (Litecoin
  Foundation + Mempool developers). We only call its API from our MIT explorer.
- **Esplora backend**: the Litecoin fork of mempool/electrs is
  `rust-litecoin/electrs-ltc` (GitHub fork of mempool/electrs, default branch `mempool`,
  MIT, uses the `litecoin` Rust crate 0.32.8-rc.1). Pinned at
  `3e1fc69182814b413819d6f6e6efcf218f618f99` (2026-10-09). Its CLI defaults are
  Litecoin's (daemon RPC 9332, REST 127.0.0.1:3000, Electrum 50001); network names are
  `mainnet` / `testnet`.
- **Side finding**: litecoinspace's node reports Litecoin Core **0.21.2.2**, which predates
  every 2026 MWEB security release (0.21.5.4 to 0.21.5.8). Another reason to run our own.
- **MWEB endpoints** (`/api/v1/mweb/*`, used by our /mweb page and peg flow index) are NOT
  served by the mempool backend. litecoinspace's nginx (`location-mweb-api.conf` in the
  fork) proxies them to a separate "mwebexplorer" daemon on `127.0.0.1:8080`. I did not find
  public source for that daemon. Replacing it is a **separate future project** (likely our
  own MWEB indexer reading litecoind's MWEB RPC/block data); this stack does not cover it.

## Known vs unverified

| Item | Status |
|---|---|
| Fork commit, its 18 LTC commits, license | Verified via GitHub API |
| `git fetch --depth 1 https://github.com/mempool/mempool.git 58ad40d7e...` works | Verified locally |
| Backend env variable names (`MEMPOOL_BACKEND`, `ESPLORA_REST_API_URL`, `CORE_RPC_*`, `DATABASE_*`, `BACKEND_HTTP_PORT`, ...) | Verified in `docker/backend/start.sh` at the pinned commit |
| Backend image build command (`-f docker/backend/Dockerfile`, named contexts `backend`, `rustgbt`) | Matches upstream workflow shape; **not built yet** |
| electrs-ltc flags (`--network`, `--daemon-dir`, `--daemon-rpc-addr`, `--cookie user:pass`, `--db-dir`, `--http-addr`, `--electrum-rpc-addr`, `--monitoring-addr`) | Verified in `src/config.rs` and its README/compose |
| electrs-ltc Docker build | Dockerfile exists upstream; **not built yet** |
| electrs-ltc parses MWEB-era blocks from blk files correctly | Presumed (litecoinspace runs an esplora backend), **unverified** |
| Index size for Litecoin | **Unknown.** The electrs-ltc README's "1.3 TB" is copied from Bitcoin. Budget 300 to 700 GB plus the same again free during compaction, then check with `du -sh /srv/mempool/electrs` |
| `MEMPOOL_INDEXING_BLOCKS_AMOUNT=-1` means "index all blocks" in this fork | Upstream convention, **unverified** here |
| Mining/pool history quality (pool tags from `mining-pools-ltc`) | **Unverified** |
| MariaDB 10.11 works (upstream compose uses 10.5.21) | Should, **unverified** |
| Sharing one litecoind between Blockbook and mempool (RPC load, `rpcworkqueue=1100` from Blockbook's template) | Expected fine, **unverified** under load |

## Run it

Prerequisites: backend-litecoin synced, /srv mounted, ~1 TB free on /srv to be safe.

```bash
cd server/mempool
sudo ./setup.sh                    # writes .env, builds both images (pinned SHAs)
sudo docker compose up -d mariadb electrs-ltc
sudo docker compose logs -f electrs-ltc   # initial index: estimate 12 to 48 h
curl -s 127.0.0.1:3000/blocks/tip/height  # works once electrs is caught up
sudo docker compose up -d mempool-api
curl -s 127.0.0.1:8999/api/v1/backend-info
curl -s 127.0.0.1:8999/api/v1/mining/pools/1w | jq '.pools[0:3]'
curl -s 127.0.0.1:8999/api/v1/difficulty-adjustment
```

Then uncomment the `ltc-mempool` hostname in `../cloudflared/config.yml`, add it to the
Access application, and point the explorer's mining/graphs code at it.

## Upgrades

Bump `MEMPOOL_COMMIT` / `ELECTRS_COMMIT` in `.env` to a newer full SHA, `sudo ./setup.sh`,
then `sudo docker compose up -d`. electrs index format changes can force a full reindex;
read the fork's commit log first. Keep the previous image tags until the new one is proven
(`docker image ls scrypt/*`).
