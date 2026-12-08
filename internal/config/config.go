// Package config loads the server configuration.
//
// Configuration is layered, later layers override earlier ones:
//
//  1. built-in defaults
//  2. a JSON configuration file (-config / DASHING_CONFIG)
//  3. environment variables (DASHING_<UPPER_SNAKE_NAME>)
//  4. command line flags
package config

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"reflect"
	"strconv"
	"strings"
	"time"
)

// EnvPrefix is prepended to every environment variable name.
const EnvPrefix = "DASHING_"

// Duration is a time.Duration that (un)marshals as a human string ("15s").
type Duration time.Duration

// D returns the value as a time.Duration.
func (d Duration) D() time.Duration { return time.Duration(d) }

// String implements flag.Value.
func (d *Duration) String() string { return time.Duration(*d).String() }

// Set implements flag.Value.
func (d *Duration) Set(s string) error {
	v, err := time.ParseDuration(strings.TrimSpace(s))
	if err != nil {
		return err
	}
	*d = Duration(v)
	return nil
}

// MarshalJSON implements json.Marshaler.
func (d Duration) MarshalJSON() ([]byte, error) { return json.Marshal(time.Duration(d).String()) }

// UnmarshalJSON accepts either a duration string or a number of seconds.
func (d *Duration) UnmarshalJSON(b []byte) error {
	var s string
	if err := json.Unmarshal(b, &s); err == nil {
		return d.Set(s)
	}
	var n float64
	if err := json.Unmarshal(b, &n); err != nil {
		return fmt.Errorf("duration must be a string like \"10s\" or seconds: %w", err)
	}
	*d = Duration(n * float64(time.Second))
	return nil
}

// StringList is a comma separated list usable as a flag.
type StringList []string

// String implements flag.Value.
func (l *StringList) String() string { return strings.Join(*l, ",") }

// Set implements flag.Value (replaces the list).
func (l *StringList) Set(s string) error {
	*l = nil
	for _, p := range strings.Split(s, ",") {
		if p = strings.TrimSpace(p); p != "" {
			*l = append(*l, p)
		}
	}
	return nil
}

// Config holds every tunable of the server. The `flag` tag gives the
// command-line name, `help` the description. Env names are derived from the
// flag name: "tls-cert" -> DASHING_TLS_CERT.
type Config struct {
	// Network
	Listen       string `json:"listen" flag:"listen" help:"IP address / host to listen on (empty = all interfaces)"`
	Port         int    `json:"port" flag:"port" help:"TCP port for the game (HTTP, or HTTPS when a certificate is configured)"`
	RedirectPort int    `json:"redirect_port" flag:"redirect-port" help:"if >0 and TLS is enabled, plain HTTP port that redirects to HTTPS and serves ACME challenges"`
	PublicURL    string `json:"public_url" flag:"public-url" help:"external base URL (used for redirects), e.g. https://game.example.com"`

	// TLS
	TLSCert       string `json:"tls_cert" flag:"tls-cert" help:"PEM certificate (chain) file; enables HTTPS"`
	TLSKey        string `json:"tls_key" flag:"tls-key" help:"PEM private key file"`
	TLSMinVersion string `json:"tls_min_version" flag:"tls-min-version" help:"minimum TLS version: 1.2 or 1.3"`
	HSTS          bool   `json:"hsts" flag:"hsts" help:"send Strict-Transport-Security when serving TLS"`
	ACMEWebroot   string `json:"acme_webroot" flag:"acme-webroot" help:"directory served at /.well-known/acme-challenge/ (certbot --webroot)"`

	// Storage / content
	DataDir   string `json:"data_dir" flag:"data-dir" help:"writable directory for the high-score database"`
	LevelsDir string `json:"levels_dir" flag:"levels-dir" help:"optional directory of *.lvl files that replace the built-in levels"`
	StaticDir string `json:"static_dir" flag:"static-dir" help:"serve the web client from this directory instead of the embedded copy (development)"`

	// Game / high scores
	Title             string `json:"title" flag:"title" help:"game title shown in the browser"`
	DefaultDifficulty string `json:"default_difficulty" flag:"default-difficulty" help:"preselected difficulty: super-easy, easy, normal, hard, super-hard, insane"`
	TopN              int    `json:"top_n" flag:"top-n" help:"number of entries kept per high-score table"`
	MaxNameLen        int    `json:"max_name_len" flag:"max-name-len" help:"maximum length of a player name"`
	AllowSubmit       bool   `json:"allow_submit" flag:"allow-submit" help:"accept new high-score submissions"`
	MaxScore          int64  `json:"max_score" flag:"max-score" help:"reject submissions above this score (cheat guard)"`
	SessionSecret     string `json:"session_secret" flag:"session-secret" help:"HMAC secret for game-session tokens (random per start if empty)"`

	// HTTP behaviour
	ReadTimeout    Duration   `json:"read_timeout" flag:"read-timeout" help:"HTTP read timeout"`
	WriteTimeout   Duration   `json:"write_timeout" flag:"write-timeout" help:"HTTP write timeout"`
	IdleTimeout    Duration   `json:"idle_timeout" flag:"idle-timeout" help:"HTTP keep-alive idle timeout"`
	MaxHeaderBytes int        `json:"max_header_bytes" flag:"max-header-bytes" help:"maximum size of request headers"`
	RateLimit      float64    `json:"rate_limit" flag:"rate-limit" help:"API requests per second allowed per client IP"`
	RateBurst      int        `json:"rate_burst" flag:"rate-burst" help:"API burst size per client IP"`
	TrustedProxies StringList `json:"trusted_proxies" flag:"trusted-proxies" help:"comma separated CIDRs whose X-Forwarded-For header is trusted"`

	// Logging
	LogLevel  string `json:"log_level" flag:"log-level" help:"debug, info, warn or error"`
	LogFormat string `json:"log_format" flag:"log-format" help:"text or json"`
	AccessLog bool   `json:"access_log" flag:"access-log" help:"log every HTTP request"`

	// Hardening (Linux)
	Harden        bool   `json:"harden" flag:"harden" help:"master switch for all in-process sandboxing below"`
	NoNewPrivs    bool   `json:"no_new_privs" flag:"no-new-privs" help:"set PR_SET_NO_NEW_PRIVS"`
	DropCaps      bool   `json:"drop_caps" flag:"drop-caps" help:"drop all Linux capabilities after binding sockets"`
	Landlock      bool   `json:"landlock" flag:"landlock" help:"restrict filesystem and network access with Landlock (best effort)"`
	Seccomp       bool   `json:"seccomp" flag:"seccomp" help:"install a seccomp-bpf filter denying dangerous system calls"`
	User          string `json:"user" flag:"user" help:"when started as root: user to switch to after binding"`
	Group         string `json:"group" flag:"group" help:"when started as root: group to switch to after binding"`
	StrictSandbox bool   `json:"strict_sandbox" flag:"strict-sandbox" help:"refuse to start if a requested sandbox feature is unavailable"`
}

// Default returns the built-in defaults.
func Default() Config {
	return Config{
		Listen:            "",
		Port:              8080,
		TLSMinVersion:     "1.2",
		HSTS:              true,
		DataDir:           "./data",
		Title:             "Dashing Boulders",
		DefaultDifficulty: "normal",
		TopN:              10,
		MaxNameLen:        16,
		AllowSubmit:       true,
		MaxScore:          50_000_000,
		ReadTimeout:       Duration(10 * time.Second),
		WriteTimeout:      Duration(20 * time.Second),
		IdleTimeout:       Duration(90 * time.Second),
		MaxHeaderBytes:    16 << 10,
		RateLimit:         5,
		RateBurst:         30,
		LogLevel:          "info",
		LogFormat:         "text",
		Harden:            true,
		NoNewPrivs:        true,
		DropCaps:          true,
		Landlock:          true,
		Seccomp:           true,
	}
}

// Difficulties lists the valid difficulty identifiers, easiest first.
var Difficulties = []string{"super-easy", "easy", "normal", "hard", "super-hard", "insane"}

// ValidDifficulty reports whether d is a known difficulty.
func ValidDifficulty(d string) bool {
	for _, x := range Difficulties {
		if x == d {
			return true
		}
	}
	return false
}

// Meta carries information produced while loading (not configuration).
type Meta struct {
	ConfigFile  string
	PrintConfig bool
	CheckOnly   bool
	Version     bool
}

// Load builds the configuration from defaults, file, environment and args
// (args excludes the program name).
func Load(args []string, getenv func(string) string, stderr io.Writer) (Config, Meta, error) {
	cfg := Default()
	var meta Meta

	// Pass 1: locate the config file without failing on other flags.
	meta.ConfigFile = getenv(EnvPrefix + "CONFIG")
	for i := 0; i < len(args); i++ {
		a := args[i]
		if a == "--" {
			break
		}
		name := strings.TrimLeft(a, "-")
		if !strings.HasPrefix(a, "-") {
			continue
		}
		if name == "config" && i+1 < len(args) {
			meta.ConfigFile = args[i+1]
			i++
		} else if strings.HasPrefix(name, "config=") {
			meta.ConfigFile = strings.TrimPrefix(name, "config=")
		}
	}
	if meta.ConfigFile != "" {
		if err := cfg.loadFile(meta.ConfigFile); err != nil {
			return cfg, meta, err
		}
	}
	if err := cfg.applyEnv(getenv); err != nil {
		return cfg, meta, err
	}

	fs := flag.NewFlagSet("dashing-boulders", flag.ContinueOnError)
	fs.SetOutput(stderr)
	var cfgFile string
	fs.StringVar(&cfgFile, "config", meta.ConfigFile, "path to a JSON configuration file (env "+EnvPrefix+"CONFIG)")
	fs.BoolVar(&meta.PrintConfig, "print-config", false, "print the effective configuration as JSON and exit")
	fs.BoolVar(&meta.CheckOnly, "check", false, "validate configuration and levels, then exit")
	fs.BoolVar(&meta.Version, "version", false, "print version and exit")
	cfg.bindFlags(fs)
	fs.Usage = func() {
		fmt.Fprintf(stderr, "Usage: dashing-boulders [flags]\n\n"+
			"Every flag can also be set in the JSON config file (snake_case key)\n"+
			"or via environment variable %s<NAME> (e.g. %sPORT=8443).\n"+
			"Precedence: flags > environment > config file > defaults.\n\nFlags:\n", EnvPrefix, EnvPrefix)
		fs.PrintDefaults()
	}
	if err := fs.Parse(args); err != nil {
		return cfg, meta, err
	}
	if fs.NArg() > 0 {
		return cfg, meta, fmt.Errorf("unexpected argument %q", fs.Arg(0))
	}
	return cfg, meta, cfg.Validate()
}

func (c *Config) loadFile(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return fmt.Errorf("config file: %w", err)
	}
	defer f.Close()
	dec := json.NewDecoder(io.LimitReader(f, 1<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(c); err != nil {
		return fmt.Errorf("config file %s: %w", path, err)
	}
	return nil
}

// fields iterates over all tagged config fields.
func (c *Config) fields(fn func(name, help string, v reflect.Value)) {
	rv := reflect.ValueOf(c).Elem()
	rt := rv.Type()
	for i := 0; i < rt.NumField(); i++ {
		f := rt.Field(i)
		name := f.Tag.Get("flag")
		if name == "" {
			continue
		}
		fn(name, f.Tag.Get("help"), rv.Field(i))
	}
}

// EnvName converts a flag name to its environment variable name.
func EnvName(flagName string) string {
	return EnvPrefix + strings.ToUpper(strings.ReplaceAll(flagName, "-", "_"))
}

func (c *Config) applyEnv(getenv func(string) string) error {
	var firstErr error
	c.fields(func(name, _ string, v reflect.Value) {
		s := getenv(EnvName(name))
		if s == "" || firstErr != nil {
			return
		}
		if err := setValue(v, s); err != nil {
			firstErr = fmt.Errorf("environment %s: %w", EnvName(name), err)
		}
	})
	return firstErr
}

func setValue(v reflect.Value, s string) error {
	if fv, ok := v.Addr().Interface().(flag.Value); ok {
		return fv.Set(s)
	}
	switch v.Kind() {
	case reflect.String:
		v.SetString(s)
	case reflect.Bool:
		b, err := strconv.ParseBool(s)
		if err != nil {
			return err
		}
		v.SetBool(b)
	case reflect.Int, reflect.Int64:
		n, err := strconv.ParseInt(s, 10, 64)
		if err != nil {
			return err
		}
		v.SetInt(n)
	case reflect.Float64:
		n, err := strconv.ParseFloat(s, 64)
		if err != nil {
			return err
		}
		v.SetFloat(n)
	default:
		return fmt.Errorf("unsupported kind %s", v.Kind())
	}
	return nil
}

func (c *Config) bindFlags(fs *flag.FlagSet) {
	c.fields(func(name, help string, v reflect.Value) {
		help = fmt.Sprintf("%s (env %s)", help, EnvName(name))
		switch p := v.Addr().Interface().(type) {
		case flag.Value:
			fs.Var(p, name, help)
		case *string:
			fs.StringVar(p, name, *p, help)
		case *bool:
			fs.BoolVar(p, name, *p, help)
		case *int:
			fs.IntVar(p, name, *p, help)
		case *int64:
			fs.Int64Var(p, name, *p, help)
		case *float64:
			fs.Float64Var(p, name, *p, help)
		default:
			panic("config: unsupported field type for " + name)
		}
	})
}

// TLSEnabled reports whether HTTPS should be served.
func (c *Config) TLSEnabled() bool { return c.TLSCert != "" || c.TLSKey != "" }

// Validate checks the configuration for consistency.
func (c *Config) Validate() error {
	var errs []error
	validPort := func(name string, p int, allowZero bool) {
		if (p == 0 && !allowZero) || p < 0 || p > 65535 {
			errs = append(errs, fmt.Errorf("%s %d out of range", name, p))
		}
	}
	validPort("port", c.Port, false)
	validPort("redirect_port", c.RedirectPort, true)
	if c.RedirectPort != 0 && c.RedirectPort == c.Port {
		errs = append(errs, errors.New("redirect_port must differ from port"))
	}
	if (c.TLSCert == "") != (c.TLSKey == "") {
		errs = append(errs, errors.New("tls_cert and tls_key must be given together"))
	}
	if c.RedirectPort != 0 && !c.TLSEnabled() {
		errs = append(errs, errors.New("redirect_port requires TLS"))
	}
	if c.TLSMinVersion != "1.2" && c.TLSMinVersion != "1.3" {
		errs = append(errs, fmt.Errorf("tls_min_version must be 1.2 or 1.3, got %q", c.TLSMinVersion))
	}
	if c.DataDir == "" {
		errs = append(errs, errors.New("data_dir must not be empty"))
	}
	if !ValidDifficulty(c.DefaultDifficulty) {
		errs = append(errs, fmt.Errorf("default_difficulty %q unknown (valid: %s)", c.DefaultDifficulty, strings.Join(Difficulties, ", ")))
	}
	if c.TopN < 1 || c.TopN > 1000 {
		errs = append(errs, fmt.Errorf("top_n %d out of range 1..1000", c.TopN))
	}
	if c.MaxNameLen < 1 || c.MaxNameLen > 64 {
		errs = append(errs, fmt.Errorf("max_name_len %d out of range 1..64", c.MaxNameLen))
	}
	if c.MaxScore < 1 {
		errs = append(errs, errors.New("max_score must be positive"))
	}
	if c.RateLimit <= 0 || c.RateBurst < 1 {
		errs = append(errs, errors.New("rate_limit must be > 0 and rate_burst >= 1"))
	}
	if c.ReadTimeout <= 0 || c.WriteTimeout <= 0 || c.IdleTimeout <= 0 {
		errs = append(errs, errors.New("timeouts must be positive"))
	}
	if c.MaxHeaderBytes < 1024 {
		errs = append(errs, errors.New("max_header_bytes must be >= 1024"))
	}
	switch c.LogLevel {
	case "debug", "info", "warn", "error":
	default:
		errs = append(errs, fmt.Errorf("log_level %q unknown", c.LogLevel))
	}
	if c.LogFormat != "text" && c.LogFormat != "json" {
		errs = append(errs, fmt.Errorf("log_format %q unknown", c.LogFormat))
	}
	for _, p := range c.TrustedProxies {
		if _, _, err := net.ParseCIDR(p); err != nil {
			if net.ParseIP(p) == nil {
				errs = append(errs, fmt.Errorf("trusted_proxies: %q is not an IP or CIDR", p))
			}
		}
	}
	if (c.User == "") != (c.Group == "") && c.User == "" {
		errs = append(errs, errors.New("group given without user"))
	}
	return errors.Join(errs...)
}

// Addr returns the main listen address.
func (c *Config) Addr() string { return net.JoinHostPort(c.Listen, strconv.Itoa(c.Port)) }

// RedirectAddr returns the HTTP redirect listen address.
func (c *Config) RedirectAddr() string {
	return net.JoinHostPort(c.Listen, strconv.Itoa(c.RedirectPort))
}
