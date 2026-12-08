#!/usr/bin/env bash
# Build and load the Dashing Boulders SELinux policy module and label files.
# Requires: selinux-policy-devel (Fedora/RHEL) or selinux-policy-dev (Debian).
set -euo pipefail
cd "$(dirname "$0")"
PORTS=("$@")
[ ${#PORTS[@]} -eq 0 ] && PORTS=(8080)

if ! command -v semodule >/dev/null; then echo "semodule not found - is SELinux installed?" >&2; exit 1; fi
make -f /usr/share/selinux/devel/Makefile dashing_boulders.pp
semodule -i dashing_boulders.pp

for p in "${PORTS[@]}"; do
  # 80/443 are http_port_t already and allowed by the policy
  case "$p" in 80|443) continue ;; esac
  semanage port -a -t dashing_boulders_port_t -p tcp "$p" 2>/dev/null \
    || semanage port -m -t dashing_boulders_port_t -p tcp "$p"
done

mkdir -p /var/lib/dashing-boulders-acme
for p in /usr/local/bin/dashing-boulders /usr/bin/dashing-boulders /etc/dashing-boulders \
         /var/lib/dashing-boulders /var/lib/dashing-boulders-acme; do
  [ -e "$p" ] && restorecon -RFv "$p"
done
echo "SELinux module loaded. Check denials with: ausearch -m AVC -c dashing-boulder -ts recent"
