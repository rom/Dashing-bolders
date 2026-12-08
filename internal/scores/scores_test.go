package scores

import (
	"testing"
	"time"
)

func valid(d string) bool { return d == "normal" || d == "hard" }

func TestStore(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir, 3, valid)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC().Truncate(time.Second)
	for i, sc := range []int64{100, 300, 200, 50} {
		rank, err := s.Add(Entry{Name: "p", Score: sc, Level: 1, Difficulty: "normal", Date: now.Add(time.Duration(i) * time.Second)})
		if err != nil {
			t.Fatal(err)
		}
		if sc == 50 && rank != 0 {
			t.Errorf("50 should not qualify, rank %d", rank)
		}
	}
	top := s.Top("normal")
	if len(top) != 3 || top[0].Score != 300 || top[2].Score != 100 {
		t.Fatalf("unexpected table %+v", top)
	}
	if !s.Qualifies("normal", 150) || s.Qualifies("normal", 10) || !s.Qualifies("hard", 1) {
		t.Error("Qualifies wrong")
	}
	if _, err := s.Add(Entry{Name: "x", Score: 1, Difficulty: "easy"}); err == nil {
		t.Error("unknown difficulty accepted")
	}
	// persistence
	s2, err := Open(dir, 3, valid)
	if err != nil {
		t.Fatal(err)
	}
	if got := s2.Top("normal"); len(got) != 3 || got[0].Score != 300 {
		t.Fatalf("reload: %+v", got)
	}
}

func TestCleanName(t *testing.T) {
	cases := map[string]string{
		"  Alice  ":           "Alice",
		"a\u0000b\tc":         "ab c",
		"<script>x</script>":  "scriptx/s",
		"very long name here": "very long",
		"":                    "",
	}
	for in, want := range cases {
		if got := CleanName(in, 9); got != want {
			t.Errorf("CleanName(%q) = %q, want %q", in, got, want)
		}
	}
}
