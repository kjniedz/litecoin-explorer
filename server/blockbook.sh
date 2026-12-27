#!/usr/bin/env bash
# blockbook.sh - build (and optionally install) Blockbook backend + indexer .deb packages
# with the official Blockbook build process (Makefile targets deb-<coin>, all-<coin>,
# deb-backend-<coin>, deb-blockbook-<coin>; everything runs inside Docker).
#
# Usage:
#   sudo ./blockbook.sh [options] <coin> [<coin>...]
#
# Source selection (default: the coin's line in coins.conf):
#   --repo URL            Blockbook git repo (upstream or fork, e.g. for bellscoin/pepecoin)
#   --ref REF             tag, branch or full commit SHA
#
# What to build:
#   --backend-only        only backend-<coin> (make deb-backend-<coin>)
#   --blockbook-only      only blockbook-<coin> (make deb-blockbook-<coin>)
#   --clean               make all-<coin>: clean + rebuild Docker build images first
#   --portable            PORTABLE=1 RocksDB (needed if the .debs may run on a different CPU)
#   --build-env ENV       BB_BUILD_ENV, default prod (Blockbook defaults to dev; prod is
#                         required for production packages per docs/build.md)
#
# Security-release override (when Trezor has not bumped the coin JSON yet):
#   --backend-version VER   rewrite backend.version and the download/signature URLs in
#                           configs/coins/<coin>.json before building (one coin per run).
#                           Works as-is for gpg-verified backends (Litecoin: the .asc is
#                           checked against the litecoin-releases key baked into the
#                           build image).
#   --backend-sha256 HEX    required with --backend-version for sha256-verified backends
#                           (Dogecoin): the sha256 of the NEW x86_64 tarball, taken from the
#                           project's signed release notes / SHA256SUMS.
#
# After building:
#   --install             apt-get install the new .debs (does NOT start or restart services)
#   --restart             with --install: ordered restart (stop blockbook, stop backend,
#                         install, start backend, wait for RPC, start blockbook)
#
# Environment:
#   COINS_CONF   default /etc/scrypt/coins.conf, falling back to ./coins.conf
#   BUILD_ROOT   default /opt/build  (sources in $BUILD_ROOT/src, packages in $BUILD_ROOT/debs)
#   MAKE_EXTRA   extra make variables, e.g. MAKE_EXTRA="NO_CACHE=true"
#
# Results:
#   $BUILD_ROOT/debs/<coin>/<UTC timestamp>-<commit12>/{*.deb,MANIFEST}
#   $BUILD_ROOT/debs/<coin>/latest -> newest build  (older builds kept for rollback)
#
# Installed layout (from Blockbook configs/environ.json and build/templates, verified @ 9820f29):
#   backend install  /opt/coins/nodes/<coin>       (conf: <coin>.conf, a dpkg conffile)
#   backend data     /opt/coins/data/<coin>/backend
#   blockbook inst.  /opt/coins/blockbook/<coin>   (config/blockchaincfg.json, logs/)
#   blockbook data   /opt/coins/data/<coin>/blockbook/db
#   units            backend-<coin>.service, blockbook-<coin>.service (enabled, not started)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COINS_CONF="${COINS_CONF:-/etc/scrypt/coins.conf}"
[[ -f "$COINS_CONF" ]] || COINS_CONF="$SCRIPT_DIR/coins.conf"
BUILD_ROOT="${BUILD_ROOT:-/opt/build}"
MAKE_EXTRA="${MAKE_EXTRA:-}"

OPT_REPO="" OPT_REF="" WHAT="all" CLEAN=0 PORTABLE=0 BUILD_ENV="prod"
BACKEND_VERSION="" BACKEND_SHA256="" DO_INSTALL=0 DO_RESTART=0
COINS=()

log()  { printf '\n==> %s\n' "$*"; }
warn() { printf 'WARNING: %s\n' "$*" >&2; }
die()  { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
usage() { sed -n '2,/^set -euo/p' "$0" | sed '$d; s/^# \{0,1\}//'; exit "${1:-0}"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo)             OPT_REPO="${2:?}"; shift 2 ;;
    --ref)              OPT_REF="${2:?}"; shift 2 ;;
    --backend-only)     WHAT="backend"; shift ;;
    --blockbook-only)   WHAT="blockbook"; shift ;;
    --clean)            CLEAN=1; shift ;;
    --portable)         PORTABLE=1; shift ;;
    --build-env)        BUILD_ENV="${2:?}"; shift 2 ;;
    --backend-version)  BACKEND_VERSION="${2:?}"; shift 2 ;;
    --backend-sha256)   BACKEND_SHA256="${2:?}"; shift 2 ;;
    --install)          DO_INSTALL=1; shift ;;
    --restart)          DO_RESTART=1; shift ;;
    -h|--help)          usage 0 ;;
    -*)                 die "unknown option $1 (see --help)" ;;
    *)                  COINS+=("$1"); shift ;;
  esac
done

[[ $EUID -eq 0 ]] || die "run as root (sudo): building uses Docker and installing uses apt"
[[ ${#COINS[@]} -gt 0 ]] || usage 1
[[ "$BUILD_ENV" == "prod" || "$BUILD_ENV" == "dev" ]] || die "--build-env must be prod or dev"
command -v docker >/dev/null || die "docker not installed (run bootstrap.sh)"
command -v jq >/dev/null || die "jq not installed"
command -v git >/dev/null || die "git not installed"
if [[ -n "$BACKEND_VERSION" && ${#COINS[@]} -ne 1 ]]; then
  die "--backend-version applies to exactly one coin per run"
fi
if [[ "$CLEAN" == "1" && "$WHAT" != "all" ]]; then
  die "--clean (make all-<coin>) always builds both packages; drop --backend-only/--blockbook-only"
fi
if [[ "$DO_RESTART" == "1" && "$DO_INSTALL" != "1" ]]; then
  die "--restart requires --install"
fi

# coins.conf lookup: prints "repo ref" for a coin alias, or nothing.
conf_lookup() {
  awk -v c="$1" '$1 == c && $0 !~ /^[[:space:]]*#/ { print $2, $3; exit }' "$COINS_CONF"
}

slug() { printf '%s' "$1" | sed -E 's#^[a-z]+://##; s#\.git$##; s#[^A-Za-z0-9._-]+#_#g'; }

# Fetch repo@ref into a clean worktree. Prints the worktree path.
checkout() {
  local repo="$1" ref="$2" dir
  dir="$BUILD_ROOT/src/$(slug "$repo")"
  if [[ ! -d "$dir/.git" ]]; then
    install -d -m 0755 "$dir"
    git -C "$dir" init -q
    git -C "$dir" remote add origin "$repo"
  else
    git -C "$dir" remote set-url origin "$repo"
  fi
  # Works for tags, branches and full commit SHAs (GitHub serves reachable SHAs).
  git -C "$dir" fetch -q --depth 1 --force origin "$ref" >&2 \
    || die "git fetch $repo $ref failed (abbreviated SHAs cannot be fetched; use the full SHA)"
  git -C "$dir" checkout -q --force --detach FETCH_HEAD
  # Wipe previous build outputs and any earlier --backend-version patch.
  git -C "$dir" reset -q --hard
  git -C "$dir" clean -q -ffdx
  printf '%s\n' "$dir"
}

port_in_use_by_other() {
  # $1 port, $2 coin. Warn if something listens on the port and it is not this coin's service.
  local p="$1" coin="$2" line
  line="$(ss -Htlnp "( sport = :$p )" 2>/dev/null | head -1 || true)"
  [[ -z "$line" ]] && return 1
  if systemctl is-active -q "backend-$coin" 2>/dev/null || systemctl is-active -q "blockbook-$coin" 2>/dev/null; then
    return 1
  fi
  printf '%s\n' "$line"
  return 0
}

apply_backend_override() {
  local json="$1" newver="$2" sha="$3" vtype oldver tmp
  vtype="$(jq -r '.backend.verification_type' "$json")"
  oldver="$(jq -r '.backend.version' "$json")"
  [[ "$oldver" != "$newver" ]] || { warn "backend already at $newver, no override needed"; return 0; }
  if [[ "$vtype" == "sha256" && -z "$sha" ]]; then
    die "backend uses verification_type=sha256; pass --backend-sha256 <sha256 of the new x86_64 tarball>"
  fi
  tmp="$(mktemp)"
  # split/join instead of gsub so the dots in versions are not regex wildcards.
  jq --arg o "$oldver" --arg n "$newver" --arg sha "$sha" --arg vt "$vtype" '
    def rv: if type == "string" then (split($o) | join($n)) else . end;
    .backend.version = $n
    | .backend.binary_url |= rv
    | (if $vt == "sha256" then .backend.verification_source = $sha
       else .backend.verification_source |= rv end)
    | (if .backend.platforms then
         .backend.platforms |= with_entries(.value.binary_url |= rv
           | (if $vt == "sha256" then .value.verification_source = "UNSET-arm64-not-overridden"
              else .value.verification_source |= rv end))
       else . end)
  ' "$json" > "$tmp"
  mv "$tmp" "$json"
  echo "backend override: $oldver -> $newver ($vtype)"
  jq -r '.backend | "  binary_url: \(.binary_url)\n  verification_source: \(.verification_source)"' "$json"
  # Fail early if the new tarball URL does not exist.
  curl -fsSIL --max-time 30 "$(jq -r '.backend.binary_url' "$json")" >/dev/null \
    || die "new backend tarball URL is not reachable; check the version string"
}

wait_for_rpc() {
  # $1 coin. Waits until the backend answers getblockchaininfo (warmup can take minutes).
  local coin="$1" conf user pass port _
  conf="/opt/coins/nodes/$coin/$coin.conf"
  [[ -f "$conf" ]] || { warn "no $conf, cannot probe RPC"; return 0; }
  user="$(grep -E '^rpcuser=' "$conf" | tail -1 | cut -d= -f2-)"
  pass="$(grep -E '^rpcpassword=' "$conf" | tail -1 | cut -d= -f2-)"
  port="$(grep -E '^rpcport=' "$conf" | tail -1 | cut -d= -f2-)"
  for _ in $(seq 1 180); do
    if curl -s --max-time 5 --user "$user:$pass" -H 'content-type: text/plain;' \
         --data-binary '{"jsonrpc":"1.0","id":"bb","method":"getblockchaininfo","params":[]}' \
         "http://127.0.0.1:$port/" | jq -e '.result.blocks' >/dev/null 2>&1; then
      echo "backend-$coin RPC is up"
      return 0
    fi
    sleep 10
  done
  warn "backend-$coin RPC not answering after 30 min; not starting blockbook-$coin"
  return 1
}

build_coin() {
  local coin="$1" repo ref dir json commit target outdir stamp pkg_backend pkg_blockbook
  if [[ "$coin" == "bellcoin" ]]; then
    die "'bellcoin' is BELL (y-chan/bellcoin), NOT Bellscoin (BELLS). Use 'bellscoin' from the fork."
  fi
  read -r repo ref <<<"$(conf_lookup "$coin" || true)"
  repo="${OPT_REPO:-${repo:-https://github.com/trezor/blockbook.git}}"
  ref="${OPT_REF:-${ref:-}}"
  [[ -n "$ref" && "$ref" != CHANGE-ME* ]] || die "$coin: no ref (set it in $COINS_CONF or pass --ref)"

  log "$coin: fetching $repo @ $ref"
  dir="$(checkout "$repo" "$ref")"
  commit="$(git -C "$dir" rev-parse HEAD)"
  echo "source: $dir"
  echo "commit: $commit"

  json="$dir/configs/coins/$coin.json"
  [[ -f "$json" ]] || die "$coin: $json not found in $repo@$ref (available: $(find "$dir/configs/coins" -maxdepth 1 -name '*.json' -exec basename {} .json \; | sort | tr '\n' ' ' | head -c 400)...)"

  if [[ -n "$BACKEND_VERSION" ]]; then
    apply_backend_override "$json" "$BACKEND_VERSION" "$BACKEND_SHA256"
  fi

  pkg_backend="$(jq -r '.backend.package_name // empty' "$json")"
  pkg_blockbook="$(jq -r '.blockbook.package_name // empty' "$json")"
  jq -r --arg c "$coin" '"coin:      \(.coin.name) (\(.coin.shortcut)), alias \(.coin.alias)",
    "packages:  \(.backend.package_name) \(.backend.version)-\(.backend.package_revision), \(.blockbook.package_name)",
    "verify:    \(.backend.verification_type)",
    "ports:     blockbook public \(.ports.blockbook_public), internal \(.ports.blockbook_internal), backend rpc \(.ports.backend_rpc), zmq \(.ports.backend_message_queue // "-")"' "$json"
  if [[ "$(jq -r '.coin.alias' "$json")" != "$coin" ]]; then
    die "$coin: coin.alias in $json is $(jq -r '.coin.alias' "$json"); pass the alias"
  fi
  local p
  for p in $(jq -r '.ports | [.blockbook_public, .blockbook_internal, .backend_rpc, .backend_message_queue] | map(select(. != null)) | .[]' "$json"); do
    if port_in_use_by_other "$p" "$coin" >/dev/null; then
      warn "$coin: port $p is already in use by another process (port clash with another coin?)"
    fi
  done

  case "$WHAT" in
    all)       target="deb-$coin" ;;
    backend)   target="deb-backend-$coin" ;;
    blockbook) target="deb-blockbook-$coin" ;;
  esac
  [[ "$CLEAN" == "1" ]] && target="all-$coin"

  log "$coin: make $target (BB_BUILD_ENV=$BUILD_ENV). First run builds the Docker images, ~30-60 min."
  rm -f "$dir"/build/*.deb
  # shellcheck disable=SC2086
  (cd "$dir" && BB_BUILD_ENV="$BUILD_ENV" make BB_BUILD_ENV="$BUILD_ENV" PORTABLE="$PORTABLE" $MAKE_EXTRA "$target")

  stamp="$(date -u +%Y%m%dT%H%M%SZ)-${commit:0:12}"
  outdir="$BUILD_ROOT/debs/$coin/$stamp"
  install -d -m 0755 "$outdir"
  shopt -s nullglob
  local debs=()
  [[ "$WHAT" != "blockbook" && -n "$pkg_backend" ]] && debs+=("$dir"/build/"${pkg_backend}"_*.deb)
  [[ "$WHAT" != "backend" && -n "$pkg_blockbook" ]] && debs+=("$dir"/build/"${pkg_blockbook}"_*.deb)
  shopt -u nullglob
  [[ ${#debs[@]} -gt 0 ]] || die "$coin: no packages found in $dir/build"
  cp -f "${debs[@]}" "$outdir/"
  {
    echo "coin=$coin"
    echo "repo=$repo"
    echo "ref=$ref"
    echo "commit=$commit"
    echo "build_env=$BUILD_ENV"
    echo "portable=$PORTABLE"
    echo "backend_version=$(jq -r '.backend.version' "$json")"
    echo "backend_override=${BACKEND_VERSION:-none}"
    echo "built_at=$(date -u +%FT%TZ)"
    echo "host=$(hostname)"
    echo "--- sha256"
    (cd "$outdir" && sha256sum ./*.deb)
  } > "$outdir/MANIFEST"
  ln -sfn "$outdir" "$BUILD_ROOT/debs/$coin/latest"
  echo "packages in $outdir:"
  ls -1 "$outdir"

  if [[ "$DO_INSTALL" == "1" ]]; then
    install_coin "$coin" "$outdir"
  fi
}

install_coin() {
  local coin="$1" outdir="$2" was_backend=0 was_bb=0
  local -a files
  mapfile -t files < <(ls -1 "$outdir"/*.deb)
  if [[ "$DO_RESTART" == "1" ]]; then
    systemctl is-active -q "blockbook-$coin" 2>/dev/null && was_bb=1
    systemctl is-active -q "backend-$coin" 2>/dev/null && was_backend=1
    log "$coin: stopping blockbook-$coin then backend-$coin (graceful, up to 5 min each)"
    systemctl stop "blockbook-$coin" 2>/dev/null || true
    if [[ "$WHAT" != "blockbook" ]]; then systemctl stop "backend-$coin" 2>/dev/null || true; fi
  fi
  log "$coin: installing ${files[*]##*/}"
  # --reinstall: Blockbook's package version (0.6.0) does not change between master
  # commits, so apt would otherwise skip it. force-confold keeps local edits to
  # <coin>.conf / blockchaincfg.json; check for *.dpkg-dist files afterwards.
  apt-get install -y --reinstall --allow-downgrades \
    -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold "${files[@]}"
  find /opt/coins/nodes/"$coin" /opt/coins/blockbook/"$coin" -maxdepth 2 -name '*.dpkg-dist' 2>/dev/null \
    | sed 's/^/NOTE: new upstream config available, diff it: /' || true
  if [[ "$DO_RESTART" == "1" ]]; then
    if [[ "$WHAT" != "blockbook" ]]; then
      if [[ "$was_backend" == "1" ]]; then
        systemctl start "backend-$coin"
        wait_for_rpc "$coin" || return 0
      else
        echo "backend-$coin was not running before; leaving it stopped"
      fi
    fi
    if [[ "$was_bb" == "1" ]]; then
      systemctl start "blockbook-$coin"
      echo "blockbook-$coin started"
    else
      echo "blockbook-$coin was not running before; leaving it stopped"
    fi
  else
    cat <<EOF
Installed. Services were NOT started or restarted. To (re)start in the safe order:
  sudo systemctl stop blockbook-$coin
  sudo systemctl restart backend-$coin     # wait until RPC answers (see README)
  sudo systemctl start blockbook-$coin
EOF
  fi
}

install -d -m 0755 "$BUILD_ROOT/src" "$BUILD_ROOT/debs"
for c in "${COINS[@]}"; do
  build_coin "$c"
done
log "All done"
