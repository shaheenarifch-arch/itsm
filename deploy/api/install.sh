#!/usr/bin/env bash
# Install the ITSM API as a systemd service behind Caddy on the Bhaddru VM.
#   sudo ./deploy/api/install.sh
# Idempotent. Never overwrites existing secrets; never edits the Caddyfile except to add
# "import /etc/caddy/conf.d/*.caddy" when missing.
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Run as root (sudo)." >&2; exit 1; }

SVC_USER=itsm-api
APP_DIR=/opt/itsm-api
ENV_FILE=/etc/itsm/env
LOG_DIR=/var/log/itsm-api
CADDYFILE=/etc/caddy/Caddyfile
CADDY_SNIPPET=/etc/caddy/conf.d/itsm-api.caddy
UNIT=/etc/systemd/system/itsm-api.service
API_HOST=itsm-api.getservices.ai
UI_ORIGIN=https://itsm.getservices.ai
PORT=8091

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

command -v node >/dev/null || { echo "Node.js 22+ is required." >&2; exit 1; }
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || { echo "Node.js 22+ is required." >&2; exit 1; }

# 1. Service user
id "$SVC_USER" >/dev/null 2>&1 || useradd --system --home-dir "$APP_DIR" --shell /usr/sbin/nologin "$SVC_USER"

# 2. Code (no npm dependencies, so a plain copy is enough)
install -d -m 755 "$APP_DIR"
rm -rf "$APP_DIR/src" "$APP_DIR/mock"
cp -r "$REPO_ROOT/server/src" "$REPO_ROOT/server/scripts" "$REPO_ROOT/server/mock" "$REPO_ROOT/server/package.json" "$REPO_ROOT/server/openapi.yaml" "$APP_DIR/"
chown -R root:root "$APP_DIR"

# 3. Config: create /etc/itsm/env if missing, otherwise only append absent keys
install -d -m 750 -o root -g "$SVC_USER" "$(dirname "$ENV_FILE")"
touch "$ENV_FILE"
add_default() { # key value
  grep -qE "^[[:space:]]*(export[[:space:]]+)?$1=" "$ENV_FILE" || printf '%s=%s\n' "$1" "$2" >> "$ENV_FILE"
}
add_default ITSM_PORT "$PORT"
add_default ITSM_HOST 127.0.0.1
add_default ITSM_ITOP_URL http://127.0.0.1:8090/webservices/rest.php
add_default ITSM_ITOP_USER ""
add_default ITSM_ITOP_PASSWORD ""
add_default ITSM_SESSION_SECRET "$(head -c 48 /dev/urandom | base64 | tr -d '\n=+/' )"
add_default ITSM_ALLOWED_ORIGINS "$UI_ORIGIN"
add_default ITSM_TRUST_PROXY 1
add_default ITSM_LOG_DIR "$LOG_DIR"
add_default ITSM_BUILDER_URL https://agent.getservices.ai/builder/api
add_default ITSM_BUILDER_TOKEN ""
chown root:"$SVC_USER" "$ENV_FILE"
chmod 640 "$ENV_FILE"

install -d -m 750 -o "$SVC_USER" -g "$SVC_USER" "$LOG_DIR"

# 4. systemd unit
cat > "$UNIT" <<UNIT
[Unit]
Description=ITSM API (front for iTop)
After=network.target

[Service]
User=$SVC_USER
Group=$SVC_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=$ENV_FILE
Environment=NODE_OPTIONS=--max-old-space-size=96
ExecStart=$(command -v node) $APP_DIR/src/index.js
Restart=on-failure
RestartSec=3
MemoryMax=200M
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ReadWritePaths=$LOG_DIR
ProtectKernelTunables=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
CapabilityBoundingSet=

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable itsm-api.service >/dev/null

# 5. Caddy: own snippet; main Caddyfile only gets the import line if missing
install -d -m 755 /etc/caddy/conf.d
# Use the versioned PHP-FPM socket (the generic php-fpm.sock link can vanish after a restart).
PHP_SOCK=$(basename "$(ls /run/php/php*-fpm.sock 2>/dev/null | grep -v '/php-fpm.sock$' | sort -V | tail -1)" 2>/dev/null)
PHP_SOCK=${PHP_SOCK:-php8.3-fpm.sock}
cat > "$CADDY_SNIPPET" <<CADDY
# Managed by deploy/api/install.sh
# CORS is handled by the API itself (only $UI_ORIGIN, with credentials).
$API_HOST {
	encode zstd gzip
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Content-Type-Options nosniff
		-Server
	}
	# The UI's read-only lists (?r=incidents, problems, assets...) come from a small PHP reader in
	# /var/www/itsm-api; everything under /api and /healthz goes to this Node API.
	handle /api/* {
		reverse_proxy 127.0.0.1:$PORT
	}
	handle /healthz {
		reverse_proxy 127.0.0.1:$PORT
	}
	# The list reader needs a signed-in session: Caddy asks the API (/api/me) first.
	# (api.php must send Access-Control-Allow-Credentials: true for the UI's cookie.)
	handle {
		forward_auth 127.0.0.1:$PORT {
			uri /api/me
		}
		root * /var/www/itsm-api
		rewrite * /api.php
		php_fastcgi unix//run/php/$PHP_SOCK
	}
}
CADDY

if [ -f "$CADDYFILE" ]; then
  if ! grep -qE '^[[:space:]]*import[[:space:]]+/etc/caddy/conf\.d/\*\.caddy' "$CADDYFILE"; then
    cp -a "$CADDYFILE" "$CADDYFILE.bak.itsm-api"
    printf '\nimport /etc/caddy/conf.d/*.caddy\n' >> "$CADDYFILE"
    echo "Added import line to $CADDYFILE (backup: $CADDYFILE.bak.itsm-api)"
  fi
else
  echo "WARNING: $CADDYFILE not found; create it with the line: import /etc/caddy/conf.d/*.caddy" >&2
fi

if command -v caddy >/dev/null && caddy validate --config "$CADDYFILE" --adapter caddyfile >/dev/null 2>&1; then
  systemctl reload caddy
else
  echo "WARNING: Caddy config did not validate (or caddy missing); not reloading. Check: caddy validate --config $CADDYFILE" >&2
fi

# 6. Start (only if configured)
if grep -qE '^ITSM_ITOP_USER=.+' "$ENV_FILE" && grep -qE '^ITSM_ITOP_PASSWORD=.+' "$ENV_FILE"; then
  systemctl restart itsm-api.service
  echo "itsm-api started. Check: systemctl status itsm-api; curl -s http://127.0.0.1:$PORT/healthz"
else
  echo "Edit $ENV_FILE and set ITSM_ITOP_USER / ITSM_ITOP_PASSWORD, then: systemctl restart itsm-api"
fi
