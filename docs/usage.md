# Usage

## Playing

Open the server URL in a browser, for example `http://localhost:8080`. Pick a
difficulty on the title screen and press **Play**. You can also choose
**Select cave** to start from any cave you have already unlocked on that
difficulty.

### Goal

Each cave asks for a number of **gems** (shown as `collected / needed` in the
HUD). When you have enough, the **portal** opens: walk into it before the clock
runs out. Leftover seconds and health become bonus points.

### Rules of the cave

* Dirt can be dug. Brick walls can only be destroyed by explosions. Steel walls
  can never be destroyed.
* **Boulders and all treasures fall** when the cell below them is empty. They
  also **roll off** other boulders, treasures and brick walls.
* A falling boulder that lands on you costs **1 health**. A falling treasure
  that lands on you is simply collected.
* You can **push** a boulder sideways when the cell behind it is empty. Keep
  pushing for a moment.
* **Grab** (hold Shift and press a direction) digs or collects the neighbouring
  cell without moving. Use it to take a gem from under a boulder.
* When your health reaches 0 you lose a **life** and the cave restarts. You keep
  your score. When no lives are left, the game is over.
* Every **10,000 points** gives you an extra life. Gems collected after the
  quota is met are worth 50% more.
* After a hit you are briefly invulnerable (you blink).

### Controls (defaults, all remappable)

| Action | Keys |
|---|---|
| Move | Arrow keys / WASD |
| Grab (dig or collect without moving) | hold Shift + direction |
| Place bomb | Space / B |
| Pause / menu | Esc / P |
| Give up this life | R |
| Toggle sound | M |

### Phones and tablets

The client is responsive and works with touch only:

* **On-screen pad.** On touch devices a D-pad plus Grab / Bomb / Pause buttons
  appear automatically (force them on or off in Settings → Graphics). Keep your
  thumb on the pad and slide it to change direction without lifting.
* **Drag to walk.** Put a finger anywhere on the cave and drag in a direction;
  the digger keeps walking while you hold. Drag the other way to turn around.
* **Portrait** puts the controls in a deck under the cave, so they never cover
  the map. **Landscape** floats them over the left and right edges.
* Tiles are sized from the screen area (bigger on phones), and the camera
  follows the digger; **Zoom** in Settings → Graphics adjusts it.
* The game **pauses by itself** when you switch apps, lock the screen or take a
  call.
* **Full screen** is in the title and pause menus where the browser supports it
  (iOS Safari doesn't; use "Add to Home Screen" there instead).
* **Vibration** on hits, deaths and explosions can be turned off in
  Settings → Graphics (only on devices that support it).

### Treasures

| Item | Kind | Points | Effect |
|---|---|---|---|
| Emerald | gem | 10 | counts towards the portal |
| Ruby | gem | 25 | counts towards the portal |
| Sapphire | gem | 50 | counts towards the portal |
| Amethyst | gem | 35 | counts towards the portal |
| Diamond | gem | 100 | counts towards the portal (Prisms and slime turn into diamonds) |
| Copper | metal | 15 | score |
| Silver | metal | 40 | score |
| Gold | metal | 75 | score |
| Platinum | metal | 150 | **double score** for 20 s |
| Rose Quartz | mineral | 20 | **+1 health** (up to 3 above your maximum) |
| Fire Opal | mineral | 50 | **+1 life** |
| Topaz | mineral | 20 | **+20 seconds** |
| Obsidian | mineral | 20 | **shield** for 12 s: immune to rocks, blasts and monsters |
| Magnetite | mineral | 20 | **magnet** for 15 s: loose treasure within 4 cells flies to you |
| Quicksilver | mineral | 20 | **speed** for 10 s: you move twice per step |
| Moonstone | mineral | 20 | **freeze** for 10 s: monsters and slime stop |
| Jade | mineral | 20 | **gravity lock** for 8 s: nothing falls |
| Pyrite | mineral | 10 | **+1 bomb**. A bomb explodes 2.2 s after you place it and blasts a 3×3 area |

Point values are multiplied by the difficulty's score multiplier and by the
platinum bonus.

### Dangers and cave features

* **Ember**: a flame that follows walls (left-hand rule). It explodes when it
  touches you, costing health. Crush it with a boulder or blast it.
* **Prism**: a crystal that follows walls (right-hand rule). When it is crushed
  or blasted it turns into **nine diamonds**.
* **Slime**: grows into dirt and empty space. If it is completely boxed in, it
  crystallises into diamonds. If it grows beyond the cave's limit, it turns into
  boulders. Monsters that touch it explode.
* **Transmuter wall**: the first boulder that falls onto it wakes it up. For a
  while, boulders that fall through it come out as gems, and gems come out as
  boulders.
* **Dark caves**: you see only what your head lamp, monsters, explosions and
  the open portal light up.

### Difficulties

| | Lives | Health | Step | Monsters | Gem quota | Time | Score |
|---|---|---|---|---|---|---|---|
| Super Easy | 9 | 6 | 175 ms | half speed | ×0.6 | ×2.0 | ×0.5 |
| Easy | 5 | 5 | 155 ms | half speed | ×0.8 | ×1.5 | ×0.75 |
| Normal | 3 | 3 | 135 ms | full | ×1.0 | ×1.0 | ×1.0 |
| Hard | 3 | 2 | 120 ms | full | ×1.15 | ×0.85 | ×1.5 |
| Super Hard | 2 | 1 | 105 ms | full | ×1.3 | ×0.7 | ×2.0 |
| Insane | 1 | 1 | 90 ms | full | ×1.45 | ×0.55 | ×3.0 |

Slime also grows faster on harder settings. Each difficulty has its own Top 10
and its own set of unlocked caves.

### Top 10

When a game ends and your score is good enough, you are asked for a name. The
name is remembered in your settings for next time. Scores are stored on the
server (`<data_dir>/scores.json`). Open the **Top 10** screen from the title
menu to see each difficulty's table.

### Settings

Settings are stored in your browser (localStorage):

* **Controls**: two key slots per action. Click a slot and press the new key;
  Esc cancels. A key can only be bound once.
* **Graphics**: zoom, interface size, particles (high/low/off), screen shake,
  smooth camera, vignette, touch controls, vibration, FPS counter.
* **Colors**: the cave palette (per cave, classic, neon, pastel, mono, forest
  or custom), custom background/dirt/brick/steel colours, the digger's overalls
  and helmet, and the interface accent colour.
* **Audio**: volume, sound effects, ambient music.
* **Game**: player name and default difficulty.

---

## Running the server

```
dashing-boulders [flags]
```

Settings are applied in this order, and later layers win:

1. built-in defaults
2. JSON configuration file (`-config file.json` or `DASHING_CONFIG`)
3. environment variables `DASHING_<NAME>`
4. command-line flags

A flag like `-tls-cert` becomes the JSON key `tls_cert` and the environment
variable `DASHING_TLS_CERT`. Unknown keys in the JSON file are rejected, so
typos are caught. See [`deploy/config.example.json`](../deploy/config.example.json)
for a complete example file.

### Utility flags

| Flag | Meaning |
|---|---|
| `-config FILE` | load a JSON config file |
| `-check` | validate configuration and all caves, then exit (status 0 = OK) |
| `-print-config` | print the effective merged configuration as JSON |
| `-version` | print the version |
| `-h` | list all flags |

### Configuration reference

| Flag / JSON key | Default | Description |
|---|---|---|
| `listen` | *(all)* | IP or host to listen on |
| `port` | `8080` | TCP port for the game (HTTPS when a certificate is set) |
| `redirect_port` | `0` | plain-HTTP port that redirects to HTTPS and serves ACME challenges (requires TLS) |
| `public_url` | | external URL used for redirects / origin checks, e.g. `https://game.example.com` |
| `tls_cert`, `tls_key` | | PEM certificate chain and key; enables HTTPS. Reloaded on change or SIGHUP |
| `tls_min_version` | `1.2` | `1.2` or `1.3` |
| `hsts` | `true` | send `Strict-Transport-Security` over TLS |
| `acme_webroot` | | directory served at `/.well-known/acme-challenge/` |
| `data_dir` | `./data` | writable directory for `scores.json` |
| `levels_dir` | | load `*.lvl` caves from here instead of the built-in ones |
| `static_dir` | | serve the web client from disk (development) |
| `title` | `Dashing Boulders` | browser title |
| `default_difficulty` | `normal` | preselected difficulty for new players |
| `top_n` | `10` | entries kept per high-score table |
| `max_name_len` | `16` | max player-name length |
| `allow_submit` | `true` | accept new high scores |
| `max_score` | `50000000` | reject higher scores |
| `session_secret` | *(random)* | HMAC key for session tokens. Set it if you run several instances behind a load balancer |
| `read_timeout` / `write_timeout` / `idle_timeout` | `10s` / `20s` / `90s` | HTTP timeouts (`"15s"` or a number of seconds) |
| `max_header_bytes` | `16384` | request header limit |
| `rate_limit` / `rate_burst` | `5` / `30` | API requests per second and burst per client IP |
| `trusted_proxies` | | CIDRs or IPs whose `X-Forwarded-For` is trusted (comma-separated on the command line) |
| `log_level` | `info` | `debug`, `info`, `warn`, `error` |
| `log_format` | `text` | `text` or `json` |
| `access_log` | `false` | log every request |
| `harden` | `true` | master switch for the in-process sandbox |
| `no_new_privs` | `true` | set `PR_SET_NO_NEW_PRIVS` |
| `drop_caps` | `true` | drop all capabilities after binding |
| `landlock` | `true` | Landlock filesystem and network restrictions |
| `seccomp` | `true` | seccomp-bpf system-call filter |
| `strict_sandbox` | `false` | refuse to start if a sandbox feature is unavailable |
| `user` / `group` | | when started as root: account to switch to after binding |

### Examples

```bash
# different port, JSON logs
dashing-boulders -port 3000 -log-format json

# config file plus an override from the environment
DASHING_PORT=8081 dashing-boulders -config /etc/dashing-boulders/config.json

# HTTPS on 443 with an HTTP->HTTPS redirect on 80, started as root, dropping to a user
sudo dashing-boulders -port 443 -redirect-port 80 \
  -tls-cert /etc/dashing-boulders/tls/fullchain.pem -tls-key /etc/dashing-boulders/tls/privkey.pem \
  -user dashing-boulders -group dashing-boulders -data-dir /var/lib/dashing-boulders

# behind nginx on the same host
dashing-boulders -listen 127.0.0.1 -port 8080 -trusted-proxies 127.0.0.1/32

# custom caves, developer mode
dashing-boulders -levels-dir ./mycaves -static-dir ./web -access-log
```

### Signals

| Signal | Effect |
|---|---|
| `SIGHUP` | reload the TLS certificate and key (`systemctl reload dashing-boulders`) |
| `SIGINT`, `SIGTERM` | graceful shutdown: open requests get up to 10 s to finish |
