// Package scores implements the persistent high-score tables (one per
// difficulty) stored as a single JSON file with atomic replacement.
package scores

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
)

// Entry is a single high-score row.
type Entry struct {
	Name       string    `json:"name"`
	Score      int64     `json:"score"`
	Level      int       `json:"level"`      // highest level reached (1-based)
	Gems       int       `json:"gems"`       // total collectibles picked up
	Difficulty string    `json:"difficulty"` // difficulty identifier
	Date       time.Time `json:"date"`
}

type fileFormat struct {
	Version int                `json:"version"`
	Tables  map[string][]Entry `json:"tables"`
}

// Store is a concurrency-safe high-score store.
type Store struct {
	mu     sync.RWMutex
	path   string
	topN   int
	tables map[string][]Entry
	valid  func(string) bool
}

// Open loads (or creates) the store at dir/scores.json.
func Open(dir string, topN int, validDifficulty func(string) bool) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("create data dir: %w", err)
	}
	s := &Store{
		path:   filepath.Join(dir, "scores.json"),
		topN:   topN,
		tables: map[string][]Entry{},
		valid:  validDifficulty,
	}
	b, err := os.ReadFile(s.path)
	switch {
	case errors.Is(err, os.ErrNotExist):
		// Probe that the directory is writable now, not at first submission.
		return s, s.saveLocked()
	case err != nil:
		return nil, err
	}
	var ff fileFormat
	if err := json.Unmarshal(b, &ff); err != nil {
		return nil, fmt.Errorf("parse %s: %w", s.path, err)
	}
	for d, list := range ff.Tables {
		if !validDifficulty(d) {
			continue
		}
		sortEntries(list)
		if len(list) > topN {
			list = list[:topN]
		}
		s.tables[d] = list
	}
	return s, nil
}

// Path returns the database file path.
func (s *Store) Path() string { return s.path }

func sortEntries(l []Entry) {
	sort.SliceStable(l, func(i, j int) bool {
		if l[i].Score != l[j].Score {
			return l[i].Score > l[j].Score
		}
		if l[i].Level != l[j].Level {
			return l[i].Level > l[j].Level
		}
		return l[i].Date.Before(l[j].Date)
	})
}

// Top returns a copy of the table for difficulty d.
func (s *Store) Top(d string) []Entry {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return append([]Entry{}, s.tables[d]...)
}

// All returns copies of every table.
func (s *Store) All() map[string][]Entry {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make(map[string][]Entry, len(s.tables))
	for k, v := range s.tables {
		out[k] = append([]Entry{}, v...)
	}
	return out
}

// Qualifies reports whether score would enter the table for d.
func (s *Store) Qualifies(d string, score int64) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	t := s.tables[d]
	return score > 0 && (len(t) < s.topN || score > t[len(t)-1].Score)
}

// Add inserts e and returns its 1-based rank, or 0 if it did not qualify.
func (s *Store) Add(e Entry) (int, error) {
	if !s.valid(e.Difficulty) {
		return 0, fmt.Errorf("unknown difficulty %q", e.Difficulty)
	}
	if e.Score <= 0 {
		return 0, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	t := append(s.tables[e.Difficulty], e)
	sortEntries(t)
	rank := 0
	for i := range t {
		if t[i] == e {
			rank = i + 1
			break
		}
	}
	if len(t) > s.topN {
		t = t[:s.topN]
	}
	if rank > s.topN {
		return 0, nil
	}
	old := s.tables[e.Difficulty]
	s.tables[e.Difficulty] = t
	if err := s.saveLocked(); err != nil {
		s.tables[e.Difficulty] = old
		return 0, err
	}
	return rank, nil
}

// saveLocked writes the file atomically (temp file + fsync + rename).
func (s *Store) saveLocked() error {
	b, err := json.MarshalIndent(fileFormat{Version: 1, Tables: s.tables}, "", "  ")
	if err != nil {
		return err
	}
	dir := filepath.Dir(s.path)
	f, err := os.CreateTemp(dir, ".scores-*.tmp")
	if err != nil {
		return err
	}
	tmp := f.Name()
	ok := false
	defer func() {
		if !ok {
			os.Remove(tmp)
		}
	}()
	if err := f.Chmod(0o600); err != nil {
		f.Close()
		return err
	}
	if _, err := f.Write(b); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmp, s.path); err != nil {
		return err
	}
	ok = true
	return nil
}

// CleanName normalises a player name: trims, collapses whitespace, removes
// control and non-printable characters and limits the length (in runes).
func CleanName(name string, max int) string {
	var b strings.Builder
	space := false
	n := 0
	for _, r := range strings.TrimSpace(name) {
		if n >= max {
			break
		}
		switch {
		case unicode.IsSpace(r):
			if !space && b.Len() > 0 {
				b.WriteRune(' ')
				n++
			}
			space = true
			continue
		case !unicode.IsPrint(r) || r == '<' || r == '>' || r == '&' || r == '"' || r == '\'' || r == '`':
			continue
		}
		space = false
		b.WriteRune(r)
		n++
	}
	return strings.TrimSpace(b.String())
}
