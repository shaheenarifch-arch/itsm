#!/usr/bin/env bash
# Remove iTop and its Caddy snippet. Leaves /var/backups/itsm untouched.
# Usage: sudo bash deploy/itop/uninstall.sh [--purge-db]
#   --purge-db  also drop the iTop database/user and delete /etc/itsm/env
#               (a final dump is written to /var/backups/itsm first)
# Shared packages (MariaDB, PHP) and the "import conf.d" line in the Caddyfile are kept.
set -euo pipefail

PURGE_DB=0
[ "${1:-}" = "--purge-db" ] && PURGE_DB=1
[ "$(id -u)" -eq 0 ] || { echo "run as root: sudo bash $0" >&2; exit 1; }

ENV_FILE=/etc/itsm/env
BACKUP_DIR=/var/backups/itsm

echo "==> Stopping backup timer"
systemctl disable --now itsm-backup.timer >/dev/null 2>&1 || true
rm -f /etc/systemd/system/itsm-backup.timer /etc/systemd/system/itsm-backup.service
systemctl daemon-reload

if [ "$PURGE_DB" -eq 1 ] && [ -f "$ENV_FILE" ]; then
  echo "==> Final DB dump, then dropping database and user"
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  install -d -m 700 "$BACKUP_DIR"
  (umask 077; mariadb-dump --single-transaction "$ITSM_DB_NAME" | gzip > "$BACKUP_DIR/db-final-$(date +%Y%m%d-%H%M%S).sql.gz")
  mariadb <<SQL
DROP DATABASE IF EXISTS \`${ITSM_DB_NAME}\`;
DROP USER IF EXISTS '${ITSM_DB_USER}'@'127.0.0.1';
DROP USER IF EXISTS '${ITSM_DB_USER}'@'localhost';
SQL
  rm -f "$ENV_FILE"
fi

echo "==> Removing Caddy snippet"
rm -f /etc/caddy/conf.d/itsm.caddy
if caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
  systemctl reload caddy
else
  echo "WARNING: caddy config does not validate; not reloading" >&2
fi

echo "==> Removing PHP-FPM pool and iTop files"
for d in /etc/php/*/fpm/pool.d; do
  [ -d "$d" ] || continue
  rm -f "$d/itop.conf"
  ver="$(basename "$(dirname "$(dirname "$d")")")"
  systemctl reload "php${ver}-fpm" >/dev/null 2>&1 || true
done
rm -rf /var/www/itop
rm -f /usr/local/sbin/itsm-backup /etc/mysql/mariadb.conf.d/99-itsm-lean.cnf

echo "Done. Backups kept in ${BACKUP_DIR}."
[ "$PURGE_DB" -eq 1 ] || echo "The database and ${ENV_FILE} were kept (use --purge-db to drop them)."
