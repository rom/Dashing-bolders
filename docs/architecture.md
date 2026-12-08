# Design and architecture

## Overview

```
 ┌───────────────────────────── Browser ─────────────────────────────┐
 │  index.html + css  ──  main.js (screens, HUD, settings, loop)     │
 │        │                 │            │            │              │
 │     input.js         engine.js    renderer.js   audio.js          │
 │  (keys/touch →     (deterministic  (Canvas 2D,   (Web Audio       │
 │   actions)          tick model)     sprites.js)   synthesis)      │
 │                          │                                        │
 │                       api.js ── fetch JSON ───────────────┐       │
 └───────────────────────────────────────────────────────────┼───────┘
                                                             │ HTTPS
 ┌──────────────────────── dashing-boulders (Go) ────────────┼───────┐
 │ config ─► main ─► levels (parse/validate *.lvl, embedded)  │       │
 │              │                                             ▼       │
 │              ├─► scores (Top-N JSON store, atomic writes)          │
 │              ├─► server (mux, security headers, rate limiter,      │
 │              │           session tokens, TLS reloader, redirect)   │
 │              └─► harden (user switch, caps, NNP, Landlock, seccomp)│
 └────────────────────────────────────────────────────────────────────┘
```

The game itself runs entirely in the browser. The server is deliberately
small. It:

* serves the static client, which is embedded in the binary with `go:embed`
* serves the cave definitions as JSON
* stores and serves the high-score tables
* issues the session tokens used to submit scores

Because of this split, the server has no game state, scales trivially, and has
a very small attack surface. That makes it easy to lock down hard.

## Server (Go)

### Packages

| Package | Responsibility |
|---|---|
| `cmd/dashing-boulders` | wiring: load config → load caves → open store → bind sockets → sandbox → serve; signal handling |
| `internal/config` | layered configuration (defaults → JSON → env → flags) built by reflection over one tagged struct, so each option is declared once; validation |
| `internal/levels` | `*.lvl` parser and validator; built-in caves embedded from `builtin/` |
| `internal/scores` | per-difficulty Top-N tables in one JSON file; sorted insert; atomic save (temp file + fsync + rename, mode 0600); name sanitising |
| `internal/server` | HTTP handlers, middleware, rate limiting, session tokens, TLS config and hot reload, HTTP→HTTPS redirect, ACME webroot |
| `internal/harden` | Linux sandbox (see [security.md](security.md)); no-op stubs on other OSes |
| `web` | `embed.FS` with the client |

### Start-up sequence

1. Parse the configuration and validate it (bad configuration → exit code 2).
2. Load and validate the caves. `-check` stops here.
3. Open the score store. This creates `data_dir` and probes that it is writable.
4. Load the TLS key pair.
5. **Bind all sockets.** This is the only point where a privileged port needs `CAP_NET_BIND_SERVICE`.
6. Make the data directory owned by the target user (only when root and `-user` is set).
7. **Sandbox** (`harden.Apply`): empty the bounding set → prepare the Landlock
   ruleset → switch user → clear capabilities → `no_new_privs` → enforce
   Landlock → load seccomp.
8. Serve until SIGTERM/SIGINT, then shut down gracefully. SIGHUP reloads the
   certificates.

Everything that needs the filesystem outside the allowed paths (time zone data,
`/etc/mime.types`, `/etc/passwd`) is read before step 7.

### HTTP API

All endpoints return JSON. `/api/*` responses are `Cache-Control: no-store`
and go through the per-IP rate limiter.

| Method & path | Description |
|---|---|
| `GET /api/info` | title, version, difficulties, default difficulty, `topN`, `maxNameLen`, `allowSubmit`, level count |
| `GET /api/levels` | `{levels:[{id,name,hint,required,time,dark,theme,width,height,map[],slimeRate,slimeMax,transmuteTime,available,unbounded}]}`, with an ETag |
| `GET /api/scores` | all tables: `{tables:{difficulty:[entry…]}}` |
| `GET /api/scores?difficulty=hard` | `{difficulty, entries:[{name,score,level,gems,difficulty,date}]}` |
| `POST /api/session` | `{token}`: a single-use submission token |
| `POST /api/scores` | body `{token,name,score,level,gems,difficulty}` → `{rank, entries}` (rank 0 = did not qualify) |
| `GET /healthz` | `ok` |
| `GET /.well-known/acme-challenge/*` | files from `acme_webroot` (if configured) |

To submit a score, the request must:

* be `Content-Type: application/json`, at most 4 KiB, with no unknown fields
* pass the same-origin check (`Origin`)
* carry a valid name, difficulty and plausible values (score `1..max_score`,
  level `1..levels+1`)
* carry a token that has a valid HMAC-SHA256, is between 5 s and 24 h old, and
  has not been used before

Names are trimmed, their whitespace is collapsed, control characters and
HTML-significant characters are removed, and they are truncated. The client
never puts names into the page as HTML either.

### Session tokens

`token = base64url( issued_at[8] ‖ nonce[16] ‖ HMAC-SHA256(key, issued_at‖nonce)[32] )`

The key is random for each process start unless `session_secret` is set. Used
nonces are remembered until the token could no longer be valid anyway. Because
the game runs on the client, this cannot stop a determined cheater. It does stop
replays, trivial scripted floods and cross-site submissions, which is the right
amount of effort for a hobby leaderboard.

### Static files

Static files are served from the embedded FS (or from `static_dir`). The server
uses `http.ServeContent` (range and conditional requests), computes SHA-256
ETags lazily, and sends `Cache-Control: no-cache` for HTML and a short max-age
with revalidation for assets. Dotfiles, `.go` files and directories are never
served.

## Client (JavaScript, no dependencies)

The client is written as plain ES modules: no framework, no build step and no
third-party code. That keeps the strict CSP (`script-src 'self'`, no inline
code) easy to maintain, and the embedded client is about 150 KB.

### Modules

| Module | Responsibility |
|---|---|
| `tiles.js` | tile ids, map legend, item catalogue (points, powers, glow colours), power durations, difficulty table |
| `engine.js` | the simulation: grid, physics, enemies, slime, explosions, powers, scoring, lives, timer. No DOM access, so it runs and is tested in Node |
| `sprites.js` | procedural painting of every sprite (terrain, 18 items, boulder variants, digger, monsters, portal, bomb, explosion) |
| `renderer.js` | camera, culling, interpolation, particles, lighting, palettes, screen effects |
| `audio.js` | synthesised sound effects and ambient music |
| `input.js` | key-binding map, last-pressed-wins direction, edge-triggered actions, touch D-pad (slide between directions) and drag-to-walk on the canvas |
| `settings.js` | persistent settings, default bindings, level-unlock progress |
| `api.js` | fetch wrapper |
| `main.js` | screens and menus, the game loop, HUD, Top 10 flow, settings and help UI |

### Simulation model

The cave is a grid stored in typed arrays:

| Array | Meaning |
|---|---|
| `grid` (Uint8) | tile type |
| `flags` (Uint8) | `FALLING`, `SCANNED` (already processed this tick) |
| `dir` (Uint8) | enemy heading / per-object visual seed |
| `aux` (Int16) | boulder rotation, bomb fuse, explosion stage and kind |
| `ox`, `oy` (Int8) | offset of the last move (for interpolation) |

The simulation advances in fixed **ticks** (`tickMs` depends on the
difficulty). In each tick:

1. Timers count down (time limit, power-ups, invulnerability).
2. The player acts first. With *speed* it acts twice. Possible actions are:
   dig, move, collect, push (the boulder must be pushed for 2 ticks), grab
   (act without moving), place a bomb, enter the portal.
3. The world is scanned top-to-bottom and left-to-right. An object that moved
   this tick is marked `SCANNED`, so it is not processed twice.
   * **Falling objects** (boulders and all treasures): fall into empty cells. A
     falling object that lands on the player hurts them (boulder) or is
     collected (treasure). One that lands on a monster explodes it. One that
     lands on an awake transmuter is converted. Objects roll off round things
     (boulders, treasures, brick) when the side cell and the cell diagonally
     below are free.
   * **Ember / Prism**: explode when next to the player or slime. Otherwise
     they follow a wall: try to turn (left for embers, right for prisms), else
     go straight, else rotate the other way.
   * **Slime**: grows into a random neighbouring cell with probability
     `slimeRate`. After the scan, if no slime cell can grow it all becomes
     diamonds. If there are more than `slimeMax` cells it all becomes boulders.
   * **Explosions** burn for 5 ticks and then leave empty space, or diamonds
     for prisms. They spread to neighbouring monsters and bombs.
   * **Bombs** count down their fuse and then explode.
4. The magnet pulls nearby loose treasure one cell towards the player.

The engine sends **events** (`dig`, `collect`, `land`, `explode`, `hurt`,
`exitOpen`, …) that the renderer, the audio and the UI react to. It never calls
them directly. Randomness comes from a seeded PRNG for each cave.

### Rendering pipeline

The renderer draws once per animation frame, independently of the tick rate:

1. **Camera**: it follows the interpolated player position with exponential
   smoothing, clamped to the cave, and adds screen shake.
2. **Culling**: only visible cells plus a 1-cell margin are drawn.
3. **Terrain pass**: dirt (4 texture variants and lit or shadowed edges facing
   tunnels), brick, steel, transmuter (animated while awake), tunnel floor with
   rounded carved corners.
4. **Actor pass**: every moving object is drawn at
   `cell + offset × (1 − α)`, where `α` is the fraction of the current tick that
   has passed. Movement therefore looks smooth at any frame rate and tick rate.
   Boulders rotate as they roll, treasures bob and twinkle, and minerals and
   metals have a pulsing coloured glow. The digger, monsters, portal, bomb and
   explosions are animated vector drawings that are redrawn every frame.
5. **Particles**: dirt chunks, sparks, smoke, rings and floating score text,
   pooled and capped by the particle setting.
6. **Lighting** for dark caves: a full-screen darkness layer with light holes
   cut out (`destination-out`) for the head lamp (flickering), monsters,
   explosions, the open portal and gem glints.
7. **Post effects**: vignette, colour flashes (damage, explosions, portal opening).

All static sprites are painted once into off-screen canvases for the current
tile size and palette. The tile size is
`devicePixelRatio × min(width/22, height/13) × zoom`. The atlas is rebuilt when
the zoom, the window size or the palette changes, so the graphics stay sharp on
HiDPI screens.

### Game loop

`requestAnimationFrame` drives a fixed-timestep accumulator. It runs at most 5
ticks per frame to recover after the tab was in the background, then renders
with the remaining fraction as `α`. The title screen runs a demo cave behind the
menu with a slowly drifting camera.

### Persistence in the browser

`localStorage` holds:

* `dashing-boulders.settings.v1`: settings
* `dashing-boulders.progress.v1`: unlocked caves for each difficulty

No cookies are used.
