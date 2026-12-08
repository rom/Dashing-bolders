package server

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/rom/dashing-bolders/internal/config"
	"github.com/rom/dashing-bolders/internal/levels"
	"github.com/rom/dashing-bolders/internal/scores"
)

func newTestServer(t *testing.T) *Server {
	t.Helper()
	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	cfg.RateBurst = 1000
	store, err := scores.Open(cfg.DataDir, cfg.TopN, config.ValidDifficulty)
	if err != nil {
		t.Fatal(err)
	}
	lv, err := levels.Load("")
	if err != nil {
		t.Fatal(err)
	}
	static := fstest.MapFS{"index.html": {Data: []byte("<!doctype html><title>x</title>")}, "js/a.js": {Data: []byte("1")}}
	s, err := New(cfg, slog.New(slog.NewTextHandler(io.Discard, nil)), store, lv, static, "test")
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func do(h http.Handler, method, path, body string, hdr map[string]string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	for k, v := range hdr {
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestStaticAndHeaders(t *testing.T) {
	h := newTestServer(t).Handler()
	w := do(h, "GET", "/", "", nil)
	if w.Code != 200 || !strings.Contains(w.Body.String(), "doctype") {
		t.Fatalf("index: %d", w.Code)
	}
	for _, k := range []string{"Content-Security-Policy", "X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy"} {
		if w.Header().Get(k) == "" {
			t.Errorf("missing header %s", k)
		}
	}
	// the mux cleans the path (redirect); the cleaned path must not exist
	if w := do(h, "GET", "/../../etc/passwd", "", nil); w.Code != 404 && w.Code != 301 {
		t.Errorf("traversal: %d", w.Code)
	}
	if w := do(h, "GET", "/etc/passwd", "", nil); w.Code != 404 {
		t.Errorf("outside file served: %d", w.Code)
	}
	if w := do(h, "GET", "/js/a.js", "", nil); w.Code != 200 || w.Header().Get("ETag") == "" {
		t.Errorf("asset: %d", w.Code)
	}
	if w := do(h, "DELETE", "/", "", nil); w.Code != 405 {
		t.Errorf("DELETE: %d", w.Code)
	}
}

func TestLevelsAndInfo(t *testing.T) {
	h := newTestServer(t).Handler()
	w := do(h, "GET", "/api/levels", "", nil)
	var lv struct{ Levels []levels.Level }
	if err := json.Unmarshal(w.Body.Bytes(), &lv); err != nil || len(lv.Levels) < 10 {
		t.Fatalf("levels: %v %d", err, len(lv.Levels))
	}
	etag := w.Header().Get("ETag")
	if w := do(h, "GET", "/api/levels", "", map[string]string{"If-None-Match": etag}); w.Code != 304 {
		t.Errorf("etag: %d", w.Code)
	}
	if w := do(h, "GET", "/api/info", "", nil); w.Code != 200 || !strings.Contains(w.Body.String(), "insane") {
		t.Errorf("info: %s", w.Body)
	}
}

func TestSubmitFlow(t *testing.T) {
	s := newTestServer(t)
	s.tokens.minAge = 0
	h := s.Handler()
	var tok struct{ Token string }
	json.Unmarshal(do(h, "POST", "/api/session", "", nil).Body.Bytes(), &tok)
	ct := map[string]string{"Content-Type": "application/json"}
	body := `{"token":"` + tok.Token + `","name":"Ada","score":500,"level":2,"gems":10,"difficulty":"hard"}`
	w := do(h, "POST", "/api/scores", body, ct)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"rank":1`) {
		t.Fatalf("submit: %d %s", w.Code, w.Body)
	}
	if w := do(h, "POST", "/api/scores", body, ct); w.Code != 403 {
		t.Errorf("replay accepted: %d", w.Code)
	}
	bad := []string{
		`{"token":"x","name":"A","score":1,"level":1,"gems":0,"difficulty":"hard"}`,
		`{"token":"x","name":"","score":1,"level":1,"gems":0,"difficulty":"hard"}`,
		`{"token":"x","name":"A","score":-1,"level":1,"gems":0,"difficulty":"hard"}`,
		`{"token":"x","name":"A","score":1,"level":99,"gems":0,"difficulty":"hard"}`,
		`{"token":"x","name":"A","score":1,"level":1,"gems":0,"difficulty":"nope"}`,
		`{"token":"x","extra":1}`,
		`not json`,
	}
	for _, b := range bad {
		if w := do(h, "POST", "/api/scores", b, ct); w.Code == 200 {
			t.Errorf("accepted bad body %s", b)
		}
	}
	if w := do(h, "POST", "/api/scores", body, nil); w.Code != 415 {
		t.Errorf("missing content type: %d", w.Code)
	}
	w = do(h, "GET", "/api/scores?difficulty=hard", "", nil)
	if !strings.Contains(w.Body.String(), "Ada") {
		t.Errorf("scores: %s", w.Body)
	}
	if w := do(h, "GET", "/api/scores?difficulty=zzz", "", nil); w.Code != 400 {
		t.Errorf("bad difficulty: %d", w.Code)
	}
}

func TestRateLimiter(t *testing.T) {
	l := newRateLimiter(1, 2)
	now := time.Unix(1000, 0)
	l.now = func() time.Time { return now }
	if !l.allow("a") || !l.allow("a") || l.allow("a") {
		t.Fatal("burst not enforced")
	}
	if !l.allow("b") {
		t.Fatal("keys not independent")
	}
	now = now.Add(1100 * time.Millisecond)
	if !l.allow("a") {
		t.Fatal("refill failed")
	}
}

func TestClientIP(t *testing.T) {
	r := newIPResolver([]string{"10.0.0.0/8"})
	req := httptest.NewRequest("GET", "/", nil)
	req.RemoteAddr = "10.1.2.3:555"
	req.Header.Set("X-Forwarded-For", "203.0.113.9, 10.0.0.5")
	if got := r.clientIP(req); got != "203.0.113.9" {
		t.Errorf("trusted proxy: %s", got)
	}
	req.RemoteAddr = "198.51.100.1:1"
	if got := r.clientIP(req); got != "198.51.100.1" {
		t.Errorf("untrusted peer must not be able to spoof: %s", got)
	}
}

func TestTokenAge(t *testing.T) {
	s, _ := newSessionTokens("secret")
	now := time.Unix(10000, 0)
	s.now = func() time.Time { return now }
	tok, _ := s.issue()
	if err := s.redeem(tok); err != errTokenAge {
		t.Errorf("fresh token: %v", err)
	}
	now = now.Add(time.Minute)
	if err := s.redeem(tok[:len(tok)-2] + "AA"); err != errTokenInvalid {
		t.Errorf("tampered token: %v", err)
	}
	if err := s.redeem(tok); err != nil {
		t.Errorf("valid token: %v", err)
	}
}

func TestRedirect(t *testing.T) {
	s := newTestServer(t)
	s.cfg.Port = 443
	w := do(s.RedirectHandler(), "GET", "http://game.example/x?y=1", "", nil)
	if w.Code != 301 || w.Header().Get("Location") != "https://game.example/x?y=1" {
		t.Errorf("redirect: %d %s", w.Code, w.Header().Get("Location"))
	}
}
