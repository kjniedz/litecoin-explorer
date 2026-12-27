#!/usr/bin/env bash
# health.sh - node + Blockbook health check for the scrypt explorer server.
# Dependencies: bash, curl, jq, systemctl, df. Runs as root from scrypt-health.timer.
#
# For each enabled coin in coins.conf it checks:
#   - backend-<coin>.service and blockbook-<coin>.service are active
#   - backend height/headers/IBD via JSON-RPC (creds + port from /opt/coins/nodes/<coin>/<coin>.conf)
#   - Blockbook's indexed height and its view of the backend, via the INTERNAL port
#     (https://127.0.0.1:<internal>/ returns the same JSON as /api and stays up during the
#     initial sync, when the public port may still be closed)
#   - lag vs a public reference height (coins.conf ref_url + ref_filter)
#   - backend version vs coins.conf min_version (security release tracking)
# plus disk usage of the data mounts.
#
# Output: one JSON document written atomically to $STATUS_FILE (default
# /var/lib/scrypt-health/status.json, mode 0644) for the indexer to serve.
# Optional webhook: POSTs when overall state changes, and every WEBHOOK_REPEAT_MIN while bad.
#
# Settings (env, normally from /etc/scrypt/health.env):
#   COINS_CONF=/etc/scrypt/coins.conf      STATUS_FILE=/var/lib/scrypt-health/status.json
#   MAX_REF_LAG=6        blocks behind the public reference before "lagging"
#   MAX_BB_LAG=3         blocks Blockbook may trail its backend before "lagging"
#   MAX_REF_LAG_<coin>=N per-coin override, e.g. MAX_REF_LAG_dogecoin=10
#   DISK_PATHS="/ /opt/coins /var/lib/postgresql /srv"
#   DISK_WARN_PCT=85     DISK_CRIT_PCT=92
#   WEBHOOK_URL=         (Slack/Discord compatible: body has "text" and "content")
#   WEBHOOK_REPEAT_MIN=60
#
# Exit code: 0 when overall ok, 1 otherwise (the systemd unit tolerates both).

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COINS_CONF="${COINS_CONF:-/etc/scrypt/coins.conf}"
[[ -f "$COINS_CONF" ]] || COINS_CONF="$SCRIPT_DIR/coins.conf"
STATUS_FILE="${STATUS_FILE:-/var/lib/scrypt-health/status.json}"
STATE_DIR="${STATE_DIR:-$(dirname "$STATUS_FILE")}"
MAX_REF_LAG="${MAX_REF_LAG:-6}"
MAX_BB_LAG="${MAX_BB_LAG:-3}"
DISK_PATHS="${DISK_PATHS:-/ /opt/coins /var/lib/postgresql /srv}"
DISK_WARN_PCT="${DISK_WARN_PCT:-85}"
DISK_CRIT_PCT="${DISK_CRIT_PCT:-92}"
WEBHOOK_URL="${WEBHOOK_URL:-}"
WEBHOOK_REPEAT_MIN="${WEBHOOK_REPEAT_MIN:-60}"
CURL=(curl -s --max-time 10)
EMPTY='{}'

command -v jq >/dev/null || { echo "jq is required" >&2; exit 2; }
mkdir -p "$STATE_DIR"

# ------------------------------------------------------------------------- helpers
conf_get() { # file key -> last value of key=value
  [[ -r "$1" ]] || return 0
  grep -E "^$2=" "$1" 2>/dev/null | tail -1 | cut -d= -f2-
}

unit_port() { # unit flag -> port from ExecStart (-public=:9134 / -internal=:9034)
  systemctl cat "$1" 2>/dev/null | grep -oE -- "-$2=[^ ]+" | head -1 | sed -E 's/.*:([0-9]+).*/\1/'
}

svc_state() { systemctl is-active "$1" 2>/dev/null || true; }

rpc() { # coin method -> JSON result or empty
  local conf="/opt/coins/nodes/$1/$1.conf" user pass port
  user="$(conf_get "$conf" rpcuser)"; pass="$(conf_get "$conf" rpcpassword)"; port="$(conf_get "$conf" rpcport)"
  [[ -n "$port" ]] || return 0
  "${CURL[@]}" --user "$user:$pass" -H 'content-type: text/plain;' \
    --data-binary "{\"jsonrpc\":\"1.0\",\"id\":\"health\",\"method\":\"$2\",\"params\":[]}" \
    "http://127.0.0.1:$port/" | jq -c '.result // empty' 2>/dev/null
}

version_ge() { # a b -> true if a >= b (sort -V)
  [[ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | head -1)" == "$2" ]]
}

num_or_null() { [[ "${1:-}" =~ ^[0-9]+$ ]] && printf '%s' "$1" || printf 'null'; }

# ------------------------------------------------------------------------- per coin
check_coin() {
  local coin="$1" min_ver="$2" ref_url="$3" ref_filter="$4"
  local be_svc bb_svc bci netinfo be_blocks be_headers be_ibd be_progress be_sub be_ver
  local internal public bbjson bb_height bb_backend bb_insync bb_initial bb_syncmode bb_dbsize bb_version
  local ref_height ref_lag bb_lag state max_lag var
  local -a problems=()

  be_svc="$(svc_state "backend-$coin")"
  bb_svc="$(svc_state "blockbook-$coin")"
  [[ "$be_svc" == "active" ]] || problems+=("backend-$coin.service is ${be_svc:-unknown}")
  [[ "$bb_svc" == "active" ]] || problems+=("blockbook-$coin.service is ${bb_svc:-unknown}")

  bci="$(rpc "$coin" getblockchaininfo)"
  netinfo="$(rpc "$coin" getnetworkinfo)"
  be_blocks="$(jq -r '.blocks // empty' <<<"${bci:-$EMPTY}")"
  be_headers="$(jq -r '.headers // empty' <<<"${bci:-$EMPTY}")"
  # initialblockdownload does not exist on older forks (Dogecoin 1.14); fall back to progress.
  be_ibd="$(jq -r 'if has("initialblockdownload") then .initialblockdownload else ((.verificationprogress // 0) < 0.9999) end' <<<"${bci:-$EMPTY}")"
  [[ -n "$bci" ]] || be_ibd=""
  be_progress="$(jq -r '.verificationprogress // empty' <<<"${bci:-$EMPTY}")"
  be_sub="$(jq -r '.subversion // empty' <<<"${netinfo:-$EMPTY}")"
  be_ver="$(sed -nE 's#^/[^:]+:([0-9][0-9.]*).*#\1#p' <<<"$be_sub")"
  [[ -n "$bci" ]] || problems+=("backend RPC not answering")

  internal="$(unit_port "blockbook-$coin" internal)"
  public="$(unit_port "blockbook-$coin" public)"
  bbjson=""
  if [[ -n "$internal" ]]; then
    bbjson="$("${CURL[@]}" -k "https://127.0.0.1:$internal/" 2>/dev/null)"
    jq -e '.blockbook' >/dev/null 2>&1 <<<"$bbjson" || bbjson="$("${CURL[@]}" "http://127.0.0.1:$internal/" 2>/dev/null)"
    jq -e '.blockbook' >/dev/null 2>&1 <<<"$bbjson" || bbjson=""
  fi
  bb_height="$(jq -r '.blockbook.bestHeight // empty' <<<"${bbjson:-$EMPTY}")"
  bb_backend="$(jq -r '.backend.blocks // empty' <<<"${bbjson:-$EMPTY}")"
  bb_insync="$(jq -r '.blockbook.inSync | if . == null then empty else tostring end' <<<"${bbjson:-$EMPTY}")"
  bb_initial="$(jq -r '.blockbook.initialSync | if . == null then empty else tostring end' <<<"${bbjson:-$EMPTY}")"
  bb_syncmode="$(jq -r '.blockbook.syncMode | if . == null then empty else tostring end' <<<"${bbjson:-$EMPTY}")"
  bb_dbsize="$(jq -r '.blockbook.dbSize // empty' <<<"${bbjson:-$EMPTY}")"
  bb_version="$(jq -r '"\(.blockbook.version // "")@\(.blockbook.gitCommit // "")"' <<<"${bbjson:-$EMPTY}")"
  [[ -n "$bbjson" || "$bb_svc" != "active" ]] || problems+=("blockbook internal API not answering")

  ref_height=""
  if [[ "$ref_url" != "-" && -n "$ref_url" ]]; then
    ref_height="$("${CURL[@]}" -A 'scrypt-health/1' "$ref_url" 2>/dev/null | jq -r "$ref_filter" 2>/dev/null)"
    [[ "$ref_height" =~ ^[0-9]+$ ]] || ref_height=""
  fi

  ref_lag=""; bb_lag=""
  [[ -n "$ref_height" && -n "$be_blocks" ]] && ref_lag=$(( ref_height - be_blocks ))
  [[ -n "$bb_height" && -n "$be_blocks" ]] && bb_lag=$(( be_blocks - bb_height ))

  var="MAX_REF_LAG_$coin"; max_lag="${!var:-$MAX_REF_LAG}"

  # State machine: down > syncing > lagging > outdated > ok
  if [[ "$be_svc" != "active" || "$bb_svc" != "active" || -z "$bci" || -z "$bbjson" ]]; then
    state="down"
  elif [[ "$be_ibd" == "true" ]] || [[ -n "$be_headers" && -n "$be_blocks" && $(( be_headers - be_blocks )) -gt 2 ]] \
       || [[ "$bb_initial" == "true" || "$bb_syncmode" == "true" ]] || [[ -n "$bb_lag" && "$bb_lag" -gt 1000 ]]; then
    state="syncing"
  elif [[ -n "$ref_lag" && "$ref_lag" -gt "$max_lag" ]] || [[ -n "$bb_lag" && "$bb_lag" -gt "$MAX_BB_LAG" ]]; then
    state="lagging"
    [[ -n "$ref_lag" && "$ref_lag" -gt "$max_lag" ]] && problems+=("backend $ref_lag blocks behind reference")
    [[ -n "$bb_lag" && "$bb_lag" -gt "$MAX_BB_LAG" ]] && problems+=("blockbook $bb_lag blocks behind backend")
  else
    state="ok"
  fi
  if [[ "$min_ver" != "-" && -n "$min_ver" && -n "$be_ver" ]] && ! version_ge "$be_ver" "$min_ver"; then
    problems+=("backend version $be_ver is below required $min_ver (security release pending?)")
    [[ "$state" == "ok" || "$state" == "lagging" ]] && state="outdated"
  fi
  [[ -z "$ref_height" && "$ref_url" != "-" ]] && problems+=("reference height unavailable ($ref_url)")

  local probs_json
  if [[ ${#problems[@]} -gt 0 ]]; then
    probs_json="$(printf '%s\n' "${problems[@]}" | jq -R . | jq -sc .)"
  else
    probs_json='[]'
  fi

  jq -nc \
    --arg coin "$coin" --arg state "$state" \
    --arg be_svc "$be_svc" --arg bb_svc "$bb_svc" \
    --argjson be_blocks "$(num_or_null "$be_blocks")" --argjson be_headers "$(num_or_null "$be_headers")" \
    --arg be_ibd "$be_ibd" --arg be_progress "$be_progress" --arg be_sub "$be_sub" --arg be_ver "$be_ver" \
    --arg min_ver "$min_ver" \
    --argjson bb_height "$(num_or_null "$bb_height")" --argjson bb_backend "$(num_or_null "$bb_backend")" \
    --arg bb_insync "$bb_insync" --arg bb_initial "$bb_initial" --argjson bb_dbsize "$(num_or_null "$bb_dbsize")" \
    --arg bb_version "$bb_version" --arg public "$public" --arg internal "$internal" \
    --argjson ref_height "$(num_or_null "$ref_height")" --arg ref_url "$ref_url" \
    --arg ref_lag "$ref_lag" --arg bb_lag "$bb_lag" \
    --argjson problems "$probs_json" '
    def n: if . == "" then null else tonumber end;
    def b: if . == "true" then true elif . == "false" then false else null end;
    { coin: $coin, state: $state, problems: $problems,
      backend: { service: $be_svc, blocks: $be_blocks, headers: $be_headers,
                 initial_block_download: ($be_ibd|b), verification_progress: ($be_progress|n),
                 subversion: $be_sub, version: $be_ver,
                 min_version: (if $min_ver == "-" then null else $min_ver end) },
      blockbook: { service: $bb_svc, best_height: $bb_height, backend_blocks: $bb_backend,
                   in_sync: ($bb_insync|b), initial_sync: ($bb_initial|b), db_size_bytes: $bb_dbsize,
                   version: (if $bb_version == "@" then null else $bb_version end), public_port: ($public|n), internal_port: ($internal|n),
                   lag_behind_backend: ($bb_lag|n) },
      reference: { url: (if $ref_url == "-" then null else $ref_url end), height: $ref_height,
                   backend_lag: ($ref_lag|n) } }'
}

# ------------------------------------------------------------------------- main
coins_json="[]"
while read -r alias _repo _ref min_ver ref_url ref_filter _rest; do
  [[ -z "${alias:-}" || "$alias" == \#* ]] && continue
  one="$(check_coin "$alias" "${min_ver:--}" "${ref_url:--}" "${ref_filter:-.}")"
  coins_json="$(jq -c --argjson one "$one" '. + [$one]' <<<"$coins_json")"
done < <(grep -vE '^[[:space:]]*(#|$)' "$COINS_CONF")

disks_json="[]"
disk_problems="[]"
seen=" "
for p in $DISK_PATHS; do
  [[ -e "$p" ]] || continue
  line="$(df -P -B1 --output=target,size,used,avail,pcent "$p" 2>/dev/null | tail -1)" || continue
  read -r target size used avail pcent <<<"$line"
  [[ "$seen" == *" $target "* ]] && continue
  seen="$seen$target "
  pct="${pcent%\%}"
  level="ok"
  (( pct >= DISK_WARN_PCT )) && level="warn"
  (( pct >= DISK_CRIT_PCT )) && level="crit"
  disks_json="$(jq -c --arg t "$target" --argjson s "$size" --argjson u "$used" --argjson a "$avail" \
    --argjson pct "$pct" --arg l "$level" '. + [{mount:$t,size_bytes:$s,used_bytes:$u,avail_bytes:$a,used_pct:$pct,level:$l}]' <<<"$disks_json")"
  if [[ "$level" != "ok" ]]; then
    disk_problems="$(jq -c --arg m "disk $target at ${pct}% ($level)" '. + [$m]' <<<"$disk_problems")"
  fi
done

status="$(jq -n \
  --arg host "$(hostname)" --arg now "$(date -u +%FT%TZ)" \
  --argjson coins "$coins_json" --argjson disks "$disks_json" --argjson dp "$disk_problems" '
  { generated_at: $now, host: $host,
    ok: (([$coins[] | select(.state != "ok")] | length) == 0
         and ([$disks[] | select(.level == "crit")] | length) == 0),
    summary: ([$coins[] | {key: .coin, value: .state}] | from_entries),
    problems: ([$coins[] | .coin as $c | .problems[] | "\($c): \(.)"] + $dp),
    coins: ([$coins[] | {key: .coin, value: .}] | from_entries),
    disks: $disks }')"

tmp="$(mktemp "$STATE_DIR/.status.XXXXXX")"
printf '%s\n' "$status" > "$tmp"
chmod 0644 "$tmp"
mv -f "$tmp" "$STATUS_FILE"

overall="$(jq -r 'if .ok then "ok" else "bad" end' <<<"$status")"
fingerprint="$(jq -r '"ok=\(.ok);" + ([.summary | to_entries[] | "\(.key)=\(.value)"] | join(",")) + ";" + ([.disks[] | "\(.mount)=\(.level)"] | join(","))' <<<"$status")"

if [[ -n "$WEBHOOK_URL" ]]; then
  last="$(cat "$STATE_DIR/last_fingerprint" 2>/dev/null || true)"
  last_sent="$(cat "$STATE_DIR/last_sent" 2>/dev/null || echo 0)"
  now="$(date +%s)"
  send=0
  [[ "$fingerprint" != "$last" ]] && send=1
  [[ "$overall" == "bad" && $(( now - last_sent )) -ge $(( WEBHOOK_REPEAT_MIN * 60 )) ]] && send=1
  if [[ "$send" == "1" ]]; then
    text="$(jq -r '"[\(.host)] \(if .ok then "OK" else "PROBLEM" end): \(.summary | to_entries | map("\(.key) \(.value)") | join(", "))" + (if (.problems|length) > 0 then "\n- " + (.problems | join("\n- ")) else "" end)' <<<"$status")"
    if jq -nc --arg t "$text" --argjson s "$status" '{text:$t, content:$t, status:$s}' \
        | "${CURL[@]}" -X POST -H 'content-type: application/json' --data-binary @- "$WEBHOOK_URL" >/dev/null; then
      echo "$now" > "$STATE_DIR/last_sent"
    fi
  fi
fi
echo "$fingerprint" > "$STATE_DIR/last_fingerprint"

jq -r '"\(.generated_at) ok=\(.ok) \(.summary | to_entries | map("\(.key)=\(.value)") | join(" "))"' <<<"$status"
[[ "$overall" == "ok" ]]
