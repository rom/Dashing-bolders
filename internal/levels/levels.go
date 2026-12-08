// Package levels parses and validates cave definitions (*.lvl files).
//
// A level file is a small header of "key: value" lines followed by a line
// containing only "map:" and the rows of the cave. Lines starting with ';'
// are comments. See docs/levels.md for the full format and legend.
package levels

import (
	"bufio"
	"embed"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"sort"
	"strconv"
	"strings"
)

//go:embed builtin/*.lvl
var builtin embed.FS

// Tile legend. Must stay in sync with web/js/tiles.js.
const (
	Steel     = 'S'
	Brick     = '#'
	Dirt      = '.'
	Empty     = ' '
	Boulder   = 'O'
	Player    = 'P'
	Exit      = 'X'
	Ember     = 'F'
	Prism     = 'B'
	Slime     = 'Z'
	Transmute = 'M'
)

// QuotaGems are tiles that count towards the exit quota.
const QuotaGems = "ersda"

// Collectibles are all pick-ups (gems, metals and special minerals).
const Collectibles = QuotaGems + "cvgp" + "hltbmqfjy"

// Valid contains every legal map character.
const Valid = "S#. OPXFBZM" + Collectibles

// Level is a parsed cave, serialised to the client as JSON.
type Level struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Hint     string   `json:"hint,omitempty"`
	Required int      `json:"required"`
	Time     int      `json:"time"` // seconds at "normal"
	Dark     bool     `json:"dark,omitempty"`
	Theme    string   `json:"theme,omitempty"`
	Width    int      `json:"width"`
	Height   int      `json:"height"`
	Map      []string `json:"map"`
	// SlimeRate is the per-tick growth probability of slime (0..1).
	SlimeRate float64 `json:"slimeRate,omitempty"`
	// SlimeMax: slime turns into boulders once it exceeds this many cells.
	SlimeMax int `json:"slimeMax,omitempty"`
	// TransmuteTime: seconds a transmuter wall stays active once triggered.
	TransmuteTime int `json:"transmuteTime,omitempty"`
	// Available counts the quota gems obtainable on the map (static gems
	// plus 9 per prism); informational for the client.
	Available int `json:"available"`
	// Unbounded is true when slime or a transmuter wall can create more
	// gems than are placed on the map.
	Unbounded bool `json:"unbounded,omitempty"`
}

// Limits for map dimensions.
const (
	MinSize = 8
	MaxW    = 200
	MaxH    = 120
)

// Parse reads a level from r. id is used for messages and the ID field.
func Parse(id string, r io.Reader) (*Level, error) {
	lv := &Level{ID: id, Time: 150, SlimeRate: 0.04, SlimeMax: 160, TransmuteTime: 20}
	sc := bufio.NewScanner(io.LimitReader(r, 1<<20))
	inMap := false
	lineNo := 0
	for sc.Scan() {
		lineNo++
		line := strings.TrimRight(sc.Text(), "\r")
		if inMap {
			if strings.TrimSpace(line) == "" && len(lv.Map) > 0 {
				// trailing blank lines end the map
				continue
			}
			lv.Map = append(lv.Map, line)
			continue
		}
		t := strings.TrimSpace(line)
		if t == "" || strings.HasPrefix(t, ";") {
			continue
		}
		if t == "map:" {
			inMap = true
			continue
		}
		k, v, ok := strings.Cut(t, ":")
		if !ok {
			return nil, fmt.Errorf("%s:%d: expected 'key: value'", id, lineNo)
		}
		k, v = strings.ToLower(strings.TrimSpace(k)), strings.TrimSpace(v)
		var err error
		switch k {
		case "name":
			lv.Name = v
		case "hint":
			lv.Hint = v
		case "theme":
			lv.Theme = v
		case "required":
			lv.Required, err = strconv.Atoi(v)
		case "time":
			lv.Time, err = strconv.Atoi(v)
		case "dark":
			lv.Dark, err = strconv.ParseBool(v)
		case "slime_rate":
			lv.SlimeRate, err = strconv.ParseFloat(v, 64)
		case "slime_max":
			lv.SlimeMax, err = strconv.Atoi(v)
		case "transmute_time":
			lv.TransmuteTime, err = strconv.Atoi(v)
		default:
			return nil, fmt.Errorf("%s:%d: unknown key %q", id, lineNo, k)
		}
		if err != nil {
			return nil, fmt.Errorf("%s:%d: %s: %w", id, lineNo, k, err)
		}
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	// drop trailing blank rows
	for len(lv.Map) > 0 && strings.TrimSpace(lv.Map[len(lv.Map)-1]) == "" {
		lv.Map = lv.Map[:len(lv.Map)-1]
	}
	return lv, lv.validate()
}

func (lv *Level) validate() error {
	var errs []error
	add := func(f string, a ...any) { errs = append(errs, fmt.Errorf(lv.ID+": "+f, a...)) }
	if lv.Name == "" {
		add("missing name")
	}
	if lv.Time < 10 || lv.Time > 3600 {
		add("time %d out of range 10..3600", lv.Time)
	}
	if lv.SlimeRate < 0 || lv.SlimeRate > 1 {
		add("slime_rate out of range 0..1")
	}
	if lv.TransmuteTime < 1 || lv.TransmuteTime > 600 {
		add("transmute_time out of range 1..600")
	}
	h := len(lv.Map)
	if h < MinSize || h > MaxH {
		add("map height %d out of range %d..%d", h, MinSize, MaxH)
		return errors.Join(errs...)
	}
	w := len(lv.Map[0])
	if w < MinSize || w > MaxW {
		add("map width %d out of range %d..%d", w, MinSize, MaxW)
	}
	players, exits, makers := 0, 0, 0
	for y, row := range lv.Map {
		if len(row) != w {
			add("row %d has width %d, expected %d", y+1, len(row), w)
			continue
		}
		for x := 0; x < w; x++ {
			c := row[x]
			if !strings.ContainsRune(Valid, rune(c)) {
				add("row %d col %d: invalid tile %q", y+1, x+1, c)
				continue
			}
			if (y == 0 || y == h-1 || x == 0 || x == w-1) && c != Steel {
				add("row %d col %d: border must be steel 'S'", y+1, x+1)
			}
			switch {
			case c == Player:
				players++
			case c == Exit:
				exits++
			case c == Prism:
				lv.Available += 9
			case c == Slime || c == Transmute:
				makers++
			case strings.IndexByte(QuotaGems, c) >= 0:
				lv.Available++
			}
		}
	}
	if players != 1 {
		add("need exactly one player start 'P', found %d", players)
	}
	if exits < 1 {
		add("need at least one exit 'X'")
	}
	if lv.Required < 1 {
		add("required must be >= 1")
	}
	lv.Unbounded = makers > 0
	if !lv.Unbounded && lv.Required > lv.Available {
		add("required %d exceeds available gems %d", lv.Required, lv.Available)
	}
	lv.Width, lv.Height = w, h
	return errors.Join(errs...)
}

// LoadFS loads all *.lvl files of dir in fsys, sorted by file name.
func LoadFS(fsys fs.FS, dir string) ([]*Level, error) {
	matches, err := fs.Glob(fsys, path.Join(dir, "*.lvl"))
	if err != nil {
		return nil, err
	}
	sort.Strings(matches)
	var out []*Level
	var errs []error
	for _, m := range matches {
		f, err := fsys.Open(m)
		if err != nil {
			errs = append(errs, err)
			continue
		}
		lv, err := Parse(strings.TrimSuffix(path.Base(m), ".lvl"), f)
		f.Close()
		if err != nil {
			errs = append(errs, err)
			continue
		}
		out = append(out, lv)
	}
	if err := errors.Join(errs...); err != nil {
		return nil, err
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("no *.lvl files found in %s", dir)
	}
	return out, nil
}

// Load returns the built-in levels, or those of dir if dir is not empty.
func Load(dir string) ([]*Level, error) {
	if dir == "" {
		return LoadFS(builtin, "builtin")
	}
	return LoadFS(os.DirFS(dir), ".")
}
