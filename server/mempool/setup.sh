#!/usr/bin/env bash
# mempool/setup.sh - build pinned images and prepare the optional Litecoin mempool stack.
# Run from this directory with sudo. Idempotent: re-run after changing .env.
#
#   sudo ./setup.sh            build images, create data dirs, write/refresh .env
#   sudo docker compose up -d  start (after reading README.md)
#
# Prerequisites: bootstrap.sh done (Docker + buildx), backend-litecoin installed and
# synced (blockbook.sh litecoin), /srv mounted on the second data disk.

set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

die()  { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
log()  { printf '\n==> %s\n' "$*"; }

[[ $EUID -eq 0 ]] || die "run with sudo"
command -v docker >/dev/null || die "docker missing"
docker buildx version >/dev/null 2>&1 || die "docker buildx plugin missing"
command -v git >/dev/null || die "git missing"

# --------------------------------------------------------------------------- .env
if [[ ! -f .env ]]; then
  install -m 0600 env.example .env
  echo "created .env from env.example"
fi
set_env() { # key value: replace or append in .env
  local k="$1" v="$2"
  if grep -qE "^$k=" .env; then
    # use | as sed delimiter; values here never contain |
    sed -i "s|^$k=.*|$k=$v|" .env
  else
    printf '%s=%s\n' "$k" "$v" >> .env
  fi
}
get_env() { grep -E "^$1=" .env | tail -1 | cut -d= -f2-; }

LTC_CONF=/opt/coins/nodes/litecoin/litecoin.conf
[[ -f "$LTC_CONF" ]] || die "$LTC_CONF not found: install backend-litecoin first (blockbook.sh litecoin --install)"
id -u litecoin >/dev/null 2>&1 || die "system user 'litecoin' missing (created by backend-litecoin postinst)"
set_env LITECOIN_UID "$(id -u litecoin)"
set_env LITECOIN_GID "$(id -g litecoin)"
set_env LITECOIN_RPC_USER "$(grep -E '^rpcuser=' "$LTC_CONF" | tail -1 | cut -d= -f2-)"
set_env LITECOIN_RPC_PASS "$(grep -E '^rpcpassword=' "$LTC_CONF" | tail -1 | cut -d= -f2-)"
set_env LITECOIN_RPC_PORT "$(grep -E '^rpcport=' "$LTC_CONF" | tail -1 | cut -d= -f2-)"
[[ -n "$(get_env MEMPOOL_DB_PASSWORD)" ]] || set_env MEMPOOL_DB_PASSWORD "$(openssl rand -hex 24)"
[[ -n "$(get_env MARIADB_ROOT_PASSWORD)" ]] || set_env MARIADB_ROOT_PASSWORD "$(openssl rand -hex 24)"
chmod 0600 .env

MEMPOOL_REPO="$(get_env MEMPOOL_REPO)";   MEMPOOL_COMMIT="$(get_env MEMPOOL_COMMIT)"
ELECTRS_REPO="$(get_env ELECTRS_REPO)";   ELECTRS_COMMIT="$(get_env ELECTRS_COMMIT)"
DATA_ROOT="$(get_env MEMPOOL_DATA_ROOT)"
[[ ${#MEMPOOL_COMMIT} -eq 40 && ${#ELECTRS_COMMIT} -eq 40 ]] || die "pin full 40-char commit SHAs in .env"

# electrs does not need txindex (Blockbook's litecoind has it anyway). It needs RPC and read
# access to <datadir>/blocks, which the litecoin uid has because it owns the datadir.
if ! mountpoint -q /srv; then
  echo "WARNING: /srv is not a separate mount; electrs needs several hundred GB." >&2
fi

# --------------------------------------------------------------------------- data dirs
log "Data directories under $DATA_ROOT"
install -d -m 0755 "$DATA_ROOT"
install -d -m 0750 -o "$(get_env LITECOIN_UID)" -g "$(get_env LITECOIN_GID)" "$DATA_ROOT/electrs"
install -d -m 0750 -o 1000 -g 1000 "$DATA_ROOT/mempool-cache"   # backend image runs as uid 1000
install -d -m 0750 -o 999 -g 999 "$DATA_ROOT/mariadb"           # mariadb image "mysql" uid 999

# --------------------------------------------------------------------------- sources
fetch() { # repo sha dir
  local repo="$1" sha="$2" dir="$3"
  if [[ ! -d "$dir/.git" ]]; then
    install -d "$dir"; git -C "$dir" init -q; git -C "$dir" remote add origin "$repo"
  fi
  git -C "$dir" fetch -q --depth 1 origin "$sha"
  git -C "$dir" checkout -q --force --detach FETCH_HEAD
  git -C "$dir" clean -q -ffdx
  [[ "$(git -C "$dir" rev-parse HEAD)" == "$sha" ]] || die "checkout of $sha failed in $dir"
}
SRC=/opt/build/src
fetch "$ELECTRS_REPO" "$ELECTRS_COMMIT" "$SRC/electrs-ltc"
fetch "$MEMPOOL_REPO" "$MEMPOOL_COMMIT" "$SRC/mempool-ltc"

# --------------------------------------------------------------------------- images
log "Building scrypt/electrs-ltc:$ELECTRS_COMMIT (Rust build, 20-40 min first time)"
docker buildx build --load -t "scrypt/electrs-ltc:$ELECTRS_COMMIT" "$SRC/electrs-ltc"

log "Building scrypt/mempool-backend-ltc:$MEMPOOL_COMMIT"
# Same invocation shape as upstream .github/workflows/docker.yml: Dockerfile in
# docker/backend, with named contexts for the backend sources and the Rust GBT crate.
docker buildx build --load \
  -t "scrypt/mempool-backend-ltc:$MEMPOOL_COMMIT" \
  -f "$SRC/mempool-ltc/docker/backend/Dockerfile" \
  --build-context backend="$SRC/mempool-ltc/backend" \
  --build-context rustgbt="$SRC/mempool-ltc/rust" \
  --build-arg commitHash="${MEMPOOL_COMMIT:0:9}" \
  "$SRC/mempool-ltc/docker/backend"

docker compose config -q
log "Ready. Start with:  sudo docker compose up -d   then follow README.md (checks + timings)."
