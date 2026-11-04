#!/usr/bin/env bash
# Lean, re-runnable iTop installer for the Bhaddru VM (e2-micro, ~1 GB RAM + 2 GB swap).
# Usage: sudo bash deploy/itop/install.sh
# Serves iTop on 127.0.0.1:8090 only (through the existing Caddy). Not public.
set -euo pipefail

# ---- Settings (override via environment) -----------------------------------
# By default the script installs the latest stable iTop release from GitHub
# (Combodo/iTop) and verifies the zip against the SHA-256 digest GitHub
# publishes for that release asset. Pin a release with ITOP_TAG=<tag>, or
# give ITOP_URL + ITOP_SHA256 yourself (e.g. a SourceForge mirror).
ITOP_TAG="${ITOP_TAG:-}"
ITOP_URL="${ITOP_URL:-}"
ITOP_SHA256="${ITOP_SHA256:-}"
ITOP_VERSION="${ITOP_VERSION:-}"
ITOP_DIR="${ITOP_DIR:-/var/www/itop}"
ITOP_PORT="${ITOP_PORT:-8090}"
DB_NAME="${DB_NAME:-itop}"
DB_USER="${DB_USER:-itop}"
ENV_FILE=/etc/itsm/env
BACKUP_DIR=/var/backups/itsm
CADDYFILE=/etc/caddy/Caddyfile
CADDY_SNIPPET=/etc/caddy/conf.d/itsm.caddy
IMPORT_LINE='import /etc/caddy/conf.d/*.caddy'

log() { printf '\n==> %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run as root: sudo bash $0"
command -v apt-get >/dev/null || die "this script needs a Debian/Ubuntu system"
command -v caddy >/dev/null || die "caddy not found; install the Bhaddru agent first"
[ -f "$CADDYFILE" ] || die "$CADDYFILE not found; install the Bhaddru agent first"

# ---- Packages ---------------------------------------------------------------
log "Installing packages (PHP-FPM, MariaDB)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
  mariadb-server php-fpm php-cli php-mysql php-xml php-mbstring php-gd php-soap \
  php-zip php-ldap php-curl php-intl unzip curl ca-certificates openssl

PHP_VER="$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;')"
PHP_SOCK="/run/php/php${PHP_VER}-fpm.sock"
FPM_SVC="php${PHP_VER}-fpm"
POOL_DIR="/etc/php/${PHP_VER}/fpm/pool.d"
[ -d "$POOL_DIR" ] || die "PHP-FPM pool dir $POOL_DIR not found"
log "Using PHP ${PHP_VER}"

# ---- MariaDB tuning ---------------------------------------------------------
log "Tuning MariaDB for low memory"
mkdir -p /etc/mysql/mariadb.conf.d
cat > /tmp/itsm-mariadb.$$ <<'CNF'
# Managed by deploy/itop/install.sh
[mysqld]
innodb_buffer_pool_size = 64M
innodb_log_buffer_size  = 4M
performance_schema      = OFF
max_connections         = 20
thread_cache_size       = 4
table_open_cache        = 256
key_buffer_size         = 8M
tmp_table_size          = 16M
max_heap_table_size     = 16M
max_allowed_packet      = 16M
skip-name-resolve
character-set-server    = utf8mb4
collation-server        = utf8mb4_unicode_ci
CNF
if ! cmp -s /tmp/itsm-mariadb.$$ /etc/mysql/mariadb.conf.d/99-itsm-lean.cnf 2>/dev/null; then
  install -m 644 /tmp/itsm-mariadb.$$ /etc/mysql/mariadb.conf.d/99-itsm-lean.cnf
  MARIADB_CHANGED=1
else
  MARIADB_CHANGED=0
fi
rm -f /tmp/itsm-mariadb.$$
systemctl enable mariadb >/dev/null 2>&1 || true
if [ "$MARIADB_CHANGED" -eq 1 ]; then systemctl restart mariadb; else systemctl start mariadb; fi

# ---- PHP-FPM tuning (dedicated small pool, default pool removed) ------------
log "Configuring PHP-FPM pool (ondemand, 3 children, small opcache)"
CADDY_USER=www-data
id caddy >/dev/null 2>&1 && CADDY_USER=caddy
cat > "${POOL_DIR}/itop.conf" <<CNF
; Managed by deploy/itop/install.sh
[itop]
user = www-data
group = www-data
listen = ${PHP_SOCK}
listen.owner = ${CADDY_USER}
listen.group = www-data
listen.mode = 0660
pm = ondemand
pm.max_children = 3
pm.process_idle_timeout = 20s
pm.max_requests = 200
php_admin_value[memory_limit] = 256M
php_admin_value[upload_max_filesize] = 10M
php_admin_value[post_max_size] = 12M
php_admin_value[max_execution_time] = 300
php_admin_value[max_input_vars] = 5000
php_admin_value[opcache.enable] = 1
php_admin_value[opcache.memory_consumption] = 32
php_admin_value[opcache.interned_strings_buffer] = 4
php_admin_value[opcache.max_accelerated_files] = 4000
php_admin_value[opcache.validate_timestamps] = 1
php_admin_value[opcache.revalidate_freq] = 60
CNF
# Disable the stock pool ("www") so only one pool exists
if [ -f "${POOL_DIR}/www.conf" ]; then
  mv "${POOL_DIR}/www.conf" "${POOL_DIR}/www.conf.disabled-by-itsm"
fi
"php-fpm${PHP_VER}" -t >/dev/null 2>&1 || die "php-fpm config test failed"
systemctl enable "$FPM_SVC" >/dev/null 2>&1 || true
systemctl restart "$FPM_SVC"

# ---- Secrets and database ---------------------------------------------------
log "Preparing database and credentials"
install -d -m 700 /etc/itsm
NEW_PASSWORD=0
if [ -f "$ENV_FILE" ] && grep -q '^ITSM_DB_PASS=' "$ENV_FILE"; then
  # shellcheck disable=SC1090
  . "$ENV_FILE"
else
  ITSM_DB_PASS="$(openssl rand -hex 24)"
  NEW_PASSWORD=1
fi
ITSM_DB_NAME="$DB_NAME"; ITSM_DB_USER="$DB_USER"
umask 077
{
  # Keep unrelated keys others may have added
  [ -f "$ENV_FILE" ] && grep -vE '^ITSM_DB_(NAME|USER|HOST|PASS)=' "$ENV_FILE" || true
  echo "ITSM_DB_HOST=127.0.0.1"
  echo "ITSM_DB_NAME=${ITSM_DB_NAME}"
  echo "ITSM_DB_USER=${ITSM_DB_USER}"
  echo "ITSM_DB_PASS=${ITSM_DB_PASS}"
} > "${ENV_FILE}.new"
chmod 600 "${ENV_FILE}.new"
chown root:root "${ENV_FILE}.new"
mv "${ENV_FILE}.new" "$ENV_FILE"
umask 022

# Credentials go via stdin, not the process list. Password is hex-only, so quoting is safe.
mariadb <<SQL
CREATE DATABASE IF NOT EXISTS \`${ITSM_DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '${ITSM_DB_USER}'@'127.0.0.1' IDENTIFIED BY '${ITSM_DB_PASS}';
CREATE USER IF NOT EXISTS '${ITSM_DB_USER}'@'localhost' IDENTIFIED BY '${ITSM_DB_PASS}';
ALTER USER '${ITSM_DB_USER}'@'127.0.0.1' IDENTIFIED BY '${ITSM_DB_PASS}';
ALTER USER '${ITSM_DB_USER}'@'localhost' IDENTIFIED BY '${ITSM_DB_PASS}';
GRANT ALL PRIVILEGES ON \`${ITSM_DB_NAME}\`.* TO '${ITSM_DB_USER}'@'127.0.0.1';
GRANT ALL PRIVILEGES ON \`${ITSM_DB_NAME}\`.* TO '${ITSM_DB_USER}'@'localhost';
FLUSH PRIVILEGES;
SQL

# ---- iTop files -------------------------------------------------------------
MARKER="${ITOP_DIR}/.itsm-version"
resolve_release() {
  # Fills ITOP_URL, ITOP_SHA256 and ITOP_VERSION from the GitHub release API.
  local api json
  if [ -n "$ITOP_TAG" ]; then
    api="https://api.github.com/repos/Combodo/iTop/releases/tags/${ITOP_TAG}"
  else
    api="https://api.github.com/repos/Combodo/iTop/releases/latest"
  fi
  json="$(curl -fsSL --retry 3 -H 'Accept: application/vnd.github+json' "$api")" \
    || die "could not read iTop release info from $api"
  # php-cli is installed above; use it to parse the JSON (no jq needed).
  local out
  # shellcheck disable=SC2016  # PHP code: the $vars belong to PHP
  out="$(printf '%s' "$json" | php -r '
    $r = json_decode(stream_get_contents(STDIN), true);
    foreach (($r["assets"] ?? []) as $a) {
      if (preg_match("/^iTop-.*\\.zip$/", $a["name"])) {
        $d = $a["digest"] ?? "";
        echo $r["tag_name"], "\n", $a["browser_download_url"], "\n", preg_replace("/^sha256:/", "", $d), "\n";
        exit(0);
      }
    }
    exit(1);')" || die "no iTop-*.zip asset found in the release at $api"
  ITOP_VERSION="$(printf '%s\n' "$out" | sed -n 1p)"
  ITOP_URL="$(printf '%s\n' "$out" | sed -n 2p)"
  ITOP_SHA256="$(printf '%s\n' "$out" | sed -n 3p)"
}
if [ -f "$MARKER" ]; then
  log "iTop $(cat "$MARKER") already installed in ${ITOP_DIR}; skipping download (upgrades are manual, see README)"
elif [ -f "${ITOP_DIR}/conf/production/config-itop.php" ]; then
  log "iTop is already configured in ${ITOP_DIR}; not touching it (upgrades are manual, see README)"
else
  if [ -z "$ITOP_URL" ]; then
    resolve_release
  fi
  [ -n "$ITOP_VERSION" ] || ITOP_VERSION="custom"
  log "Downloading iTop ${ITOP_VERSION}"
  WORK="$(mktemp -d)"
  trap 'rm -rf "$WORK"' EXIT
  mkdir "$WORK/dl" "$WORK/x"
  curl -fL --retry 3 -o "$WORK/dl/itop.zip" "$ITOP_URL"
  if [ -n "$ITOP_SHA256" ]; then
    echo "${ITOP_SHA256}  $WORK/dl/itop.zip" | sha256sum -c - >/dev/null \
      || die "checksum mismatch for downloaded iTop archive"
    echo "Checksum OK"
  elif [ "${ITOP_ALLOW_UNVERIFIED:-0}" = "1" ]; then
    echo "WARNING: no SHA-256 available; archive not verified (ITOP_ALLOW_UNVERIFIED=1)" >&2
  else
    die "no SHA-256 published for ${ITOP_URL}; set ITOP_SHA256, or ITOP_ALLOW_UNVERIFIED=1 to skip the check"
  fi
  unzip -q "$WORK/dl/itop.zip" -d "$WORK/x"
  [ -d "$WORK/x/web" ] || die "unexpected archive layout (no web/ directory)"
  mkdir -p "$ITOP_DIR"
  cp -a "$WORK/x/web/." "$ITOP_DIR/"
  echo "$ITOP_VERSION" > "$MARKER"
fi
mkdir -p "$ITOP_DIR/conf" "$ITOP_DIR/data" "$ITOP_DIR/log"
chown -R www-data:www-data "$ITOP_DIR"

# ---- Caddy ------------------------------------------------------------------
log "Configuring Caddy (127.0.0.1:${ITOP_PORT} only)"
mkdir -p /etc/caddy/conf.d
cat > "$CADDY_SNIPPET" <<CNF
# Managed by deploy/itop/install.sh - iTop, localhost only (reach it via SSH tunnel)
http://127.0.0.1:${ITOP_PORT} {
	bind 127.0.0.1
	root * ${ITOP_DIR}
	@private path /data/* /log/* /conf/*
	respond @private 403
	encode gzip
	php_fastcgi unix/${PHP_SOCK}
	file_server
}
CNF
CADDY_BAK="$(mktemp)"
cp -a "$CADDYFILE" "$CADDY_BAK"
if ! grep -qxF "$IMPORT_LINE" "$CADDYFILE"; then
  printf '\n# Added by deploy/itop/install.sh\n%s\n' "$IMPORT_LINE" >> "$CADDYFILE"
fi
if ! caddy validate --config "$CADDYFILE" --adapter caddyfile >/dev/null 2>&1; then
  cp -a "$CADDY_BAK" "$CADDYFILE"
  rm -f "$CADDY_SNIPPET" "$CADDY_BAK"
  die "caddy validate failed; restored $CADDYFILE and removed the iTop snippet (agent site untouched)"
fi
rm -f "$CADDY_BAK"
systemctl reload caddy

# ---- Nightly backup ---------------------------------------------------------
log "Installing nightly backup timer"
install -d -m 700 "$BACKUP_DIR"
cat > /usr/local/sbin/itsm-backup <<'CNF'
#!/usr/bin/env bash
# Nightly iTop backup: DB dump + conf dir; keeps 7 days. Managed by deploy/itop/install.sh
set -euo pipefail
umask 077
# shellcheck disable=SC1091
. /etc/itsm/env
dir=/var/backups/itsm
ts="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$dir"
mariadb-dump --single-transaction --routines "$ITSM_DB_NAME" | gzip > "$dir/db-$ts.sql.gz"
tar -czf "$dir/conf-$ts.tar.gz" -C /var/www/itop conf
find "$dir" -maxdepth 1 -type f \( -name 'db-*.sql.gz' -o -name 'conf-*.tar.gz' \) -mtime +7 -delete
CNF
chmod 755 /usr/local/sbin/itsm-backup
cat > /etc/systemd/system/itsm-backup.service <<'CNF'
[Unit]
Description=iTop nightly backup

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/itsm-backup
Nice=10
IOSchedulingClass=idle
CNF
cat > /etc/systemd/system/itsm-backup.timer <<'CNF'
[Unit]
Description=Nightly iTop backup

[Timer]
OnCalendar=*-*-* 03:30:00
RandomizedDelaySec=600
Persistent=true

[Install]
WantedBy=timers.target
CNF
systemctl daemon-reload
systemctl enable --now itsm-backup.timer >/dev/null

# ---- Smoke check ------------------------------------------------------------
sleep 1
code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${ITOP_PORT}/" || true)"
echo "iTop local HTTP status: ${code} (200/302 expected)"

# ---- Next steps -------------------------------------------------------------
HOSTNAME_NOW="$(hostname)"
cat <<EOM

============================================================
iTop $(cat "$MARKER" 2>/dev/null || echo "") files are installed. Setup wizard not run yet.

1) From Google Cloud Shell, open an SSH tunnel:
     gcloud compute ssh ${HOSTNAME_NOW} --zone <ZONE> -- -L ${ITOP_PORT}:127.0.0.1:${ITOP_PORT}
   (Use Cloud Shell's Web Preview on port ${ITOP_PORT}, or a local browser if
    tunnelling from your own machine: http://127.0.0.1:${ITOP_PORT}/)

2) In the wizard pick:
   - Install a new iTop (fresh install)
   - Database server: 127.0.0.1   Login: ${ITSM_DB_USER}   Database: ${ITSM_DB_NAME}
     (use the existing database; do NOT let the wizard create a new one)
   - Modules / ITIL: Incident Management, User Request Management,
     Change Management, Problem Management, Configuration Management (CMDB),
     Service Management
   - Create the admin account and note its password.

3) After the wizard: sudo chmod -R a-w ${ITOP_DIR}/conf   (see README)

DB credentials are in ${ENV_FILE} (root only, mode 600).
EOM
if [ "$NEW_PASSWORD" -eq 1 ]; then
  echo "DB password (shown once): ${ITSM_DB_PASS}"
else
  echo "DB password: unchanged, read it with: sudo grep ITSM_DB_PASS ${ENV_FILE}"
fi
echo "============================================================"
