# Installation

## 1. Build

Requirements: Go 1.24 or newer, `make`. The binary is fully static
(`CGO_ENABLED=0`) and embeds the whole web client, so a single file is all you
deploy.

```bash
git clone https://github.com/rom/Dashing-bolders.git
cd Dashing-bolders
make build          # -> build/dashing-boulders
make check          # vet + Go tests + JS tests (needs node) + cave validation
make release        # static linux/amd64 and linux/arm64 binaries in build/
```

> CGO must stay disabled. The sandbox applies Landlock and capability changes
> to every OS thread through `syscall.AllThreadsSyscall`, and that function is
> unavailable when cgo is used.

Try it locally:

```bash
./build/dashing-boulders        # http://localhost:8080
make dev                        # serves web/ from disk for live edits
```

## 2. Install as a systemd service (recommended)

```bash
sudo ./scripts/install.sh [--selinux] [--apparmor] [--start]
```

The script:

1. creates the system user and group `dashing-boulders`
2. installs the binary to `/usr/local/bin/dashing-boulders`
3. creates `/etc/dashing-boulders/` (`root:dashing-boulders`, 0750) and, if it
   does not exist yet, a `config.json` that serves plain HTTP on port 8080
4. creates `/var/lib/dashing-boulders-acme` (ACME webroot)
5. installs the hardened unit [`deploy/systemd/dashing-boulders.service`](../deploy/systemd/dashing-boulders.service)
6. optionally builds and loads the SELinux module or the AppArmor profile
7. validates the configuration (`-check`) and optionally starts the service

Afterwards:

```bash
sudo systemctl enable --now dashing-boulders
journalctl -u dashing-boulders -f           # logs, including the sandbox report
systemd-analyze security dashing-boulders   # exposure score of the unit
```

When it starts, the service logs one line for each hardening step it applied.
For example:

```
level=INFO msg=hardening step=drop-caps detail="effective/permitted/inheritable/ambient cleared; ..."
level=INFO msg=hardening step=landlock detail="ABI v6; fs: [/var/lib/dashing-boulders(rw) /etc/dashing-boulders/tls(ro)]; tcp bind only [443 80], no outbound tcp connect"
level=INFO msg=hardening step=seccomp detail="73 syscalls denied (EPERM), foreign arch killed, 158 BPF instructions"
```

### Changing the port

Edit `/etc/dashing-boulders/config.json` (`"port": 9000`), or add a drop-in:

```bash
sudo systemctl edit dashing-boulders
# [Service]
# Environment=DASHING_PORT=9000
sudo systemctl restart dashing-boulders
```

Ports below 1024 work because the unit grants only `CAP_NET_BIND_SERVICE`, and
the program drops it immediately after binding. With SELinux, label any
non-HTTP port: `sudo deploy/selinux/install-selinux.sh 9000`.

### Manual / non-systemd start

Start the server as root with `-user`/`-group`. It binds its ports, makes the
data directory owned by that user, switches to that user, and applies the full
sandbox:

```bash
sudo dashing-boulders -config /etc/dashing-boulders/config.json -user dashing-boulders -group dashing-boulders
```

## 3. HTTPS

### Self-signed (LAN, testing)

```bash
# simple self-signed certificate for localhost
./scripts/gen-selfsigned.sh -o ./tls

# for a LAN host name and IP
./scripts/gen-selfsigned.sh -o ./tls -n game.lan -s IP:192.168.1.20

# with a private CA: import tls/ca.pem into your browsers once, no more warnings
sudo ./scripts/gen-selfsigned.sh --ca -o /etc/dashing-boulders/tls -n game.lan \
     --owner root:dashing-boulders
```

The script writes `fullchain.pem` and `privkey.pem` (ECDSA P-256 by default;
use `-t rsa` for RSA 3072). Then set in `config.json`:

```json
"port": 443,
"redirect_port": 80,
"tls_cert": "/etc/dashing-boulders/tls/fullchain.pem",
"tls_key": "/etc/dashing-boulders/tls/privkey.pem"
```

### Let's Encrypt

The server can answer the HTTP-01 challenge itself, so you don't need a separate web server:

1. Configure the game with TLS **and** `"redirect_port": 80` and
   `"acme_webroot": "/var/lib/dashing-boulders-acme"`. For the very first
   certificate, temporarily use the self-signed one from above, or use
   `--mode standalone`.
2. Run:

   ```bash
   sudo ./scripts/letsencrypt.sh -d game.example.com -e admin@example.com
   # test against the staging CA first:  --staging
   ```

The script:

* installs `/etc/letsencrypt/renewal-hooks/deploy/dashing-boulders.sh`. After
  every renewal, this hook copies `fullchain.pem`/`privkey.pem` to
  `/etc/dashing-boulders/tls/` (key mode 0640, group `dashing-boulders`),
  restores SELinux labels and runs `systemctl reload dashing-boulders`. The
  reload sends SIGHUP, which reloads the certificate without downtime.
* requests the certificate with `certbot certonly --webroot` (default), with
  `--standalone` (certbot binds port 80 and the service is stopped briefly), or
  prints instructions for DNS-01 (`--mode dns`).

Renewal then runs automatically through certbot's timer. To check it:
`sudo certbot renew --dry-run`. The server also checks the certificate files'
modification times every 30 s and reloads them automatically.

## 4. Behind a reverse proxy

Bind to localhost and trust the proxy's `X-Forwarded-For`, so that rate
limiting applies to real client IPs:

```json
"listen": "127.0.0.1", "port": 8080, "trusted_proxies": ["127.0.0.1/32", "::1/128"]
```

nginx example:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

If the proxy changes the `Host` header, set `public_url`. The server uses it to
check the `Origin` header when scores are submitted.

## 5. Docker / Podman

```bash
make docker
docker run -d --name boulders -p 8080:8080 \
  --read-only --cap-drop ALL --security-opt no-new-privileges \
  -v boulders-data:/data dashing-boulders:$(git describe --always)
```

The image is built `FROM scratch`. It contains only the static binary and runs
as UID 65532. The in-process Landlock/seccomp sandbox also works inside the
container, as long as the container runtime's seccomp profile allows the
`landlock_*` and `seccomp` system calls. Steps the runtime blocks are logged and
skipped (best effort).

## 6. SELinux (Fedora / RHEL / CentOS Stream)

```bash
sudo dnf install selinux-policy-devel
sudo deploy/selinux/install-selinux.sh 8080      # list your non-80/443 ports
```

The module confines the daemon in the `dashing_boulders_t` domain. That domain
can bind its port and the HTTP ports, read its configuration, TLS files and the
ACME webroot, and manage files in `/var/lib/dashing-boulders`. It cannot connect
anywhere or execute anything. To check for denials:
`sudo ausearch -m AVC -ts recent`.

## 7. AppArmor (Debian / Ubuntu / SUSE)

```bash
sudo cp deploy/apparmor/usr.local.bin.dashing-boulders /etc/apparmor.d/
sudo apparmor_parser -r /etc/apparmor.d/usr.local.bin.dashing-boulders
sudo aa-status | grep dashing
```

## 8. Upgrading and backup

* Upgrade: build, then `sudo install -m 0755 build/dashing-boulders /usr/local/bin/`
  and `sudo systemctl restart dashing-boulders`.
* Backup: the only state is `/var/lib/dashing-boulders/scores.json`. It is
  written atomically (temporary file, fsync, rename), so you can copy it at any
  time.
* Uninstall: `systemctl disable --now dashing-boulders`, then remove the unit,
  the binary, `/etc/dashing-boulders`, `/var/lib/dashing-boulders*`, and the
  SELinux module (`semodule -r dashing_boulders`) or the AppArmor profile.
