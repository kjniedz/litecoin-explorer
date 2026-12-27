#!/usr/bin/env bash
# bootstrap.sh - idempotent host setup for the scrypt explorer server.
# Target: Ubuntu 24.04 LTS, run as root (or via sudo) on a fresh box. Safe to re-run.
#
# What it does:
#   admin user + sudo, SSH hardening (key only), ufw (deny inbound except SSH),
#   fail2ban, unattended-upgrades (security only, no auto reboot, no auto restart of
#   coin services), chrony, sysctl/ulimit tuning, swap, Docker (needed by the official
#   Blockbook build), PostgreSQL 16 bound to localhost, base directories.
#
# What it does NOT do: partition disks. Do that first (see DISK LAYOUT below and README).
#
# Settings (environment variables):
#   ADMIN_USER=kyle          non-root sudo user that gets root's authorized_keys
#   SSH_PORT=22              SSH port (ufw rule follows it)
#   SWAP_GB=16               swapfile size when the box has no swap at all
#   INSTALL_DOCKER=1         0 to skip Docker
#   INSTALL_POSTGRES=1       0 to skip PostgreSQL
#   PG_SHARED_BUFFERS=4GB    Postgres memory knobs (box is shared with nodes + Blockbook)
#   PG_EFFECTIVE_CACHE=16GB
#   SKIP_UPGRADE=0           1 to skip apt full-upgrade
#
# Usage:  sudo ADMIN_USER=kyle ./bootstrap.sh
#
# ---------------------------------------------------------------------------------------
# DISK LAYOUT (do this BEFORE running this script; guidance only, nothing here touches disks)
#
# Box: 2 x 2 TB NVMe. Rough phase 1 + 2 need is 1.1 to 1.4 TB for nodes + Blockbook today,
# plus several hundred GB more if the optional mempool/electrs stack is added, plus growth.
# RAID1 gives only ~1.9 TB usable, which is tight within a year. Recommended:
#
#   Option B (recommended): mirror only the OS, keep the data halves separate, use LVM.
#     1. Install the OS with software RAID1 on SMALL partitions only. Hetzner installimage:
#          SWRAID 1
#          SWRAIDLEVEL 1
#          PART /boot ext4 1G
#          PART /     ext4 100G
#        and leave the rest of both disks unpartitioned (do not add "PART ... all", or
#        installimage mirrors that too). OVH: same idea in the custom partitioning UI.
#     2. After first boot, create one partition in the free space of each disk
#        (e.g. with parted or sgdisk), then:
#       nvme0n1pX (rest of disk 0) -> pvcreate -> vgcreate vg0 -> lvcreate -l 90%VG -n coins vg0
#           mkfs.ext4 /dev/vg0/coins ; mount at /opt/coins      (nodes + Blockbook indexes)
#       nvme1n1pX (rest of disk 1) -> pvcreate -> vgcreate vg1
#           lvcreate -L 300G -n pg  vg1 ; mount at /var/lib/postgresql   (indexer DB)
#           lvcreate -l 80%FREE -n srv vg1 ; mount at /srv   (electrs, mempool, local backups)
#     Leave ~10% of each VG unallocated: LVM snapshots of the Blockbook DB need it
#     (see README "Backup and restore"). Add the mounts to /etc/fstab with UUIDs and
#     "noatime". Losing one data disk loses that disk's data only; it is reproducible
#     (resync or restore from off-box snapshot). The OS survives a single disk failure.
#
#   Option A: full RAID1 (mdadm) + LVM on top. Simplest, survives a disk failure with no
#     resync, but only ~1.9 TB usable. Choose this only if you buy 2 x 4 TB instead.
#
# Use ext4 or xfs. Do not put RocksDB (Blockbook) on btrfs with CoW enabled.
# ---------------------------------------------------------------------------------------

set -euo pipefail

ADMIN_USER="${ADMIN_USER:-kyle}"
SSH_PORT="${SSH_PORT:-22}"
SWAP_GB="${SWAP_GB:-16}"
INSTALL_DOCKER="${INSTALL_DOCKER:-1}"
INSTALL_POSTGRES="${INSTALL_POSTGRES:-1}"
PG_VERSION=16
PG_SHARED_BUFFERS="${PG_SHARED_BUFFERS:-4GB}"
PG_EFFECTIVE_CACHE="${PG_EFFECTIVE_CACHE:-16GB}"
SKIP_UPGRADE="${SKIP_UPGRADE:-0}"

log()  { printf '\n==> %s\n' "$*"; }
warn() { printf 'WARNING: %s\n' "$*" >&2; }
die()  { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

# Write $2 to file $1 only if content differs. Returns 0 if changed, 1 if unchanged.
write_if_changed() {
  local path="$1" content="$2" mode="${3:-0644}"
  if [[ -f "$path" ]] && [[ "$(cat "$path")" == "$content" ]]; then
    return 1
  fi
  install -d -m 0755 "$(dirname "$path")"
  printf '%s\n' "$content" > "$path.tmp.$$"
  chmod "$mode" "$path.tmp.$$"
  mv -f "$path.tmp.$$" "$path"
  return 0
}

[[ $EUID -eq 0 ]] || die "run as root (sudo $0)"
[[ "$ADMIN_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] || die "invalid ADMIN_USER: $ADMIN_USER"
[[ "$SSH_PORT" =~ ^[0-9]+$ ]] || die "invalid SSH_PORT: $SSH_PORT"

# shellcheck disable=SC1091
. /etc/os-release
if [[ "${ID:-}" != "ubuntu" || "${VERSION_ID:-}" != "24.04" ]]; then
  warn "expected Ubuntu 24.04, found ${PRETTY_NAME:-unknown}; continuing anyway"
fi

export DEBIAN_FRONTEND=noninteractive
APT_OPTS=(-y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)

# ---------------------------------------------------------------------------- packages
log "Base packages"
apt-get update
if [[ "$SKIP_UPGRADE" != "1" ]]; then
  apt-get "${APT_OPTS[@]}" full-upgrade
fi
apt-get "${APT_OPTS[@]}" install \
  ca-certificates curl gnupg jq git make rsync zstd pigz tmux htop iotop sysstat \
  nvme-cli smartmontools lvm2 ufw fail2ban python3-systemd unattended-upgrades \
  needrestart chrony openssl

# ---------------------------------------------------------------------------- admin user
log "Admin user: $ADMIN_USER"
if ! id -u "$ADMIN_USER" >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" "$ADMIN_USER"
fi
usermod -aG sudo "$ADMIN_USER"
ADMIN_HOME="$(getent passwd "$ADMIN_USER" | cut -d: -f6)"
install -d -m 0700 -o "$ADMIN_USER" -g "$ADMIN_USER" "$ADMIN_HOME/.ssh"
AK="$ADMIN_HOME/.ssh/authorized_keys"
if [[ ! -s "$AK" && -s /root/.ssh/authorized_keys ]]; then
  cp /root/.ssh/authorized_keys "$AK"
  echo "copied /root/.ssh/authorized_keys to $AK"
fi
if [[ -f "$AK" ]]; then
  chown "$ADMIN_USER:$ADMIN_USER" "$AK"
  chmod 0600 "$AK"
fi
# Key-only login means the admin has no password, so sudo must not ask for one.
# Trade-off: anyone with the SSH key is root. Protect the key (hardware key / passphrase).
SUDOERS="/etc/sudoers.d/90-$ADMIN_USER"
printf '%s ALL=(ALL) NOPASSWD:ALL\n' "$ADMIN_USER" > "$SUDOERS.new"
chmod 0440 "$SUDOERS.new"
if visudo -cf "$SUDOERS.new" >/dev/null; then
  mv -f "$SUDOERS.new" "$SUDOERS"
else
  rm -f "$SUDOERS.new"; die "sudoers validation failed"
fi

# ---------------------------------------------------------------------------- SSH
log "SSH hardening (port $SSH_PORT, key only, no root login)"
ADMIN_HAS_KEY=0
if [[ -s "$AK" ]] && grep -qE '^(ssh-|ecdsa-|sk-)' "$AK"; then ADMIN_HAS_KEY=1; fi
# sshd uses the FIRST value it sees for most keywords and reads sshd_config.d/*.conf in
# lexical order, so this file must sort before cloud-init's 50-cloud-init.conf (which
# often sets PasswordAuthentication yes).
SSHD_DROPIN=/etc/ssh/sshd_config.d/00-scrypt-hardening.conf
if [[ "$ADMIN_HAS_KEY" == "1" ]]; then
  SSHD_CONTENT="# managed by bootstrap.sh
Port $SSH_PORT
PubkeyAuthentication yes
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitEmptyPasswords no
PermitRootLogin no
AuthenticationMethods publickey
AllowUsers $ADMIN_USER
MaxAuthTries 3
LoginGraceTime 30
X11Forwarding no
AllowAgentForwarding no
ClientAliveInterval 300
ClientAliveCountMax 2"
else
  warn "$ADMIN_USER has no SSH key in $AK. Leaving root login enabled (key only) so you"
  warn "are not locked out. Add a key and re-run this script."
  SSHD_CONTENT="# managed by bootstrap.sh (SAFE MODE: admin key missing)
Port $SSH_PORT
PubkeyAuthentication yes
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitEmptyPasswords no
PermitRootLogin prohibit-password
X11Forwarding no"
fi
SSH_CHANGED=0
if write_if_changed "$SSHD_DROPIN" "$SSHD_CONTENT" 0644; then SSH_CHANGED=1; fi
if ! sshd -t; then
  rm -f "$SSHD_DROPIN"
  die "sshd config test failed; removed $SSHD_DROPIN"
fi
if [[ "$SSH_CHANGED" == "1" ]]; then
  # Ubuntu 24.04 uses socket activation; a generator derives the listen port from
  # sshd_config, so reload units and restart the socket as well as the service.
  systemctl daemon-reload
  if systemctl is-enabled ssh.socket >/dev/null 2>&1; then
    systemctl restart ssh.socket
  fi
  systemctl restart ssh.service || systemctl restart ssh
  echo "sshd reloaded. KEEP THIS SESSION OPEN and test a new login as $ADMIN_USER on port $SSH_PORT."
fi

# ---------------------------------------------------------------------------- firewall
log "ufw: default deny inbound, allow SSH only"
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw limit "${SSH_PORT}/tcp" comment 'ssh' >/dev/null
if [[ "$SSH_PORT" != "22" ]]; then
  ufw delete limit 22/tcp >/dev/null 2>&1 || true
  ufw delete allow 22/tcp >/dev/null 2>&1 || true
fi
ufw --force enable >/dev/null
ufw status verbose
# Note: Docker-published ports (-p) bypass ufw via iptables DNAT. Nothing in this kit
# publishes ports: the Blockbook build containers publish none, and mempool/ uses
# network_mode: host with 127.0.0.1 binds. Keep it that way.

# ---------------------------------------------------------------------------- fail2ban
log "fail2ban (sshd jail, systemd journal backend)"
F2B_CHANGED=0
if write_if_changed /etc/fail2ban/jail.d/scrypt.local "[DEFAULT]
bantime  = 1h
findtime = 10m
maxretry = 5
backend  = systemd

[sshd]
enabled = true
port    = $SSH_PORT"; then F2B_CHANGED=1; fi
systemctl enable fail2ban >/dev/null 2>&1
if [[ "$F2B_CHANGED" == "1" ]]; then systemctl restart fail2ban; else systemctl start fail2ban; fi

# ---------------------------------------------------------------------------- updates
log "unattended-upgrades (security only, no automatic reboot)"
write_if_changed /etc/apt/apt.conf.d/20auto-upgrades 'APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";' || true
write_if_changed /etc/apt/apt.conf.d/52scrypt-unattended 'Unattended-Upgrade::Automatic-Reboot "false";
Unattended-Upgrade::Remove-Unused-Kernel-Packages "true";
Unattended-Upgrade::Remove-Unused-Dependencies "true";' || true
# needrestart can restart services after library upgrades. Never let it bounce a coin
# node or Blockbook: an interrupted Blockbook initial (bulk) import can force a full
# resync. Restart those by hand in a maintenance window.
# shellcheck disable=SC2016  # Perl config, $nrconf must stay literal
write_if_changed /etc/needrestart/conf.d/50-scrypt.conf '# managed by bootstrap.sh
$nrconf{override_rc}{qr(^backend-.+)} = 0;
$nrconf{override_rc}{qr(^blockbook-.+)} = 0;
$nrconf{override_rc}{qr(^cloudflared)} = 0;' || true
systemctl enable --now unattended-upgrades >/dev/null 2>&1 || true

# ---------------------------------------------------------------------------- time
log "chrony"
systemctl disable --now systemd-timesyncd >/dev/null 2>&1 || true
systemctl enable --now chrony >/dev/null 2>&1 || systemctl enable --now chronyd >/dev/null 2>&1 || true

# ---------------------------------------------------------------------------- kernel / limits
log "sysctl and ulimit tuning"
# Blockbook/RocksDB keep many files open. The packaged units already set
# LimitNOFILE=500000 (blockbook) and 2000000 (backend); the kernel must allow that.
SYSCTL_CHANGED=0
if write_if_changed /etc/sysctl.d/90-scrypt.conf "# managed by bootstrap.sh
vm.swappiness = 10
vm.dirty_background_ratio = 5
vm.dirty_ratio = 15
vm.max_map_count = 262144
fs.file-max = 4194304
fs.inotify.max_user_watches = 524288
net.core.somaxconn = 4096
net.ipv4.tcp_max_syn_backlog = 4096
net.core.rmem_max = 7500000
net.core.wmem_max = 7500000"; then SYSCTL_CHANGED=1; fi
# (rmem/wmem_max are the values cloudflared recommends for QUIC buffers.)
# fs.nr_open must be >= the backend's LimitNOFILE=2000000. systemd usually raises it at
# boot already; only raise it here, never lower it.
NR_OPEN_CUR="$(cat /proc/sys/fs/nr_open)"
if (( NR_OPEN_CUR < 2097152 )); then
  write_if_changed /etc/sysctl.d/91-scrypt-nr-open.conf "fs.nr_open = 2097152" || true
  SYSCTL_CHANGED=1
fi
if [[ "$SYSCTL_CHANGED" == "1" ]]; then sysctl --system >/dev/null; fi
write_if_changed /etc/security/limits.d/90-scrypt.conf "# managed by bootstrap.sh (interactive sessions; services use LimitNOFILE)
*    soft nofile 65536
*    hard nofile 1048576
root soft nofile 65536
root hard nofile 1048576" || true

# ---------------------------------------------------------------------------- swap
log "Swap"
if [[ -z "$(swapon --show --noheadings)" ]]; then
  if [[ ! -f /swapfile ]]; then
    fallocate -l "${SWAP_GB}G" /swapfile
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
  fi
  swapon /swapfile
  grep -qE '^/swapfile\s' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo "enabled ${SWAP_GB}G /swapfile"
else
  swapon --show
fi

# ---------------------------------------------------------------------------- docker
if [[ "$INSTALL_DOCKER" == "1" ]]; then
  log "Docker (official repo; the Blockbook build runs entirely in Docker)"
  if ! command -v docker >/dev/null 2>&1; then
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
      > /etc/apt/sources.list.d/docker.list
    apt-get update
    apt-get "${APT_OPTS[@]}" install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  fi
  # Keep container logs bounded.
  if write_if_changed /etc/docker/daemon.json '{
  "log-driver": "json-file",
  "log-opts": { "max-size": "50m", "max-file": "5" }
}'; then systemctl restart docker; fi
  systemctl enable --now docker >/dev/null 2>&1
  # Not adding $ADMIN_USER to the docker group on purpose (docker group = root).
  # Run blockbook.sh and mempool/setup.sh with sudo.
fi

# ---------------------------------------------------------------------------- postgres
if [[ "$INSTALL_POSTGRES" == "1" ]]; then
  log "PostgreSQL $PG_VERSION (localhost only)"
  if ! mountpoint -q /var/lib/postgresql; then
    warn "/var/lib/postgresql is not a separate mount. Fine for testing; for production"
    warn "mount the vg1/pg LV there BEFORE first install (see DISK LAYOUT above)."
  fi
  # Ubuntu 24.04 ships PostgreSQL 16 in main.
  apt-get "${APT_OPTS[@]}" install "postgresql-$PG_VERSION" postgresql-client-common
  PG_CONF_DIR="/etc/postgresql/$PG_VERSION/main/conf.d"
  install -d -m 0755 -o postgres -g postgres "$PG_CONF_DIR"
  PG_CHANGED=0
  if write_if_changed "$PG_CONF_DIR/90-scrypt.conf" "# managed by bootstrap.sh
listen_addresses = 'localhost'
port = 5432
password_encryption = 'scram-sha-256'
max_connections = 100
shared_buffers = $PG_SHARED_BUFFERS
effective_cache_size = $PG_EFFECTIVE_CACHE
work_mem = 64MB
maintenance_work_mem = 2GB
wal_compression = on
max_wal_size = 8GB
min_wal_size = 1GB
checkpoint_completion_target = 0.9
random_page_cost = 1.1
effective_io_concurrency = 200
log_min_duration_statement = 2000"; then PG_CHANGED=1; fi
  systemctl enable postgresql >/dev/null 2>&1
  if [[ "$PG_CHANGED" == "1" ]]; then systemctl restart postgresql; else systemctl start postgresql; fi
  # Ubuntu's default pg_hba.conf only allows local socket + 127.0.0.1/::1, which is what
  # we want. Verify nothing listens beyond loopback:
  ss -Htlnp '( sport = :5432 )' || true
  echo "Next: create the indexer role/db with postgres.sql (see README step 5)."
fi

# ---------------------------------------------------------------------------- directories
log "Directories"
if ! mountpoint -q /opt/coins; then
  warn "/opt/coins is not a separate mount. Blockbook packages install and store ALL"
  warn "chain data there (/opt/coins/nodes, /opt/coins/blockbook, /opt/coins/data)."
  warn "Mount the big data volume at /opt/coins before installing any coin package."
fi
install -d -m 0755 /opt/coins /opt/build /etc/scrypt /etc/blockbook
install -d -m 0755 /var/lib/scrypt-health
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ ! -f /etc/blockbook/blockbook.env && -f "$SCRIPT_DIR/blockbook.env.example" ]]; then
  install -m 0600 -o root -g root "$SCRIPT_DIR/blockbook.env.example" /etc/blockbook/blockbook.env
  echo "installed /etc/blockbook/blockbook.env from template"
fi
if [[ ! -f /etc/scrypt/coins.conf && -f "$SCRIPT_DIR/coins.conf" ]]; then
  install -m 0644 "$SCRIPT_DIR/coins.conf" /etc/scrypt/coins.conf
  echo "installed /etc/scrypt/coins.conf from template"
fi

log "Done"
cat <<EOF
Summary:
  admin user ........ $ADMIN_USER (key present: $ADMIN_HAS_KEY)
  ssh ............... port $SSH_PORT, key only
  firewall .......... $(ufw status | head -1)
  swap .............. $(swapon --show --noheadings | awk '{print $1" "$3}' | tr '\n' ' ')
  docker ............ $(command -v docker >/dev/null && docker --version || echo skipped)
  postgres .......... $(command -v psql >/dev/null && psql --version || echo skipped)
Next: README step 3 (build and install Blockbook packages).
EOF
