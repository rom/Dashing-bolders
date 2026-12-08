# Security and hardening

## Threat model

The service is reachable from the internet and parses untrusted HTTP requests.
It stores one small JSON file. It never needs to start programs, open outbound
connections, or read anything outside its configuration, TLS and data
directories. The hardening below takes that need-set literally. If an attacker
achieved code execution inside the process, they could:

* not run any program (`execve` is blocked by seccomp, and AppArmor/SELinux
  give no exec rights)
* not open outbound TCP connections (Landlock network rules, SELinux, systemd
  address families)
* not read anything outside the allowed directories (Landlock, systemd
  `ProtectSystem=strict`, SELinux/AppArmor)
* not regain privileges (no capabilities, empty bounding set, `no_new_privs`,
  `SecureBits=noroot-locked`)
* not load kernel modules, use BPF, ptrace other processes, mount, change the
  time, or create namespaces (seccomp and systemd filters)

The layers overlap on purpose: each one keeps working even if another one is
unavailable, for example on an old kernel or a distribution without SELinux.

## Layer 1: the application

* **Input limits**: read and write timeouts, a 5 s header timeout, a header size
  limit, a 4 KiB body limit for score submissions, strict JSON decoding (unknown
  fields are rejected), validated ranges, and sanitised names.
* **Rate limiting**: a token bucket for each client IP on all `/api/` routes,
  with bounded memory (it fails closed when 100k clients are tracked).
  `X-Forwarded-For` is only trusted from configured proxy CIDRs.
* **Score integrity**: single-use, HMAC-signed, time-bounded session tokens,
  plus an `Origin` same-origin check.
* **HTTP security headers** on every response:
  * `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; …; frame-ancestors 'none'`.
    The client contains no inline scripts or styles and no third-party resources.
  * `X-Content-Type-Options: nosniff`
  * `X-Frame-Options: DENY`
  * `Referrer-Policy: no-referrer`
  * `Cross-Origin-Opener-Policy`, `Cross-Origin-Embedder-Policy` and `Cross-Origin-Resource-Policy`
  * `Permissions-Policy`, which disables camera, microphone, geolocation and so on
  * HSTS when TLS is enabled
* **TLS**: TLS 1.2 or later (1.3 optional), AEAD cipher suites only, a hybrid
  post-quantum key exchange (X25519MLKEM768) preferred, and HTTP/2. Certificates
  reload without a restart.
* **Static file serving** only from the embedded FS. It uses validated paths
  and never serves dotfiles.
* **Memory safety**: Go, with no cgo, no unsafe parsing and no templates. The
  client builds its DOM with `textContent` only and never uses `innerHTML`.
* **Atomic, private storage**: the scores file has mode 0600 and is written
  through a temporary file, fsync and rename.

## Layer 2: the in-process sandbox (`internal/harden`)

The sandbox is applied after the sockets are bound and the files are opened.
Every step is reported in the log. With `strict_sandbox: true`, the server
refuses to start if a step is unavailable.

| Step | What it does |
|---|---|
| core dumps off | `RLIMIT_CORE=0`, `PR_SET_DUMPABLE=0`. The process cannot be ptraced by the same user and leaks no core dumps. |
| bounding set | Drops every capability from the bounding set while `CAP_SETPCAP` is still held, i.e. when started as root. |
| user switch | When started as root with `-user`: `setgroups`, `setgid`, `setuid` (on all threads). The step then verifies that `setuid(0)` fails, and refuses to continue as root. |
| capabilities | `capset` clears the effective, permitted and inheritable sets. The ambient set is cleared too. Applied to **every thread**. |
| no_new_privs | `PR_SET_NO_NEW_PRIVS=1` on all threads. |
| Landlock | **Filesystem**: deny everything except read+write on `data_dir` and read on the TLS directories (including symlink targets such as `/etc/letsencrypt/archive`), `acme_webroot`, `levels_dir` and `static_dir`. **Network** (ABI ≥ 4): the process may bind only the configured TCP ports and may not make any outbound TCP connection. **Scopes** (ABI ≥ 6): no abstract UNIX sockets or signals to processes outside the sandbox. The ruleset is prepared while the process is still privileged and is then enforced on every thread. The highest ABI the kernel supports is used automatically. |
| seccomp-bpf | Checks the architecture first and kills calls from a foreign architecture (for example the x32 or 32-bit compat ABIs). Then returns `EPERM` for 73 system calls: `execve*`, `ptrace`, `process_vm_*`, the mount API, `pivot_root`, `chroot`, kexec and module calls, `bpf`, `perf_event_open`, `userfaultfd`, keyring calls, `unshare`, `setns`, `clone3`, `clone` with namespace flags, `io_uring_*`, clock and hostname changes, every set*id call, `capset`, the Landlock calls, and legacy calls (`iopl`, `ioperm`, `modify_ldt`, `uselib`, …). A denied call returns `EPERM` rather than killing the process, so a bug shows up as a logged error instead of a crash loop. The filter is synchronised to all threads (`TSYNC`). |

Inspect a running instance:

```bash
pid=$(pidof dashing-boulders)
grep -E 'Uid|Cap(Eff|Prm|Bnd|Amb)|NoNewPrivs|Seccomp' /proc/$pid/status
```

Expected output: `CapEff/CapPrm/CapAmb` are all zero, `NoNewPrivs: 1`,
`Seccomp: 2`. When the process was started as root, `CapBnd` is all zero too.

## Layer 3: systemd

[`deploy/systemd/dashing-boulders.service`](../deploy/systemd/dashing-boulders.service)
uses the following settings:

* Dedicated user. `StateDirectory=` with mode 0700 and `UMask=0077`.
* `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`, `PrivateDevices`,
  `DevicePolicy=closed`, `ProtectProc=invisible`, `ProcSubset=pid`, and
  `InaccessiblePaths=` for home directories, `/boot` and similar.
* `NoNewPrivileges`. `CapabilityBoundingSet` and `AmbientCapabilities` contain
  only `CAP_NET_BIND_SERVICE`, which the program then drops itself.
  `SecureBits=noroot-locked`, `RestrictSUIDSGID`, `LockPersonality`,
  `MemoryDenyWriteExecute`, `RemoveIPC`, `PrivateIPC`, `KeyringMode=private`.
* `ProtectKernelTunables`, `ProtectKernelModules`, `ProtectKernelLogs`,
  `ProtectControlGroups`, `ProtectClock`, `ProtectHostname`, `RestrictRealtime`,
  `RestrictNamespaces`.
* `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX`. Optional
  `SocketBindAllow=` / `SocketBindDeny=` lines are included, commented out.
* `SystemCallArchitectures=native`. `SystemCallFilter=@system-service` minus
  `@privileged @resources @mount @debug @obsolete @raw-io @reboot @swap @module @clock …`,
  then the few calls the in-process sandbox needs are allowed again.
  `SystemCallErrorNumber=EPERM`.
* Resource limits: `MemoryMax`, `TasksMax`, `CPUQuota`, `LimitNOFILE`, `LimitCORE=0`.

To check the unit's exposure score, run
`systemd-analyze security dashing-boulders`.

## Layer 4: mandatory access control

* **SELinux** ([`deploy/selinux`](../deploy/selinux)): the type-enforcement
  module defines `dashing_boulders_t` with these file types:
  * `_exec_t`
  * `_conf_t` (configuration and TLS)
  * `_var_lib_t` (scores)
  * `_acme_t` (challenge files)
  * `_port_t` for custom ports

  The domain may bind its port and the HTTP ports, read its configuration,
  generic certificates and the ACME directory, and manage its state directory.
  It has no rights to connect, execute, or reach user content.
* **AppArmor** ([`deploy/apparmor`](../deploy/apparmor)): a profile with the
  same intent. It allows only stream sockets, read access to
  `/etc/dashing-boulders` and `/etc/letsencrypt`, and owner-only write access to
  `/var/lib/dashing-boulders`. Execution of system binaries is explicitly denied.

## Layer 5: deployment practice

* Run the server either as the systemd service or as a container from the
  provided `FROM scratch` image: non-root UID, `--read-only`,
  `--cap-drop ALL`, `no-new-privileges`.
* Keep `/etc/dashing-boulders/tls/privkey.pem` at `root:dashing-boulders 0640`.
  The Let's Encrypt deploy hook does this automatically.
* Set `session_secret` only when you need tokens to work across several
  instances. Keep it out of world-readable files: the example config is
  installed with mode 0640.
* Watch the logs for `hardening step not applied` warnings after kernel or
  distribution upgrades.

## Reporting vulnerabilities

Please open a private security advisory on the repository rather than a public
issue.
