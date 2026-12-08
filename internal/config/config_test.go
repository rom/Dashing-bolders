package config

import (
	"io"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func env(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

func TestDefaultsValid(t *testing.T) {
	c := Default()
	if err := c.Validate(); err != nil {
		t.Fatal(err)
	}
}

func TestPrecedence(t *testing.T) {
	dir := t.TempDir()
	f := filepath.Join(dir, "c.json")
	os.WriteFile(f, []byte(`{"port": 9000, "title": "File", "read_timeout": "3s", "top_n": 5}`), 0o600)
	cfg, meta, err := Load([]string{"-config", f, "-port", "9100"},
		env(map[string]string{"DASHING_TITLE": "Env", "DASHING_PORT": "9050"}), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if meta.ConfigFile != f {
		t.Errorf("config file %q", meta.ConfigFile)
	}
	if cfg.Port != 9100 {
		t.Errorf("flag should win, port=%d", cfg.Port)
	}
	if cfg.Title != "Env" {
		t.Errorf("env should beat file, title=%q", cfg.Title)
	}
	if cfg.TopN != 5 || cfg.ReadTimeout.D() != 3*time.Second {
		t.Errorf("file values not applied: %+v", cfg)
	}
}

func TestUnknownKeyRejected(t *testing.T) {
	f := filepath.Join(t.TempDir(), "c.json")
	os.WriteFile(f, []byte(`{"prot": 1}`), 0o600)
	if _, _, err := Load([]string{"--config=" + f}, env(nil), io.Discard); err == nil {
		t.Fatal("expected error for unknown key")
	}
}

func TestValidation(t *testing.T) {
	cases := [][]string{
		{"-port", "0"},
		{"-port", "70000"},
		{"-tls-cert", "x"},
		{"-redirect-port", "80"},
		{"-default-difficulty", "medium"},
		{"-trusted-proxies", "not-an-ip"},
		{"-log-level", "loud"},
	}
	for _, a := range cases {
		if _, _, err := Load(a, env(nil), io.Discard); err == nil {
			t.Errorf("%v: expected validation error", a)
		}
	}
}

func TestEnvName(t *testing.T) {
	if got := EnvName("tls-cert"); got != "DASHING_TLS_CERT" {
		t.Fatal(got)
	}
}
