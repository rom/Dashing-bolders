#!/usr/bin/env bash
# Install Dashing Boulders as a hardened systemd service.
#
#   sudo scripts/install.sh                 # build (if needed) and install
#   sudo scripts/install.sh --selinux       # also load the SELinux module
#   sudo scripts/install.sh --apparmor      # also load the AppArmor profile
#   sudo scripts/install.sh --start         # enable and start the service
set -euo pipefail
cd "$(dirname "$0")/.."

PREFIX=/usr/local
USER_NAME=dashing-boulders
SELINUX=0; APPARMOR=0; START=0
for a in "$@"; do
  case "$a" in
    --selinux) SELINUX=1 ;;
    --apparmor) APPARMOR=1 ;;
    --start) START=1 ;;
    --prefix=*) PREFIX=${a#--prefix=} ;;
    -h|--help) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option $a" >&2; exit 2 ;;
  esac
done
[ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }

BIN=build/dashing-boulders
if [ ! -x "$BIN" ]; then
  command -v go >/dev/null || { echo "no binary in $BIN and Go is not installed" >&2; exit 1; }
  make build
fi

echo ">> user $USER_NAME"
getent group "$USER_NAME" >/dev/null || groupadd --system "$USER_NAME"
id "$USER_NAME" >/dev/null 2>&1 || useradd --system --gid "$USER_NAME" --no-create-home \
  --home-dir /var/lib/dashing-boulders --shell /usr/sbin/nologin "$USER_NAME"

echo ">> binary -> $PREFIX/bin/dashing-boulders"
install -D -m 0755 -o root -g root "$BIN" "$PREFIX/bin/dashing-boulders"

echo ">> configuration in /etc/dashing-boulders"
install -d -m 0750 -o root -g "$USER_NAME" /etc/dashing-boulders
install -d -m 0750 -o root -g "$USER_NAME" /etc/dashing-boulders/tls
if [ ! -f /etc/dashing-boulders/config.json ]; then
  # sensible first-run default: plain HTTP on 8080 until certificates exist
  sed -e 's/"port": 443/"port": 8080/' -e 's/"redirect_port": 80/"redirect_port": 0/' \
      -e 's#"tls_cert": "[^"]*"#"tls_cert": ""#' -e 's#"tls_key": "[^"]*"#"tls_key": ""#' \
      -e 's#"public_url": "[^"]*"#"public_url": ""#' \
      deploy/config.example.json > /etc/dashing-boulders/config.json
  chown root:"$USER_NAME" /etc/dashing-boulders/config.json
  chmod 0640 /etc/dashing-boulders/config.json
  echo "   created /etc/dashing-boulders/config.json (HTTP on :8080)"
else
  echo "   keeping existing config.json"
fi
install -d -m 0755 /var/lib/dashing-boulders-acme

echo ">> systemd unit"
UNIT=deploy/systemd/dashing-boulders.service
sed "s#/usr/local/bin/dashing-boulders#$PREFIX/bin/dashing-boulders#" "$UNIT" > /etc/systemd/system/dashing-boulders.service
systemctl daemon-reload

if [ "$SELINUX" = 1 ]; then
  echo ">> SELinux module"
  PORT=$(sed -n 's/.*"port": *\([0-9]*\).*/\1/p' /etc/dashing-boulders/config.json | head -1)
  deploy/selinux/install-selinux.sh "${PORT:-8080}"
fi
if [ "$APPARMOR" = 1 ]; then
  echo ">> AppArmor profile"
  sed "s#/usr/local/bin/dashing-boulders#$PREFIX/bin/dashing-boulders#g" deploy/apparmor/usr.local.bin.dashing-boulders \
    > /etc/apparmor.d/usr.local.bin.dashing-boulders
  apparmor_parser -r /etc/apparmor.d/usr.local.bin.dashing-boulders
fi

"$PREFIX/bin/dashing-boulders" -config /etc/dashing-boulders/config.json -check

if [ "$START" = 1 ]; then
  systemctl enable --now dashing-boulders
  systemctl --no-pager status dashing-boulders || true
else
  echo ">> start with: systemctl enable --now dashing-boulders"
fi
echo ">> audit the sandbox with: systemd-analyze security dashing-boulders"
