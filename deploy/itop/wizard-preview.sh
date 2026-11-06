#!/usr/bin/env bash
# Temporarily lets the iTop setup wizard run through Google Cloud Shell's Web Preview.
#
# Why: Web Preview reaches iTop as http://127.0.0.1:8090 and hides its own public
# address, so iTop builds every script/style link to 127.0.0.1:8090 (an address
# the browser cannot reach) and the wizard cannot get past step 1.
#
#   sudo bash deploy/itop/wizard-preview.sh on <preview-host>
#       <preview-host> is the address of the Web Preview tab, without https://,
#       e.g. 8090-cs-1234-abcd.cs-us-east1-xxxx.cloudshell.dev
#   sudo bash deploy/itop/wizard-preview.sh off
#       restores the normal localhost-only config written by install.sh
#
# In the wizard, set "Application URL" to http://127.0.0.1:8090/ so iTop's config
# is not tied to the temporary preview address. Run "off" when the wizard is done.
# Help: https://cloud.google.com/shell/docs/using-web-preview
set -euo pipefail

SNIPPET=/etc/caddy/conf.d/itsm.caddy
BACKUP=/root/itsm.caddy.orig
CADDYFILE=/etc/caddy/Caddyfile
ITOP_DIR="${ITOP_DIR:-/var/www/itop}"
ITOP_PORT="${ITOP_PORT:-8090}"

die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "run as root: sudo bash $0 on|off"
[ -f "$SNIPPET" ] || die "$SNIPPET not found; run deploy/itop/install.sh first"

reload_or_restore() {
  if caddy validate --config "$CADDYFILE" --adapter caddyfile >/dev/null 2>&1; then
    systemctl reload caddy
  else
    cp -a "$BACKUP" "$SNIPPET"
    systemctl reload caddy || true
    die "caddy validate failed; restored the original iTop config"
  fi
}

case "${1:-}" in
  on)
    host="${2:-}"
    host="${host#https://}"; host="${host%%/*}"
    [[ "$host" =~ ^[0-9]+-[A-Za-z0-9.-]+\.cloudshell\.dev$ ]] \
      || die "give the Web Preview address, e.g. 8090-cs-1234.cs-us-east1-xxxx.cloudshell.dev"
    grep -q 'TEMPORARY wizard-preview' "$SNIPPET" || cp -a "$SNIPPET" "$BACKUP"
    sock="$(grep -oE 'unix/[^ ]+\.sock' "$BACKUP" | head -1)"
    [ -n "$sock" ] || die "could not find the PHP-FPM socket in $BACKUP"
    cat > "$SNIPPET" <<CNF
# TEMPORARY wizard-preview (deploy/itop/wizard-preview.sh); original saved in $BACKUP
http://127.0.0.1:${ITOP_PORT} {
	bind 127.0.0.1
	root * ${ITOP_DIR}
	@private path /data/* /log/* /conf/*
	respond @private 403
	encode gzip
	php_fastcgi ${sock} {
		header_up X-Forwarded-Host ${host}
		header_up X-Forwarded-Proto https
		header_up X-Forwarded-Port 443
		env SERVER_NAME ${host}
		env SERVER_PORT 443
		env HTTPS on
	}
	file_server
}
CNF
    reload_or_restore
    echo "WIZARD_PREVIEW_ON: open https://${host}/setup/wizard.php"
    echo "When the wizard is done: sudo bash $0 off"
    ;;
  off)
    if grep -q 'TEMPORARY wizard-preview' "$SNIPPET"; then
      [ -f "$BACKUP" ] || die "$BACKUP missing; re-run deploy/itop/install.sh to rewrite the config"
      cp -a "$BACKUP" "$SNIPPET"
      reload_or_restore
      echo "WIZARD_PREVIEW_OFF: original localhost-only config restored"
    else
      echo "Already off (normal config in place)"
    fi
    ;;
  *)
    die "usage: sudo bash $0 on <preview-host> | off"
    ;;
esac
