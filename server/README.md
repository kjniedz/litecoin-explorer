# Scrypt explorer server kit

Runbook for the one dedicated server that replaces our third-party chain data sources
(litecoinspace.org, SoChain, Blockchair) with our own full nodes, Trezor Blockbook
indexers, a Postgres database for the rich-list indexer, and optionally the Litecoin
mempool backend.

```
                       Cloudflare (personal account)
  explorer Worker ---> Access (service token) ---> Tunnel
                                                      |
  ============================ server (no public HTTP ports, SSH key only) ==========
                                                      |
                                                 cloudflared
                    +---------------+-----------------+------------------+
                    |               |                 |                  |
             :9134 blockbook   :9138 blockbook   :8700 indexer     :8999 mempool-api
               -litecoin         -dogecoin          (Postgres)     (optional, step 8)
                    |               |                 |                  |
             :8034 litecoind   :8038 dogecoind   :5432 postgres    electrs :3000
                    ^-----------------------------------------------------'
```

Coins: phase 1 Litecoin + Dogecoin (upstream Blockbook). Phase 2 Bellscoin (BELLS) and
Pepecoin (PEP) from the `blockbook-scrypt` fork. Upstream Blockbook's `bellcoin` is a
different coin (BELL, y-chan/bellcoin) and must never be used.

## Files

| File | Purpose |
|---|---|
| `coins.conf` | Coin registry: source repo + pinned ref, minimum node version, public reference height. One line per coin. |
| `bootstrap.sh` | Idempotent host setup (user, SSH, ufw, fail2ban, updates, chrony, sysctl, swap, Docker, Postgres 16). Disk layout guidance in its header. |
| `blockbook.sh` | Builds backend + Blockbook `.deb`s with the official Blockbook build (Docker), optional install and ordered restart, backend version override for security releases. |
| `blockbook.env.example` | `/etc/blockbook/blockbook.env`: disables Blockbook's per-client REST limiter (required behind the Worker). |
| `health.sh`, `systemd/` | Health check + 5 minute timer, writes `/var/lib/scrypt-health/status.json`, optional webhook. |
| `cloudflared/` | Tunnel `config.yml`, systemd unit, install + Access steps. |
| `postgres.sql` | Role + database `scrypt` for the indexer, localhost only. |
| `mempool/` | Optional Litecoin mempool backend + electrs (step 8). |

## What Kyle does by hand

1. **Buy the server.** Ubuntu 24.04 LTS, 8+ cores, 64 GB RAM, 2 x 2 TB NVMe (Hetzner AX
   line or OVH Advance are typical). If you want full RAID1 with room to grow, choose
   2 x 4 TB instead (see disk section). Add your SSH public key in the provider's panel
   so it lands in `/root/.ssh/authorized_keys` at install time.
2. **Partition** at install time per the DISK LAYOUT block at the top of `bootstrap.sh`
   (small RAID1 for the OS, rest of each disk as LVM data volumes).
3. **Cloudflare (personal account)**: pick a zone and hostnames, create the tunnel, create
   the Access application and the service token, add the token as Worker secrets. Full
   steps in `cloudflared/README.md`.
4. **Decide**: webhook target for alerts (Discord or Slack URL), off-box backup target
   (Hetzner Storage Box or R2 bucket), and whether to run the optional mempool stack.

## Disk and sync estimates

All numbers are **estimates** (Blockchair reports raw block data of 242.5 GB for Litecoin
and 183.6 GB for Dogecoin on 2026-12-26; index sizes are extrapolated). Check real sizes
on the box: `du -sh /opt/coins/data/*/*`, the backend's `getblockchaininfo.size_on_disk`,
and Blockbook's `dbSize` in its status JSON (all shown by `health.sh`).

| Component | Disk now (est.) | Initial sync (est.) |
|---|---|---|
| litecoind 0.21.5.8, txindex=1 | 260 to 300 GB | 8 to 16 h |
| Blockbook litecoin index | 200 to 350 GB | 1 to 2 days after the node is synced |
| dogecoind 1.14.9, txindex=1 | 200 to 240 GB | 12 to 36 h (older, slower codebase) |
| Blockbook dogecoin index | 200 to 400 GB | 1 to 3 days after the node is synced |
| Bellscoin node + Blockbook (phase 2) | tens of GB | hours |
| Pepecoin node + Blockbook (phase 2) | tens of GB | hours |
| Postgres (rich-list indexer) | 50 to 200 GB (depends on indexer schema) | depends on indexer |
| electrs-ltc (optional) | unknown, budget 300 to 700 GB + equal free space for compaction | 12 to 48 h |
| Blockbook build images + sources | 20 to 30 GB on `/` | 30 to 60 min first build |

Phase 1 + 2 nodes and indexes come to roughly 1.1 to 1.4 TB today and grow (Dogecoin
inscription traffic can grow it quickly). That does not fit comfortably in a 1.9 TB RAID1
mirror, which is why the recommended layout mirrors only the OS and uses each disk's
remainder separately: `/opt/coins` on disk 0 (nodes + Blockbook), `/var/lib/postgresql`
and `/srv` on disk 1 (Postgres, electrs, local backup staging).

Memory: Blockbook's initial bulk import is RAM hungry. On 64 GB, run **one** Blockbook
initial sync at a time (estimate, based on Trezor's general guidance for large chains).

## Order of operations

### Step 1. First login and bootstrap

```bash
ssh root@<server-ip>
apt-get update && apt-get install -y git
git clone https://github.com/kjniedz/litecoin-explorer.git /opt/scrypt-kit
cd /opt/scrypt-kit/server
# (set up the data mounts first: /opt/coins, /var/lib/postgresql, /srv)
ADMIN_USER=kyle ./bootstrap.sh
```

Keep that root session open, then from your laptop confirm `ssh kyle@<server-ip>` works and
`sudo -n true` succeeds. Root login and passwords are now off.

What bootstrap leaves you with: ufw denying all inbound except SSH (rate limited),
fail2ban on sshd, unattended security upgrades without automatic reboots, needrestart
told never to restart `backend-*`, `blockbook-*` or `cloudflared`, chrony, file and
inotify limits, a 16 GB swapfile if there was no swap, Docker CE with buildx and compose,
PostgreSQL 16 on localhost with conservative memory settings, `/etc/scrypt/coins.conf`
and `/etc/blockbook/blockbook.env` installed from the templates.

### Step 2. Review the coin registry

`/etc/scrypt/coins.conf` (copied from `coins.conf`) pins upstream Blockbook to master
commit `9820f29` (2026-12-23), not tag v0.6.0, because v0.6.0 still packages Litecoin Core
0.21.4, which is missing the 2026 MWEB security fixes. Master packages Litecoin Core
0.21.5.8 and Dogecoin Core 1.14.9.

### Step 3. Build and install the packages

```bash
cd /opt/scrypt-kit/server
sudo ./blockbook.sh --install litecoin dogecoin
```

This runs the official `make deb-<coin>` with `BB_BUILD_ENV=prod` inside Docker (first
run builds the build images, including RocksDB, 30 to 60 minutes), copies the debs to
`/opt/build/debs/<coin>/<timestamp>-<commit>/` with a `MANIFEST`, and installs them.
Packages create:

| | Litecoin | Dogecoin |
|---|---|---|
| Units | `backend-litecoin`, `blockbook-litecoin` | `backend-dogecoin`, `blockbook-dogecoin` |
| Node install / conf | `/opt/coins/nodes/litecoin/litecoin.conf` | `/opt/coins/nodes/dogecoin/dogecoin.conf` |
| Node data | `/opt/coins/data/litecoin/backend` | `/opt/coins/data/dogecoin/backend` |
| Blockbook data | `/opt/coins/data/litecoin/blockbook/db` | `/opt/coins/data/dogecoin/blockbook/db` |
| Blockbook logs | `/opt/coins/blockbook/litecoin/logs` | `/opt/coins/blockbook/dogecoin/logs` |
| Ports (public / internal / RPC / ZMQ) | 9134 / 9034 / 8034 / 38334 | 9138 / 9038 / 8038 / 38338 |

Units are enabled but **not started** by the packages.

Install the Blockbook environment file (bootstrap already copied it; check it):

```bash
sudo cat /etc/blockbook/blockbook.env    # must contain LTC_/DOGE_REST_UI_RATE_LIMIT=0
```

### Step 4. Sync the nodes, then Blockbook

Optional speed-up for the initial block download: raise `dbcache=1000` to `dbcache=8000`
in `/opt/coins/nodes/<coin>/<coin>.conf`, and put it back after the sync (the file is a
dpkg conffile, so upgrades keep your edit).

```bash
sudo systemctl start backend-litecoin backend-dogecoin
```

Wait until each node has caught up (see "Checking progress"). Then start Blockbook one
coin at a time:

```bash
sudo systemctl start blockbook-litecoin
# when blockbook-litecoin reports inSync=true and initialSync=false:
sudo systemctl start blockbook-dogecoin
```

Do not stop or restart Blockbook during its initial bulk import unless you must: an
interrupted bulk import can leave the database inconsistent and force a full resync
(Blockbook's own `-forcerepair` help text says so).

### Step 5. Postgres for the indexer

```bash
read -rs SCRYPT_PW && export SCRYPT_PW     # 16+ chars, store it in your password manager
sudo -u postgres psql -v ON_ERROR_STOP=1 -v scrypt_password="$SCRYPT_PW" -f postgres.sql
unset SCRYPT_PW
```

The indexer connects with `postgres://scrypt:<pw>@127.0.0.1:5432/scrypt` and should
listen on `127.0.0.1:8700`. It reads Blockbook at `https://127.0.0.1:9134` (self-signed,
skip verification on loopback) or the nodes' RPC directly.

### Step 6. Cloudflare Tunnel + Access

Follow `cloudflared/README.md`. Ends with the Worker able to fetch
`https://ltc-bb.<zone>/api/v2` using the service token headers, and everything else
getting blocked by Access.

### Step 7. Health check timer

```bash
sudo install -m 0755 health.sh /usr/local/bin/scrypt-health
sudo install -m 0600 systemd/health.env.example /etc/scrypt/health.env   # set WEBHOOK_URL
sudo install -m 0644 systemd/scrypt-health.service systemd/scrypt-health.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now scrypt-health.timer
sudo systemctl start scrypt-health.service && cat /var/lib/scrypt-health/status.json | jq .
```

Per coin state is `down`, `syncing`, `lagging`, `outdated` (node older than
`min_version` in coins.conf) or `ok`. The indexer should serve the file (suggested route
`GET /health`), so the Worker and you can see it through the tunnel. The webhook fires on
any state change and repeats hourly while anything is not ok.

### Step 8. Optional: Litecoin mempool backend

See `mempool/README.md`. Builds litecoinspace's mempool fork and `electrs-ltc` from pinned
commits, runs them against our litecoind with MariaDB, all on loopback. MWEB endpoints are
a separate future project.

### Step 9. Phase 2 coins (Bellscoin, Pepecoin)

When the `blockbook-scrypt` fork is ready and pushed somewhere the server can clone:

1. Uncomment the `bellscoin` / `pepecoin` lines in `/etc/scrypt/coins.conf`, set the repo
   URL and a full commit SHA, a `min_version`, and a public reference if one exists.
2. Check the fork's `configs/coins/<coin>.json` ports do not clash with Litecoin
   (9134/9034/8034/38334) or Dogecoin (9138/9038/8038/38338). `blockbook.sh` prints the
   ports and warns about listeners already on them.
3. `sudo ./blockbook.sh --install bellscoin pepecoin`, start backends, then Blockbook.
4. Add `BELLS_` / `PEP_` rate-limit lines to `/etc/blockbook/blockbook.env` (prefix =
   the coin shortcut in the fork's JSON), add the hostnames to `cloudflared/config.yml`
   and the Access app.

## Checking progress

```bash
# Everything at once
sudo scrypt-health && jq '.coins[] | {coin, state, problems, backend: .backend.blocks, bb: .blockbook.best_height, ref: .reference.height}' /var/lib/scrypt-health/status.json

# Node sync (litecoin shown; the client conf carries the RPC credentials)
sudo /opt/coins/nodes/litecoin/bin/litecoin-cli -conf=/opt/coins/nodes/litecoin/litecoin_client.conf getblockchaininfo | jq '{blocks, headers, verificationprogress}'
sudo /opt/coins/nodes/dogecoin/bin/dogecoin-cli -conf=/opt/coins/nodes/dogecoin/dogecoin_client.conf getblockchaininfo | jq '{blocks, headers, verificationprogress}'
sudo tail -f /opt/coins/data/litecoin/backend/debug.log

# Blockbook: the internal port answers during initial sync, the public one may not
curl -sk https://127.0.0.1:9034/ | jq '.blockbook | {bestHeight, inSync, initialSync, syncMode, dbSize}'
curl -sk https://127.0.0.1:9134/api/v2 | jq .blockbook.bestHeight
sudo tail -f /opt/coins/blockbook/litecoin/logs/blockbook.INFO

# Disk and services
df -h /opt/coins /var/lib/postgresql /srv
systemctl status 'backend-*' 'blockbook-*' cloudflared --no-pager
```

(`<coin>_client.conf` is generated by the backend package from Blockbook's
`bitcoin_like_client.conf` template and holds `rpcuser`, `rpcpassword` and `rpcport`.)

## Upgrades and security releases

Litecoin had an MWEB validation security incident in 2026 (releases 0.21.5.4, .5, .6 and
.8, with .7 distributed only to pools, and soft-fork rules activating at heights 3,154,440
and 3,172,640). Treat node releases as urgent.

**Tracking**

- On GitHub, Watch, Custom, Releases for `litecoin-project/litecoin`,
  `dogecoin/dogecoin`, `trezor/blockbook`, and the Bellscoin/Pepecoin node repos.
- Watch upstream bumps: `https://github.com/trezor/blockbook/commits/master/configs/coins/litecoin.json`
  (Trezor lagged: 0.21.5.4 shipped 2026-04-26, Blockbook moved to 0.21.5.6 on 2026-08-18).
- When a security release lands, raise `min_version` in `/etc/scrypt/coins.conf`. The
  coin turns `outdated` in health and the webhook fires until you upgrade.

**Pinned versions** live in two places: `coins.conf` (Blockbook commit per coin, which
fixes the backend version through that commit's `configs/coins/<coin>.json`) and the
package `MANIFEST` next to each build. Nothing auto-updates nodes or Blockbook.

**Upgrade when Trezor has already bumped the coin**: set the new commit SHA in
`coins.conf`, then

```bash
sudo ./blockbook.sh --install --restart --backend-only litecoin     # node only
sudo ./blockbook.sh --install --restart litecoin                    # node + Blockbook
```

`--restart` stops Blockbook, stops the node (graceful, up to 5 minutes), installs, starts
the node, waits for RPC, then starts Blockbook again, but only services that were running.

**Upgrade before Trezor bumps it** (the gpg check still applies: Litecoin tarballs are
verified against the `litecoin-releases.asc` key in Blockbook's build image):

```bash
sudo ./blockbook.sh --backend-only --backend-version 0.21.5.9 --install --restart litecoin
```

For Dogecoin (sha256-verified in Blockbook) also pass
`--backend-sha256 <sha256 of dogecoin-<ver>-x86_64-linux-gnu.tar.gz>` taken from the
release's signed checksums. Verify the version string and checksum yourself; the script
only checks that the URL exists.

**After any node upgrade**: `scrypt-health`, confirm the subversion in the status JSON,
and look for `*.dpkg-dist` files (new upstream config templates you may want to merge;
installs use `--force-confold`, keeping your `<coin>.conf`).

**Rollback**: `sudo apt-get install --allow-downgrades /opt/build/debs/<coin>/<older>/*.deb`.
Do not roll a node back across a consensus change (for Litecoin, below 0.21.5.8 after
height 3,172,640), and check Blockbook release notes before downgrading Blockbook (its DB
format can change).

**Everything else**: Ubuntu security updates apply automatically. Monthly, in a quiet
hour: `sudo apt-get update && sudo apt-get upgrade` (picks up Docker, cloudflared),
`sudo needrestart -r l` to list services needing a restart, restart coin services in the
safe order (Blockbook, node, node, Blockbook), and reboot if a kernel update is pending
(`ls /var/run/reboot-required`). Rebuild the Blockbook build images now and then with
`--clean`.

## Backup and restore

Resyncing a Blockbook index takes days, so snapshot the indexes. Node data is not worth
backing up (a node resync is faster than restoring it from slow storage, and the Blockbook
index does not depend on the node's files, only on the node having the same chain).

### Blockbook RocksDB (per coin)

The DB must be closed for a consistent copy. With LVM (recommended layout, keep about 10%
of `vg0` free) the downtime is about a minute:

```bash
COIN=litecoin
sudo systemctl stop blockbook-$COIN
sudo lvcreate -s -L 100G -n coins-snap vg0/coins
sudo systemctl start blockbook-$COIN
sudo mkdir -p /mnt/coins-snap && sudo mount -o ro /dev/vg0/coins-snap /mnt/coins-snap
sudo tar -C /mnt/coins-snap/data/$COIN/blockbook -I 'zstd -T0 -3' -cf /srv/backup/blockbook-$COIN-$(date +%F).tar.zst db
sudo umount /mnt/coins-snap && sudo lvremove -y vg0/coins-snap
# then copy /srv/backup/*.tar.zst off the box (rsync to a Storage Box, or rclone to R2)
```

(This assumes the `vg0/coins` LV is mounted at `/opt/coins`, so the snapshot root is the
contents of `/opt/coins`.) Without LVM: stop Blockbook, `tar` the `db` directory, start it
again (hours of downtime for a large index). Snapshot each coin after its initial sync,
then weekly.

Restore:

```bash
COIN=litecoin
sudo systemctl stop blockbook-$COIN
sudo mv /opt/coins/data/$COIN/blockbook/db /opt/coins/data/$COIN/blockbook/db.broken
sudo tar -C /opt/coins/data/$COIN/blockbook -I zstd -xf blockbook-$COIN-<date>.tar.zst
sudo chown -R blockbook-$COIN:blockbook-$COIN /opt/coins/data/$COIN/blockbook/db
sudo systemctl start blockbook-$COIN     # catches up from the snapshot height
```

A snapshot only works with a compatible Blockbook build (same or newer DB format), so keep
the matching `.deb` from `/opt/build/debs/` next to it. Binaries built without
`--portable` use the build CPU's instruction set; build with `--portable` if you may
restore onto different hardware.

### Postgres (indexer)

```bash
sudo -u postgres pg_dump -Fc -Z 6 scrypt > /srv/backup/scrypt-$(date +%F).dump    # nightly via cron
# restore into an empty database:
sudo -u postgres pg_restore -d scrypt --clean --if-exists --no-owner --role=scrypt /srv/backup/scrypt-<date>.dump
```

### Config to keep in your password manager or a private repo

`/etc/cloudflared/<UUID>.json` (tunnel credentials), `/etc/blockbook/blockbook.env`,
`/etc/scrypt/*`, the Postgres password, the Access service token.

## Failure recovery

| Symptom | What to do |
|---|---|
| Node will not start after a crash | `journalctl -u backend-<coin> -n 200` and `debug.log`. For chainstate corruption add `reindex-chainstate=1` to `<coin>.conf`, start, remove it after. Last resort: stop, delete `/opt/coins/data/<coin>/backend/{chainstate,blocks}`, resync. |
| Blockbook crash loop | `tail /opt/coins/blockbook/<coin>/logs/blockbook.ERROR`. If the node is down Blockbook waits; fix the node first. |
| Blockbook DB corruption | Stop it, run once as its user: `sudo -u blockbook-<coin> /opt/coins/blockbook/<coin>/bin/blockbook -blockchaincfg=/opt/coins/blockbook/<coin>/config/blockchaincfg.json -datadir=/opt/coins/data/<coin>/blockbook/db -repair -logtostderr`. For UTXO index drift use `-fixutxo`. If the DB was left inconsistent by an interrupted bulk import, restore a snapshot (or `-repair -forcerepair`, which Blockbook itself says should be followed by a full resync). |
| Blockbook stuck on a reorg | `-rollback=<height>` with the same flags as above rolls the index back and exits; start the service again. |
| Disk full | Health goes `crit` at 92%. Stop Blockbook first, then the node, free space (old `/srv/backup` files, `docker system prune`, old debs in `/opt/build/debs`), then start node, then Blockbook. RocksDB and LevelDB do not like running out of space; check logs for corruption after. |
| Lost one data disk (recommended layout) | OS keeps running on the RAID1. Replace the disk, recreate the LV, restore Blockbook snapshots / Postgres dump from off-box, resync nodes. |
| Tunnel down | `systemctl status cloudflared`, `journalctl -u cloudflared`. Outbound UDP blocked: set `protocol: http2` in `config.yml`. |
| Worker gets 403/302 | Access policy or service token (expired, rotated, wrong secret on that Worker env). |
| Worker gets 429 | Blockbook rate limiter still on: check `/etc/blockbook/blockbook.env`, restart Blockbook. |
| Locked out of SSH | Provider rescue console, then fix `/etc/ssh/sshd_config.d/00-scrypt-hardening.conf` or `authorized_keys`. |

## Verified vs unverified

Verified against the Blockbook repo at the pinned commit `9820f29` (raw files and GitHub
API, 2026-12-26): make targets (`deb-<coin>`, `all-<coin>`, `deb-backend-<coin>`,
`deb-blockbook-<coin>`), `BB_BUILD_ENV` defaulting to `dev`, `PORTABLE`, install and data
paths, package and unit names, `LimitNOFILE` values, `--no-start` packaging, the unit's
`EnvironmentFile=-/etc/blockbook/blockbook.env`, self-signed `-certfile` TLS on public and
internal ports, internal `/` returning the status JSON, the REST limiter variables and
defaults, Litecoin/Dogecoin ports and backend versions, the `litecoin-releases.asc` gpg key,
`-repair`, `-forcerepair`, `-fixutxo`, `-rollback` flags. Litecoin 0.21.5.x release notes
from GitHub. cloudflared apt repo lines from pkg.cloudflare.com.

Checked locally: all scripts pass `bash -n` and shellcheck 0.12; `postgres.sql` ran twice
(idempotent) against a local PostgreSQL 16; `health.sh` ran end to end with stubbed
`systemctl`/`curl`/`df` (JSON output, state machine, webhook payload); `cloudflared/config.yml`
passes `cloudflared tunnel ingress validate`; YAML files parse; the backend version
override was exercised on the real litecoin.json and dogecoin.json.

Not verified on real hardware (no server yet). Specifically unverified: the official build on an Ubuntu 24.04 host (Trezor
states they run Debian 13 and do not support other distros; the Makefile picks the base
image from the host's `/etc/os-release`), the exact Cloudflare client IP Blockbook sees for
Worker subrequests (we disable the limiter so it does not matter), whether a graceful stop
during bulk import is safe in this version, all size and time estimates, and everything
marked unverified in `mempool/README.md`.
