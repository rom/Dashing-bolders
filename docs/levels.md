# Cave (level) format

The built-in caves live in `internal/levels/builtin/*.lvl` and are embedded in
the binary. To use your own set, put `*.lvl` files in a directory and start the
server with `-levels-dir DIR`. Your set *replaces* the built-in caves. Files
are played in file-name order, so name them `level01.lvl`, `level02.lvl`, …
Run `dashing-boulders -levels-dir DIR -check` to validate a set.

## File structure

```
; comments start with a semicolon
name: Rolling Stones
hint: Boulders roll off each other and off brick walls.
required: 12
time: 170
theme: earth
map:
SSSSSSSSSSSSSSSSSSSS
SP..O.O....e......XS
S..................S
...
SSSSSSSSSSSSSSSSSSSS
```

Header keys (`key: value`, case-insensitive):

| Key | Required | Meaning |
|---|---|---|
| `name` | yes | cave name shown in the intro and HUD |
| `hint` | no | one-line tip shown before the cave starts |
| `required` | yes | gems needed to open the portal (at *normal*; scaled by difficulty) |
| `time` | no (150) | seconds at *normal*; scaled by difficulty, 10–3600 |
| `theme` | no | palette: `earth`, `lava`, `crystal`, `metal`, `toxic`, `arcane`, `deep`, `ice` |
| `dark` | no | `true` to light the cave only by the head lamp, monsters and explosions |
| `slime_rate` | no (0.04) | chance per tick that a slime cell grows |
| `slime_max` | no (160) | slime turns into boulders above this many cells |
| `transmute_time` | no (20) | seconds a transmuter wall stays active |

The line `map:` starts the grid. Every row must have the same width (8–200),
and there must be 8–120 rows. The whole border must be steel `S`. The map needs
exactly one `P` and at least one `X`. `required` may not exceed the number of
gems that can be obtained: gems on the map, plus nine for each Prism. Caves with
slime or a transmuter wall are exempt, because those can create more gems.

## Legend

| Char | Tile | Char | Tile |
|---|---|---|---|
| `S` | steel wall (indestructible) | `e` | emerald (gem) |
| `#` | brick wall | `r` | ruby (gem) |
| `.` | dirt | `s` | sapphire (gem) |
| ` ` (space) | empty | `d` | diamond (gem) |
| `O` | boulder | `a` | amethyst (gem) |
| `P` | player start | `c` | copper (metal) |
| `X` | exit portal | `v` | silver (metal) |
| `F` | Ember (monster) | `g` | gold (metal) |
| `B` | Prism (monster, becomes 9 diamonds) | `p` | platinum (metal, double score) |
| `Z` | slime | `h` | rose quartz (+1 health) |
| `M` | transmuter wall | `l` | fire opal (+1 life) |
| | | `t` | topaz (+20 s) |
| | | `b` | obsidian (shield) |
| | | `m` | magnetite (magnet) |
| | | `q` | quicksilver (speed) |
| | | `f` | moonstone (freeze) |
| | | `j` | jade (gravity lock) |
| | | `y` | pyrite (+1 bomb) |

## Design tips

* Monsters only move through **empty** cells. Surround them with dirt to keep
  them in place until the player digs them free.
* A boulder only hurts or crushes something while it is *falling*. Leave a gap
  of at least one cell between a boulder and a transmuter wall, a monster box or
  a trap, so that the boulder can build up a fall.
* Boulders resting on top of a prism or ember with nothing in between explode
  them as soon as the monster moves away and the boulder drops. Use that for
  intentional traps only.
* Slime that is fully boxed in becomes diamonds right away. If you want the
  player to work for it, use brick (bombable) rather than steel, or leave a
  dirt opening.
* Test your cave on *super easy* and on *insane*. The gem quota is scaled by
  0.6–1.45, and the time by 2.0–0.55.
