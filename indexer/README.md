# scrypt-indexer

Full address balance indexer and rich list API for Scrypt coins (Litecoin and Dogecoin now; Bellscoin, Pepecoin, Luckycoin, Junkcoin, Dingocoin later). It reads blocks from a local [Trezor Blockbook](https://github.com/trezor/blockbook) per coin, keeps one balance row per address in Postgres, and serves rank, rich list, distribution, dormancy and daily snapshots as JSON on `localhost:8700`. The explorer Worker reaches it through a Cloudflare Tunnel protected by Access.

Blockbook does not rank addresses by balance. This service fills that gap without the top 10,000 limit of third party APIs.

## Requirements

- Node 22.6 or newer (runs TypeScript directly with `--experimental-strip-types`; no build step)
- Postgres 16
- One synced Blockbook per coin, reachable over HTTP from this host
- Optional: node JSON-RPC access for `verify-supply`

Only runtime dependency: `pg`.

## Quick start

```sh
cd indexer
npm ci
cp config.example.json /etc/scrypt-indexer/config.json   # edit Blockbook URLs, rpc
createdb scrypt
export DATABASE_URL=postgresql:///scrypt INDEXER_CONFIG=/etc/scrypt-indexer/config.json INDEXER_TOKEN=$(openssl rand -hex 32)
npm run cli -- migrate all
npm run cli -- sync ltc          # long running, follows the tip
npm run cli -- api               # in another shell
curl -s -H "x-indexer-token: $INDEXER_TOKEN" localhost:8700/v1/ltc/richlist?limit=10
```

## Configuration

`config.json` (path from `INDEXER_CONFIG`), one entry per coin. Only `id` and `blockbook` are required.

| field | default | meaning |
| --- | --- | --- |
| `id` | | URL id and Postgres schema (`ltc`, `doge`, `bells`, `pep`, ...) |
| `blockbook` | | Blockbook base URL. Env `BLOCKBOOK_<ID>` overrides |
| `decimals` | 8 | base units per coin |
| `reorgDepth` | 100 | blocks below the tip that keep undo data |
| `mweb` | false | Litecoin MWEB handling (see below) |
| `bands` | 0.001 ... 1000000 | balance band upper edges in coins, a final open band is added |
| `rpc` | none | `{url, user, password}` of the node, for `verify-supply` |
| `batchBlocks` | 500 | blocks per database transaction when far from the tip |
| `batchMaxTxs` | 100000 | flush a batch early after this many transactions |
| `concurrency` | 8 | block heights fetched in parallel |
| `pollMs` | 5000 | tip poll interval |
| `bulkIndexDropGap` | 200000 | drop the rank index while further behind than this, rebuild at the tip (0 disables) |
| `autoSnapshot` | true | take the daily snapshot once per UTC day when caught up |
| `snapshotSize` | 10000 | addresses per daily snapshot |
| `enabled` | true | API exposes only enabled coins |

Environment: `DATABASE_URL`, `INDEXER_CONFIG`, `INDEXER_TOKEN` (required by `api`), `INDEXER_HOST` (127.0.0.1), `INDEXER_PORT` (8700), `LOG_LEVEL`.

## Commands

```
src/index.ts migrate <coin|all>
src/index.ts sync <coin> [--once]        follow the tip; --once exits when caught up
src/index.ts api
src/index.ts verify <coin> <address>     compare with Blockbook /api/v2/address/{addr}?details=basic
src/index.ts verify <coin> --top N       same for the top N addresses
src/index.ts verify-supply <coin>
src/index.ts snapshot <coin> [YYYY-MM-DD]
src/index.ts status <coin>
src/index.ts rollback <coin> <height>    undo blocks above height (only within reorgDepth)
```

Run them with `npm run cli -- <command>` or `node --experimental-strip-types src/index.ts <command>`. `sync` exits with code 2 when a reorg is deeper than the stored undo data; the systemd unit does not restart on that code.

## Data model

One schema per coin.

- `balances(address pk, kind, balance, received, sent, tx_count, first_height, last_height, last_out_height)` with partial index `balances_rank_idx (balance DESC, address) WHERE balance > 0 AND kind < 2`. `kind` is 0 for addresses, 1 for bare multisig scripts, 2 for aggregate pseudo addresses.
- `blocks(height pk, hash, time, tx_count, supply, has_undo)`. `supply` is the running sum of every balance after that block. The highest row is the checkpoint, written in the same transaction as the balances, so a crash at any point resumes cleanly.
- `block_deltas(height, address, delta, received, sent, tx_count, prev_*)` only for the last `reorgDepth` blocks.
- `script_outputs(txid, n, key, value, height)` outpoint to key map for outputs without an address (nonstandard, MWEB). Needed because a vin spending such an output carries no address.
- `snapshots(day, rank, address, balance)` top 10,000 per day.
- `daily_stats(day, height, block_time, addresses_with_balance, supply, bands, concentration, dormancy, aggregates)`.
- `meta(key, value)`.

## How values are attributed

Blockbook's block API (`GET /api/v2/block/{height}?page=N`) returns every tx with `vin[]` and `vout[]`, each carrying `addresses`, `isAddress` and `value` (string, base units). Inputs already include the spent output's addresses and value, so no UTXO set is needed. Per tx: each input subtracts from its key, each output adds to its key.

Key rules, applied identically to inputs and outputs so creating and spending an output always touches the same row:

1. `addresses[0]` starts with `OP_RETURN`: key `#op_return`. Burned value accumulates there and is excluded from circulating supply.
2. Exactly one entry: that string. This includes P2PK outputs, which Blockbook renders as the P2PKH form of the key with `isAddress: false`. P2PK and P2PKH of the same key are merged into one row (same owner). This matters for early coinbase rewards.
3. Two or more entries (bare multisig, Blockbook lists every key): key `#multisig:` plus the entries joined by commas. The value is never split between keys. These rows are ranked (kind 1).
4. No entries: classify by script hex. `6a...` is `#op_return`; on MWEB coins `5820<32 bytes>` (witness v8, HogAddr) is `#mweb_hogaddr` and `5920<32 bytes>` (witness v9, peg-in) is `#mweb_pegin`; anything else is `#nonstandard`. The mapping is stored in `script_outputs` and looked up when spent.
5. Coinbase inputs (no `txid`, or a `coinbase` field) are skipped. The coinbase outputs create the new coins.

`tx_count` counts distinct transactions per address: an address in both inputs and outputs of one tx counts once. `received` and `sent` include change, the same convention Blockbook uses for `totalReceived` and `totalSent`.

### Litecoin MWEB

A peg-in creates a witness v9 output; the block's HogEx transaction spends all peg-ins plus the previous HogAddr, and creates a new HogAddr (witness v8) plus regular peg-out outputs. With the rules above the value moves through `#mweb_pegin` (normally back to zero by the end of the block) into `#mweb_hogaddr`, whose balance is the total value inside MWEB. Nothing is dropped. If Blockbook omits `hex` for an addressless output in the block response, the indexer fetches `GET /api/v2/tx/{txid}` for that transaction to read the script (about one extra request per block after MWEB activation). If Blockbook renders these scripts as bech32 strings instead, `ltc1g...` (v8) and `ltc1f...` (v9) are recognized too.

## Sync pipeline

1. Read `blockbook.bestHeight` from `GET /api`. Compare our tip hash with `GET /api/v2/block-index/{tip}`; on mismatch undo the tip block and repeat (reorg).
2. Far from the tip (more than `reorgDepth` behind): fetch heights with `concurrency` in flight (all pages of a block, verifying every page reports the same hash), check `previousBlockHash` linkage, aggregate deltas in memory for up to `batchBlocks` blocks or `batchMaxTxs` transactions, then one transaction: `INSERT ... SELECT FROM unnest(...) ON CONFLICT DO UPDATE` into `balances`, insert `script_outputs` and `blocks`. No undo data. While more than `bulkIndexDropGap` behind, the rank index is dropped and rebuilt once at the tip.
3. Within `reorgDepth` of the tip: one block per transaction, writing `block_deltas` (including the previous first/last heights and whether the row existed) before the upsert, so undo is exact. Older undo rows are pruned.
4. At the tip: poll every `pollMs`, take the daily snapshot if today's is missing.

Design note: the spec suggested COPY into a temp table. `unnest` array parameters give a single statement upsert without the `pg-copy-streams` dependency; at 20,000 rows per statement the difference is small compared to Blockbook fetch time. If profiling shows the database is the bottleneck, swap in COPY inside `upsertBalances`.

A batch whose upsert would leave a real address negative is rolled back with an error. A CHECK constraint cannot do this: Postgres validates CHECK constraints against the proposed insert row (the raw negative delta) before `ON CONFLICT` resolution.

Logs are JSON lines: `sync progress` every 10 seconds with `height`, `best`, `behind`, `blocks_per_sec`, `txs_per_sec`, `eta_sec`.

## HTTP API

All routes are `GET`, return JSON, and require header `x-indexer-token: $INDEXER_TOKEN` (401 otherwise). Amounts are decimal strings in coins; `balance_sats` gives base units.

| route | notes |
| --- | --- |
| `/v1` | enabled coins |
| `/v1/{coin}/status` | tip, circulating supply, OP_RETURN burned, aggregates (`#mweb_hogaddr` etc.), estimated row count, last snapshot, `rank_index_ready` |
| `/v1/{coin}/richlist?offset=&limit=` | limit max 1000. Items: `rank, address, kind, balance, balance_sats, tx_count, first_height, last_height, last_out_height, d1, d7, d30` |
| `/v1/{coin}/address/{addr}` | balance row plus `rank` (null for zero balance and aggregates). URL encode pseudo keys (`%23multisig%3A...`) |
| `/v1/{coin}/rank-of?balance=1.5` or `?sats=150000000` | rank a new address with that balance would get, plus `addresses_equal` |
| `/v1/{coin}/distribution` | balance bands: addresses, balance, percentages (cached 5 minutes per tip) |
| `/v1/{coin}/dormancy` | 1y, 3y, 5y buckets (cached 5 minutes per tip) |
| `/v1/{coin}/snapshot/{YYYY-MM-DD}?offset=&limit=` | stored top 10,000 for that day plus that day's stats |

### Rank

Rank is the 1-based position in `ORDER BY balance DESC, address ASC` over the ranked set (`balance > 0 AND kind < 2`; aggregates are excluded). It is computed live from the partial index:

```
rank(addr) = 1 + count(balance > b) + count(balance = b AND address < addr)
```

Both counts are index range scans, so cost grows with the rank: the top of the list is instant, the very last address scans the whole partial index (index only; roughly 8 to 12 million entries for LTC, well under a second on NVMe once vacuumed). Rich list pages use `LIMIT/OFFSET` on the same index, so `rank = offset + i + 1`; deep offsets cost the same way. If deep ranks become hot, add a `ranks` table rebuilt every N blocks; the API shape would not change.

### d1, d7, d30

The difference between the current balance and the balance in the newest snapshot at or before 1, 7 or 30 days ago. `snapshot_days` in the response names the days used. A value is `null` when no snapshot exists for that window or the address was not in that day's top 10,000 (its old balance is unknown).

### Dormancy

`dormant` counts ranked addresses whose `coalesce(last_out_height, first_height)` is at or before the cutoff: they have not spent anything since then (or never spent and first appeared before it). `inactive` is stricter and uses `last_height` (no activity at all). Cutoffs are measured from the tip block time, not the wall clock. Without a UTXO table this is an address level approximation of coin age: coins received recently by an old dormant address make the whole balance look dormant, which is the usual convention for address based dormancy charts.

## Supply check (`verify-supply`)

1. Internal: `sum(balances)` must equal `blocks.supply` at the tip (running total of all block deltas). Needs nothing external.
2. External, when `rpc` is configured: node `gettxoutsetinfo.total_amount` is the UTXO set total. Expected:

```
sum(balances) - #op_return - genesis coinbase == total_amount
```

Known differences explained:

- OP_RETURN outputs are provably unspendable and never enter the UTXO set. Their value (usually zero) sits in `#op_return`.
- The genesis coinbase (50 LTC, 88 DOGE) is never added to the UTXO set by Bitcoin derived nodes, but Blockbook reports it as a normal output. The command fetches block 0 from Blockbook to get the exact value.
- Unclaimed rewards (a miner claiming less than the allowed subsidy plus fees, common in early Dogecoin) never existed as outputs, so they are correctly absent from both sides. They only matter when comparing to a theoretical issuance schedule, which this check does not do.
- MWEB: the HogAddr output is a regular UTXO, so value inside MWEB is included on both sides.
- Heights must match. The command reports `same_height`; rerun if the node moved during `gettxoutsetinfo` (which can take minutes on large chains). Dogecoin Core 1.14 takes no arguments for `gettxoutsetinfo`, so none are passed.

## Operations

- systemd templates in `deploy/`: `indexer-sync@.service` (one per coin: `systemctl enable --now indexer-sync@ltc indexer-sync@doge`), `indexer-api.service`, optional `indexer-snapshot@.timer`, and `indexer.env.example`.
- Install to `/opt/scrypt-indexer` (this directory), config and env under `/etc/scrypt-indexer/`.
- cloudflared should point the tunnel at `http://127.0.0.1:8700`; Access protects the hostname and the Worker sends both the Access service token and `x-indexer-token`.
- Initial sync: consider `ALTER SYSTEM SET synchronous_commit = off` and a larger `max_wal_size` during the bulk phase; correctness does not depend on them because every batch is one transaction with its checkpoint.
- Increase Node heap if you raise `batchMaxTxs`: `NODE_OPTIONS=--max-old-space-size=4096`.
- Adding a coin: add a config entry, `migrate <id>`, start `indexer-sync@<id>`. Blockbook must use the coin's address format; nothing else is coin specific except `mweb`.

## Tests

```sh
npm test
```

The tests start a throwaway Postgres 16 cluster (initdb into a temp dir, unix socket only, removed afterwards; set `PG_BIN` if the binaries are not in `/opt/homebrew/bin`) and a mock Blockbook that serves a crafted chain in the exact Blockbook JSON shape (field names from `openapi.yaml` in trezor/blockbook; the real `Block` and `BitcoinTransactionConfirmed` examples are in `test/fixtures/`). The chain covers coinbase, P2PK coinbase, multi-input spends, an OP_RETURN with and without value, bare multisig, a nonstandard output spent later, an MWEB peg-in with hex omitted plus HogEx and peg-out, a self send, a block paged over two pages, spends inside the same block, a reorg at the tip and a reorg deeper than `reorgDepth`. Results are compared column by column with an independent UTXO model oracle, with `verify` against the mock address endpoint, and with `verify-supply` against a mock `gettxoutsetinfo`.

## Known limitations

- Rank and deep rich list offsets cost O(rank) (see Rank).
- P2PK outputs are merged into the P2PKH address string. `verify` can differ from Blockbook for addresses that hold both, because Blockbook indexes by script.
- Dormancy is address level, not UTXO age.
- d1/d7/d30 are only known for addresses inside the referenced top 10,000 snapshot.
- Reorgs deeper than `reorgDepth` stop the sync (exit 2); recovery is a restore or resync.
- Polling, not the Blockbook websocket. At a 5 second poll the API lags the chain by at most one poll plus one block.
- The indexer trusts Blockbook. Run `verify --top N` and `verify-supply` after the initial sync and periodically.
