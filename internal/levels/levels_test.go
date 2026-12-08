package levels

import (
	"strings"
	"testing"
)

func TestBuiltinLevels(t *testing.T) {
	lv, err := Load("")
	if err != nil {
		t.Fatal(err)
	}
	if len(lv) < 10 {
		t.Fatalf("need at least 10 levels, have %d", len(lv))
	}
	for _, l := range lv {
		if l.Width != len(l.Map[0]) || l.Height != len(l.Map) {
			t.Errorf("%s: bad dimensions", l.ID)
		}
	}
}

const good = `name: T
required: 1
time: 60
map:
SSSSSSSS
SP.....S
S..e...S
S......S
S......S
S......S
S.....XS
SSSSSSSS
`

func TestParse(t *testing.T) {
	l, err := Parse("t", strings.NewReader(good))
	if err != nil {
		t.Fatal(err)
	}
	if l.Available != 1 || l.Required != 1 || l.Width != 8 {
		t.Fatalf("%+v", l)
	}
}

func TestParseErrors(t *testing.T) {
	bad := map[string]string{
		"no player":  strings.Replace(good, "P", ".", 1),
		"no exit":    strings.Replace(good, "X", ".", 1),
		"bad tile":   strings.Replace(good, "e", "?", 1),
		"border":     strings.Replace(good, "SP", ".P", 1),
		"too greedy": strings.Replace(good, "required: 1", "required: 5", 1),
		"ragged":     strings.Replace(good, "S......S\nS......S", "S......S\nS.....S", 1),
		"unknown":    "colour: red\n" + good,
	}
	for name, src := range bad {
		if _, err := Parse(name, strings.NewReader(src)); err == nil {
			t.Errorf("%s: expected error", name)
		}
	}
}
