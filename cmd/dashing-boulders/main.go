// Command dashing-boulders serves the Dashing Boulders browser game.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"github.com/rom/dashing-bolders/internal/config"
	"github.com/rom/dashing-bolders/internal/harden"
	"github.com/rom/dashing-bolders/internal/levels"
	"github.com/rom/dashing-bolders/internal/scores"
	"github.com/rom/dashing-bolders/internal/server"
	"github.com/rom/dashing-bolders/web"
)

// version is set at build time with -ldflags "-X main.version=...".
var version = "dev"

func main() {
	os.Exit(run())
}

func run() int {
	cfg, meta, err := config.Load(os.Args[1:], os.Getenv, os.Stderr)
	if meta.Version {
		fmt.Println("dashing-boulders", version)
		return 0
	}
	if err != nil {
		if err.Error() == "flag: help requested" {
			return 0
		}
		fmt.Fprintln(os.Stderr, "configuration error:", err)
		return 2
	}
	if meta.PrintConfig {
		out := cfg
		if out.SessionSecret != "" {
			out.SessionSecret = "<redacted>"
		}
		b, _ := json.MarshalIndent(out, "", "  ")
		fmt.Println(string(b))
		return 0
	}
	log := newLogger(cfg)

	lv, err := levels.Load(cfg.LevelsDir)
	if err != nil {
		log.Error("loading levels failed", "err", err)
		return 1
	}
	if meta.CheckOnly {
		fmt.Printf("configuration OK, %d levels OK\n", len(lv))
		return 0
	}

	var static fs.FS = web.Files
	if cfg.StaticDir != "" {
		static = os.DirFS(cfg.StaticDir)
	}

	dataDir, err := filepath.Abs(cfg.DataDir)
	if err != nil {
		log.Error("data dir", "err", err)
		return 1
	}
	store, err := scores.Open(dataDir, cfg.TopN, config.ValidDifficulty)
	if err != nil {
		log.Error("opening high-score store failed", "err", err)
		return 1
	}

	if cfg.Harden {
		if err := harden.ChownForUser([]string{dataDir}, cfg.User, cfg.Group); err != nil {
			log.Error("preparing data dir for unprivileged user failed", "err", err)
			return 1
		}
	}

	srv, err := server.New(cfg, log, store, lv, static, version)
	if err != nil {
		log.Error("server init failed", "err", err)
		return 1
	}
	listeners, err := srv.Listen()
	if err != nil {
		log.Error("listen failed", "err", err)
		return 1
	}

	if cfg.Harden {
		opts := harden.Options{
			User: cfg.User, Group: cfg.Group,
			NoNewPrivs: cfg.NoNewPrivs, DropCaps: cfg.DropCaps,
			Landlock: cfg.Landlock, Seccomp: cfg.Seccomp, Strict: cfg.StrictSandbox,
			ReadWrite: []string{dataDir},
			BindPorts: []int{cfg.Port},
		}
		if cfg.RedirectPort > 0 && cfg.TLSEnabled() {
			opts.BindPorts = append(opts.BindPorts, cfg.RedirectPort)
		}
		for _, p := range []string{cfg.StaticDir, cfg.LevelsDir, cfg.ACMEWebroot} {
			if p != "" {
				if a, err := filepath.Abs(p); err == nil {
					opts.ReadOnly = append(opts.ReadOnly, a)
				}
			}
		}
		for _, p := range []string{cfg.TLSCert, cfg.TLSKey} {
			if p != "" {
				if a, err := filepath.Abs(p); err == nil {
					opts.ReadOnly = append(opts.ReadOnly, filepath.Dir(a))
				}
			}
		}
		report, err := harden.Apply(opts)
		for _, st := range report {
			if st.Applied {
				log.Info("hardening", "step", st.Name, "detail", st.Detail)
			} else {
				log.Warn("hardening step not applied", "step", st.Name, "reason", st.Detail)
			}
		}
		if err != nil {
			log.Error("hardening failed", "err", err)
			return 1
		}
	} else {
		log.Warn("in-process hardening disabled (-harden=false)")
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	hup := make(chan os.Signal, 1)
	signal.Notify(hup, syscall.SIGHUP)
	go func() {
		for range hup {
			if err := srv.ReloadCertificates(); err != nil {
				log.Error("certificate reload failed", "err", err)
			} else {
				log.Info("certificates reloaded")
			}
		}
	}()

	log.Info("Dashing Boulders started", "version", version, "levels", len(lv),
		"scores", store.Path(), "tls", cfg.TLSEnabled())
	if err := srv.Serve(ctx, listeners); err != nil {
		log.Error("server error", "err", err)
		return 1
	}
	log.Info("shut down cleanly")
	return 0
}

func newLogger(cfg config.Config) *slog.Logger {
	var lvl slog.Level
	_ = lvl.UnmarshalText([]byte(cfg.LogLevel))
	opts := &slog.HandlerOptions{Level: lvl}
	if cfg.LogFormat == "json" {
		return slog.New(slog.NewJSONHandler(os.Stderr, opts))
	}
	return slog.New(slog.NewTextHandler(os.Stderr, opts))
}
