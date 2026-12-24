# Dashing Boulders

A cave-digging arcade game for the browser, served by a small, hardened Go server.
You dig through dirt, dodge falling boulders and monsters, and collect gems to open
the exit portal. There are 12 caves, six difficulty levels, 18 kinds of gems,
metals and minerals with special powers, and a server-side Top 10 for each difficulty.

## Features

* **12 handcrafted caves**, each introducing a mechanic: rolling boulders, embers,
  prisms that turn into diamonds, growing slime, a transmuter wall, a pitch-dark
  cave lit only by your head lamp, and more. Custom caves can be loaded from disk.
* **18 collectibles**. Five gems open the portal, four metals give score, and nine
  minerals have powers: heal, extra life, more time, shield, magnet, speed, freeze,
  gravity lock, and bombs.
* **Health and lives**. Hits cost health, and losing all your health costs a life.
* **Six difficulties**: super easy, easy, normal, hard, super hard and insane.
  Each changes lives, health, speed, time, gem quota and the score multiplier.
* **Graphics**: procedurally painted, resolution-independent sprites, smooth
  interpolated motion, rolling boulders, particles, screen shake, dynamic lighting
  and a smooth camera. All the art is generated in code, so there are no image files.
* **Sound**: effects and ambient music synthesised with the Web Audio API.
* **Top 10** per difficulty, stored on the server and protected by single-use,
  HMAC-signed session tokens and rate limiting.
* **Settings**: remap every key, choose colour palettes or custom colours (cave,
  digger, interface), zoom, particles, camera, audio, and touch controls.
* **English and Swedish**: follows the browser, or pick a flag in the top right corner.
* **Configuration** through command-line flags, environment variables or a JSON
  file. Every option, including the network port, is available in all three.
* **TLS**: scripts for self-signed certificates (optionally with a local CA) and
  for Let's Encrypt. Certificates reload without downtime, and an HTTP→HTTPS
  redirect listener answers ACME challenges.
* **Hardening**: the server drops privileges and capabilities, sets
  `no_new_privs`, and uses Landlock (filesystem and network) and a seccomp-bpf
  filter. It also ships a hardened systemd unit, an SELinux policy module and an
  AppArmor profile.

## Quick start

```bash
make build
./build/dashing-boulders            # http://localhost:8080
./build/dashing-boulders -port 9000 # any port
```

With HTTPS (self-signed):

```bash
./scripts/gen-selfsigned.sh -o ./tls
./build/dashing-boulders -port 8443 -tls-cert tls/fullchain.pem -tls-key tls/privkey.pem
```

Requirements: Go ≥ 1.24 to build. Node.js is only needed for the JavaScript unit
tests (`make test-js`). The browser client needs nothing beyond a modern browser.

## Documentation

| Document | Contents |
|---|---|
| [docs/usage.md](docs/usage.md) | How to play, controls, items, difficulties, all configuration options |
| [docs/installation.md](docs/installation.md) | Building, systemd install, TLS (self-signed and Let's Encrypt), reverse proxies, Docker |
| [docs/architecture.md](docs/architecture.md) | Design and architecture of server, game engine and renderer, HTTP API |
| [docs/security.md](docs/security.md) | Threat model and every hardening layer (systemd, seccomp, Landlock, capabilities, SELinux, AppArmor) |
| [docs/levels.md](docs/levels.md) | Cave file format, legend and how to make your own caves |

## Repository layout

```
cmd/dashing-boulders/   main program
internal/config/        flags / env / JSON configuration
internal/server/        HTTP(S) server, API, security headers, rate limiting, TLS reload
internal/scores/        persistent Top-N tables
internal/levels/        cave parser/validator + built-in caves (builtin/*.lvl)
internal/harden/        Linux sandbox: privilege drop, caps, NNP, Landlock, seccomp
web/                    browser client (embedded into the binary)
deploy/                 systemd unit, SELinux module, AppArmor profile, example config
scripts/                certificate and install scripts
docs/                   documentation
test/                   JavaScript engine tests (node --test)
```

## License

See [LICENSE](LICENSE).
