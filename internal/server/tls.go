package server

import (
	"crypto/tls"
	"fmt"
	"log/slog"
	"os"
	"sync"
	"time"
)

// certReloader serves the certificate from disk and reloads it when the
// files change (checked at most every 30s) or Reload is called (SIGHUP).
// This lets certbot / acme.sh renew certificates without a restart.
type certReloader struct {
	certFile, keyFile string
	log               *slog.Logger

	mu        sync.RWMutex
	cert      *tls.Certificate
	modCert   time.Time
	modKey    time.Time
	lastCheck time.Time
}

func newCertReloader(certFile, keyFile string, log *slog.Logger) (*certReloader, error) {
	r := &certReloader{certFile: certFile, keyFile: keyFile, log: log}
	if err := r.Reload(); err != nil {
		return nil, err
	}
	return r, nil
}

func modTime(p string) time.Time {
	if st, err := os.Stat(p); err == nil {
		return st.ModTime()
	}
	return time.Time{}
}

// Reload re-reads the key pair from disk.
func (r *certReloader) Reload() error {
	c, err := tls.LoadX509KeyPair(r.certFile, r.keyFile)
	if err != nil {
		return fmt.Errorf("load TLS key pair: %w", err)
	}
	r.mu.Lock()
	r.cert = &c
	r.modCert, r.modKey = modTime(r.certFile), modTime(r.keyFile)
	r.lastCheck = time.Now()
	r.mu.Unlock()
	if c.Leaf != nil {
		r.log.Info("TLS certificate loaded", "subject", c.Leaf.Subject.String(), "not_after", c.Leaf.NotAfter)
	}
	return nil
}

func (r *certReloader) maybeReload() {
	r.mu.RLock()
	due := time.Since(r.lastCheck) > 30*time.Second
	r.mu.RUnlock()
	if !due {
		return
	}
	r.mu.Lock()
	r.lastCheck = time.Now()
	changed := !modTime(r.certFile).Equal(r.modCert) || !modTime(r.keyFile).Equal(r.modKey)
	r.mu.Unlock()
	if changed {
		if err := r.Reload(); err != nil {
			r.log.Error("TLS reload failed, keeping old certificate", "err", err)
		}
	}
}

// GetCertificate implements tls.Config.GetCertificate.
func (r *certReloader) GetCertificate(*tls.ClientHelloInfo) (*tls.Certificate, error) {
	r.maybeReload()
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.cert, nil
}

// tlsConfig returns a modern server TLS configuration.
func tlsConfig(r *certReloader, minVersion string) *tls.Config {
	c := &tls.Config{
		GetCertificate: r.GetCertificate,
		MinVersion:     tls.VersionTLS12,
		CurvePreferences: []tls.CurveID{
			tls.X25519MLKEM768, tls.X25519, tls.CurveP256, tls.CurveP384,
		},
		CipherSuites: []uint16{ // TLS 1.2 only; 1.3 suites are not configurable
			tls.TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384,
			tls.TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384,
			tls.TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305,
			tls.TLS_ECDHE_RSA_WITH_CHACHA20_POLY1305,
			tls.TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256,
			tls.TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256,
		},
		NextProtos: []string{"h2", "http/1.1"},
	}
	if minVersion == "1.3" {
		c.MinVersion = tls.VersionTLS13
	}
	return c
}
