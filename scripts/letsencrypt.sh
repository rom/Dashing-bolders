#!/usr/bin/env bash
# Obtain and auto-renew a Let's Encrypt certificate for Dashing Boulders
# using certbot, and install a deploy hook that copies renewed certificates
# to /etc/dashing-boulders/tls and reloads the service (SIGHUP, no downtime).
#
# Modes:
#   webroot    (default) the game itself answers the HTTP-01 challenge on
#              port 80 (redirect_port=80, acme_webroot configured).
#   standalone certbot binds port 80 itself; the service is stopped during
#              issuance/renewal.
#   dns        prints instructions for DNS-01 with a certbot DNS plugin.
#
# Examples:
#   sudo scripts/letsencrypt.sh -d game.example.com -e admin@example.com
#   sudo scripts/letsencrypt.sh -d game.example.com -e me@example.com --staging
set -euo pipefail

DOMAINS=()
EMAIL=""
MODE=webroot
WEBROOT=/var/lib/dashing-boulders-acme
DEST=/etc/dashing-boulders/tls
SERVICE=dashing-boulders
GROUP=dashing-boulders
EXTRA=()

usage() {
  sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'
  cat <<USAGE
Options:
  -d, --domain NAME     domain name (repeatable; the first is the certificate name)
  -e, --email ADDR      account e-mail for expiry notices (required)
  -m, --mode MODE       webroot | standalone | dns   (default webroot)
  -w, --webroot DIR     ACME webroot (default $WEBROOT)
      --dest DIR        where the service reads the certificate (default $DEST)
      --service NAME    systemd unit to reload (default $SERVICE)
      --group NAME      group allowed to read the key (default $GROUP)
      --staging         use the Let's Encrypt staging CA (for testing)
      --dry-run         test renewal without saving certificates
  -h, --help            this help
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    -d|--domain) DOMAINS+=("$2"); shift 2 ;;
    -e|--email) EMAIL=$2; shift 2 ;;
    -m|--mode) MODE=$2; shift 2 ;;
    -w|--webroot) WEBROOT=$2; shift 2 ;;
    --dest) DEST=$2; shift 2 ;;
    --service) SERVICE=$2; shift 2 ;;
    --group) GROUP=$2; shift 2 ;;
    --staging) EXTRA+=(--staging); shift ;;
    --dry-run) EXTRA+=(--dry-run); shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown option $1" >&2; usage; exit 2 ;;
  esac
done

[ ${#DOMAINS[@]} -gt 0 ] || { echo "at least one -d DOMAIN is required" >&2; exit 2; }
[ -n "$EMAIL" ] || { echo "-e EMAIL is required" >&2; exit 2; }
[ "$(id -u)" = 0 ] || { echo "run as root (certbot writes to /etc/letsencrypt)" >&2; exit 1; }
for d in "${DOMAINS[@]}"; do
  [[ "$d" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "invalid domain $d" >&2; exit 2; }
done

if ! command -v certbot >/dev/null; then
  echo "certbot not found. Install it first, e.g.:" >&2
  echo "  Debian/Ubuntu: apt install certbot      Fedora/RHEL: dnf install certbot" >&2
  exit 1
fi

NAME=${DOMAINS[0]}
DARGS=()
for d in "${DOMAINS[@]}"; do DARGS+=(-d "$d"); done

# --- deploy hook: copy certs where the sandboxed service can read them ------
HOOK=/etc/letsencrypt/renewal-hooks/deploy/dashing-boulders.sh
mkdir -p "$(dirname "$HOOK")"
cat > "$HOOK" <<HOOKEOF
#!/bin/sh
# Installed by Dashing Boulders scripts/letsencrypt.sh
set -e
case " \$RENEWED_DOMAINS " in *" $NAME "*) ;; *) exit 0 ;; esac
install -d -m 0750 -o root -g $GROUP "$DEST"
install -m 0644 -o root -g $GROUP "\$RENEWED_LINEAGE/fullchain.pem" "$DEST/fullchain.pem.new"
install -m 0640 -o root -g $GROUP "\$RENEWED_LINEAGE/privkey.pem" "$DEST/privkey.pem.new"
mv -f "$DEST/fullchain.pem.new" "$DEST/fullchain.pem"
mv -f "$DEST/privkey.pem.new" "$DEST/privkey.pem"
command -v restorecon >/dev/null 2>&1 && restorecon -R "$DEST" || true
systemctl reload "$SERVICE" 2>/dev/null || true
HOOKEOF
chmod 0755 "$HOOK"
getent group "$GROUP" >/dev/null || groupadd --system "$GROUP"

case "$MODE" in
  webroot)
    install -d -m 0755 "$WEBROOT/.well-known/acme-challenge"
    command -v restorecon >/dev/null 2>&1 && restorecon -R "$WEBROOT" || true
    echo ">> make sure the game runs with redirect_port=80 and acme_webroot=$WEBROOT"
    certbot certonly --webroot -w "$WEBROOT" "${DARGS[@]}" --cert-name "$NAME" \
      -m "$EMAIL" --agree-tos --non-interactive --keep-until-expiring \
      --deploy-hook "$HOOK" "${EXTRA[@]+"${EXTRA[@]}"}"
    ;;
  standalone)
    certbot certonly --standalone "${DARGS[@]}" --cert-name "$NAME" \
      -m "$EMAIL" --agree-tos --non-interactive --keep-until-expiring \
      --pre-hook "systemctl stop $SERVICE" --post-hook "systemctl start $SERVICE" \
      --deploy-hook "$HOOK" "${EXTRA[@]+"${EXTRA[@]}"}"
    ;;
  dns)
    cat <<DNS
DNS-01 validation needs a provider plugin, e.g. for Cloudflare:
  apt install python3-certbot-dns-cloudflare
  certbot certonly --dns-cloudflare --dns-cloudflare-credentials /root/cf.ini \\
    ${DARGS[*]} --cert-name $NAME -m $EMAIL --agree-tos --deploy-hook $HOOK
The deploy hook ($HOOK) is already installed.
DNS
    exit 0
    ;;
  *) echo "unknown mode $MODE" >&2; exit 2 ;;
esac

# First issuance: run the hook once so files exist in $DEST.
if [ -d "/etc/letsencrypt/live/$NAME" ] && [[ " ${EXTRA[*]-} " != *" --dry-run "* ]]; then
  RENEWED_LINEAGE="/etc/letsencrypt/live/$NAME" RENEWED_DOMAINS="${DOMAINS[*]}" "$HOOK"
fi

echo ">> done. Renewal runs automatically via certbot's systemd timer / cron."
echo ">> test it with: certbot renew --dry-run"
