// Package server implements the HTTP(S) front end: static web client,
// JSON API for levels and high scores, security headers and rate limiting.
package server

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"os"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/rom/dashing-bolders/internal/config"
	"github.com/rom/dashing-bolders/internal/levels"
	"github.com/rom/dashing-bolders/internal/scores"
)

// Server is the game HTTP server.
type Server struct {
	cfg     config.Config
	log     *slog.Logger
	store   *scores.Store
	levels  []*levels.Level
	static  fs.FS
	tokens  *sessionTokens
	limiter *rateLimiter
	ips     *ipResolver
	certs   *certReloader
	version string

	levelsJSON []byte
	levelsETag string
	etags      sync.Map // path -> etag for static files
}

// New creates a server. static is the file system holding the web client.
func New(cfg config.Config, log *slog.Logger, store *scores.Store, lv []*levels.Level, static fs.FS, version string) (*Server, error) {
	tok, err := newSessionTokens(cfg.SessionSecret)
	if err != nil {
		return nil, err
	}
	s := &Server{
		cfg: cfg, log: log, store: store, levels: lv, static: static,
		tokens:  tok,
		limiter: newRateLimiter(cfg.RateLimit, cfg.RateBurst),
		ips:     newIPResolver(cfg.TrustedProxies),
		version: version,
	}
	s.levelsJSON, err = json.Marshal(map[string]any{"levels": lv})
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256(s.levelsJSON)
	s.levelsETag = `"` + hex.EncodeToString(sum[:8]) + `"`
	if cfg.TLSEnabled() {
		s.certs, err = newCertReloader(cfg.TLSCert, cfg.TLSKey, log)
		if err != nil {
			return nil, err
		}
	}
	return s, nil
}

// ReloadCertificates re-reads TLS files (SIGHUP).
func (s *Server) ReloadCertificates() error {
	if s.certs == nil {
		return nil
	}
	return s.certs.Reload()
}

// Handler returns the main HTTP handler with all middleware applied.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	api := func(h http.HandlerFunc) http.Handler { return s.rateLimited(h) }
	mux.Handle("GET /api/info", api(s.handleInfo))
	mux.Handle("GET /api/levels", api(s.handleLevels))
	mux.Handle("GET /api/scores", api(s.handleScores))
	mux.Handle("POST /api/scores", api(s.handleSubmit))
	mux.Handle("POST /api/session", api(s.handleSession))
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		io.WriteString(w, "ok\n")
	})
	if s.cfg.ACMEWebroot != "" {
		mux.Handle("GET /.well-known/acme-challenge/", s.acmeHandler())
	}
	mux.HandleFunc("GET /", s.handleStatic)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	})
	var h http.Handler = mux
	h = s.securityHeaders(h)
	if s.cfg.AccessLog {
		h = s.accessLog(h)
	}
	return s.recoverer(h)
}

// RedirectHandler sends plain HTTP clients to HTTPS (and serves ACME files).
func (s *Server) RedirectHandler() http.Handler {
	mux := http.NewServeMux()
	if s.cfg.ACMEWebroot != "" {
		mux.Handle("GET /.well-known/acme-challenge/", s.acmeHandler())
	}
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		target := s.cfg.PublicURL
		if target == "" {
			host := r.Host
			if h, _, err := net.SplitHostPort(host); err == nil {
				host = h
			}
			if host == "" || strings.ContainsAny(host, "/\\@") {
				http.Error(w, "bad host", http.StatusBadRequest)
				return
			}
			target = "https://" + net.JoinHostPort(host, strconv.Itoa(s.cfg.Port))
			if s.cfg.Port == 443 {
				target = "https://" + host
			}
		}
		target = strings.TrimRight(target, "/") + r.URL.EscapedPath()
		if r.URL.RawQuery != "" {
			target += "?" + r.URL.RawQuery
		}
		http.Redirect(w, r, target, http.StatusMovedPermanently)
	})
	return s.recoverer(mux)
}

func (s *Server) acmeHandler() http.Handler {
	fsys := os.DirFS(s.cfg.ACMEWebroot)
	return http.StripPrefix("/.well-known/acme-challenge/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := r.URL.Path
		if name == "" || strings.ContainsAny(name, "/\\") || strings.HasPrefix(name, ".") {
			http.NotFound(w, r)
			return
		}
		b, err := fs.ReadFile(fsys, path.Join(".well-known/acme-challenge", name))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/plain")
		w.Write(b)
	}))
}

// ---------- middleware ----------

const csp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; " +
	"font-src 'self'; connect-src 'self'; media-src 'self' blob:; manifest-src 'self'; " +
	"base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'"

func (s *Server) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", csp)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Cross-Origin-Embedder-Policy", "require-corp")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()")
		if s.cfg.TLSEnabled() && s.cfg.HSTS {
			h.Set("Strict-Transport-Security", "max-age=63072000; includeSubDomains")
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) rateLimited(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !s.limiter.allow(s.ips.clientIP(r)) {
			w.Header().Set("Retry-After", "2")
			writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "rate limit exceeded"})
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

type statusWriter struct {
	http.ResponseWriter
	status int
	n      int64
}

func (w *statusWriter) WriteHeader(c int) { w.status = c; w.ResponseWriter.WriteHeader(c) }
func (w *statusWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = 200
	}
	n, err := w.ResponseWriter.Write(b)
	w.n += int64(n)
	return n, err
}

func (s *Server) accessLog(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w}
		next.ServeHTTP(sw, r)
		s.log.Info("http", "ip", s.ips.clientIP(r), "method", r.Method, "path", r.URL.Path,
			"status", sw.status, "bytes", sw.n, "dur", time.Since(start).Round(time.Microsecond))
	})
}

func (s *Server) recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler {
					panic(v)
				}
				s.log.Error("panic in handler", "path", r.URL.Path, "panic", fmt.Sprint(v))
				http.Error(w, "internal error", http.StatusInternalServerError)
			}
		}()
		next.ServeHTTP(w, r)
	})
}

// ---------- handlers ----------

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(true)
	enc.Encode(v)
}

func (s *Server) handleInfo(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"title":             s.cfg.Title,
		"version":           s.version,
		"difficulties":      config.Difficulties,
		"defaultDifficulty": s.cfg.DefaultDifficulty,
		"topN":              s.cfg.TopN,
		"maxNameLen":        s.cfg.MaxNameLen,
		"allowSubmit":       s.cfg.AllowSubmit,
		"levelCount":        len(s.levels),
	})
}

func (s *Server) handleLevels(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("ETag", s.levelsETag)
	if r.Header.Get("If-None-Match") == s.levelsETag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Write(s.levelsJSON)
}

func (s *Server) handleScores(w http.ResponseWriter, r *http.Request) {
	d := r.URL.Query().Get("difficulty")
	if d == "" {
		all := s.store.All()
		for _, k := range config.Difficulties {
			if all[k] == nil {
				all[k] = []scores.Entry{}
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{"tables": all})
		return
	}
	if !config.ValidDifficulty(d) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "unknown difficulty"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"difficulty": d, "entries": s.store.Top(d)})
}

func (s *Server) handleSession(w http.ResponseWriter, _ *http.Request) {
	tok, err := s.tokens.issue()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "token"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"token": tok})
}

type submitRequest struct {
	Token      string `json:"token"`
	Name       string `json:"name"`
	Score      int64  `json:"score"`
	Level      int    `json:"level"`
	Gems       int    `json:"gems"`
	Difficulty string `json:"difficulty"`
}

func (s *Server) handleSubmit(w http.ResponseWriter, r *http.Request) {
	if !s.cfg.AllowSubmit {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "submissions disabled"})
		return
	}
	if ct, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); ct != "application/json" {
		writeJSON(w, http.StatusUnsupportedMediaType, map[string]string{"error": "expected application/json"})
		return
	}
	// Same-origin check (defence in depth against CSRF from other sites).
	if o := r.Header.Get("Origin"); o != "" && !s.sameOrigin(o, r) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "cross-origin request refused"})
		return
	}
	var req submitRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "malformed request"})
		return
	}
	name := scores.CleanName(req.Name, s.cfg.MaxNameLen)
	switch {
	case name == "":
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name required"})
		return
	case !config.ValidDifficulty(req.Difficulty):
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "unknown difficulty"})
		return
	case req.Score <= 0 || req.Score > s.cfg.MaxScore:
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "score out of range"})
		return
	case req.Level < 1 || req.Level > len(s.levels)+1 || req.Gems < 0 || req.Gems > 100000:
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "implausible game data"})
		return
	}
	if err := s.tokens.redeem(req.Token); err != nil {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
		return
	}
	rank, err := s.store.Add(scores.Entry{
		Name: name, Score: req.Score, Level: req.Level, Gems: req.Gems,
		Difficulty: req.Difficulty, Date: time.Now().UTC().Truncate(time.Second),
	})
	if err != nil {
		s.log.Error("saving score failed", "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not save score"})
		return
	}
	s.log.Info("score submitted", "name", name, "score", req.Score, "difficulty", req.Difficulty, "rank", rank)
	writeJSON(w, http.StatusOK, map[string]any{"rank": rank, "entries": s.store.Top(req.Difficulty)})
}

func (s *Server) sameOrigin(origin string, r *http.Request) bool {
	if s.cfg.PublicURL != "" && strings.EqualFold(strings.TrimRight(s.cfg.PublicURL, "/"), origin) {
		return true
	}
	o := strings.TrimPrefix(strings.TrimPrefix(origin, "https://"), "http://")
	return strings.EqualFold(o, r.Host)
}

var cacheable = map[string]bool{".js": true, ".css": true, ".png": true, ".svg": true, ".woff2": true, ".ico": true, ".webmanifest": true}

func (s *Server) handleStatic(w http.ResponseWriter, r *http.Request) {
	p := path.Clean("/" + r.URL.Path)
	if p == "/" {
		p = "/index.html"
	}
	name := strings.TrimPrefix(p, "/")
	if !fs.ValidPath(name) || strings.Contains(name, "/.") || strings.HasPrefix(name, ".") || strings.HasSuffix(name, ".go") {
		http.NotFound(w, r)
		return
	}
	f, err := s.static.Open(name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.IsDir() {
		http.NotFound(w, r)
		return
	}
	rs, ok := f.(io.ReadSeeker)
	if !ok {
		b, err := io.ReadAll(f)
		if err != nil {
			http.Error(w, "read error", http.StatusInternalServerError)
			return
		}
		rs = strings.NewReader(string(b))
	}
	if et, ok := s.etags.Load(name); ok && s.cfg.StaticDir == "" {
		w.Header().Set("ETag", et.(string))
	} else if s.cfg.StaticDir == "" {
		h := sha256.New()
		if _, err := io.Copy(h, rs); err == nil {
			et := `"` + hex.EncodeToString(h.Sum(nil)[:8]) + `"`
			s.etags.Store(name, et)
			w.Header().Set("ETag", et)
		}
		rs.Seek(0, io.SeekStart)
	}
	if cacheable[path.Ext(name)] {
		w.Header().Set("Cache-Control", "public, max-age=300, must-revalidate")
	} else {
		w.Header().Set("Cache-Control", "no-cache")
	}
	http.ServeContent(w, r, name, st.ModTime(), rs)
}

// ---------- lifecycle ----------

// Listeners holds the bound sockets (created before privileges are dropped).
type Listeners struct {
	Main     net.Listener
	Redirect net.Listener
}

// Listen binds all configured sockets.
func (s *Server) Listen() (*Listeners, error) {
	var l Listeners
	var err error
	l.Main, err = net.Listen("tcp", s.cfg.Addr())
	if err != nil {
		return nil, err
	}
	if s.cfg.TLSEnabled() && s.cfg.RedirectPort > 0 {
		l.Redirect, err = net.Listen("tcp", s.cfg.RedirectAddr())
		if err != nil {
			l.Main.Close()
			return nil, err
		}
	}
	return &l, nil
}

// Serve runs until ctx is cancelled, then shuts down gracefully.
func (s *Server) Serve(ctx context.Context, l *Listeners) error {
	errLog := slog.NewLogLogger(s.log.Handler(), slog.LevelWarn)
	newSrv := func(h http.Handler) *http.Server {
		return &http.Server{
			Handler:           h,
			ReadTimeout:       s.cfg.ReadTimeout.D(),
			ReadHeaderTimeout: 5 * time.Second,
			WriteTimeout:      s.cfg.WriteTimeout.D(),
			IdleTimeout:       s.cfg.IdleTimeout.D(),
			MaxHeaderBytes:    s.cfg.MaxHeaderBytes,
			ErrorLog:          errLog,
			BaseContext:       func(net.Listener) context.Context { return ctx },
		}
	}
	main := newSrv(s.Handler())
	servers := []*http.Server{main}
	errc := make(chan error, 2)

	if s.certs != nil {
		main.TLSConfig = tlsConfig(s.certs, s.cfg.TLSMinVersion)
		go func() { errc <- main.ServeTLS(l.Main, "", "") }()
		s.log.Info("listening (HTTPS)", "addr", l.Main.Addr().String())
	} else {
		go func() { errc <- main.Serve(l.Main) }()
		s.log.Info("listening (HTTP)", "addr", l.Main.Addr().String())
	}
	if l.Redirect != nil {
		red := newSrv(s.RedirectHandler())
		servers = append(servers, red)
		go func() { errc <- red.Serve(l.Redirect) }()
		s.log.Info("listening (HTTP redirect)", "addr", l.Redirect.Addr().String())
	}

	// housekeeping
	go func() {
		t := time.NewTicker(time.Minute)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				s.limiter.gc()
				s.tokens.gc()
			}
		}
	}()

	var err error
	select {
	case <-ctx.Done():
	case err = <-errc:
	}
	shCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	for _, srv := range servers {
		srv.Shutdown(shCtx)
	}
	if errors.Is(err, http.ErrServerClosed) {
		err = nil
	}
	return err
}
