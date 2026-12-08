package server

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"sync"
	"time"
)

// sessionTokens issues single-use, HMAC signed game-session tokens. A client
// requests a token when a game starts and must present it when submitting a
// score. This does not make cheating impossible (the game runs in the
// browser) but it prevents trivial scripted spam and replay of submissions.
type sessionTokens struct {
	key    []byte
	minAge time.Duration
	maxAge time.Duration
	now    func() time.Time

	mu   sync.Mutex
	used map[[16]byte]time.Time
}

func newSessionTokens(secret string) (*sessionTokens, error) {
	key := []byte(secret)
	if len(key) == 0 {
		key = make([]byte, 32)
		if _, err := rand.Read(key); err != nil {
			return nil, err
		}
	}
	return &sessionTokens{
		key:    key,
		minAge: 5 * time.Second,
		maxAge: 24 * time.Hour,
		now:    time.Now,
		used:   map[[16]byte]time.Time{},
	}, nil
}

const tokenLen = 8 + 16 + 32

func (s *sessionTokens) issue() (string, error) {
	var b [tokenLen]byte
	binary.BigEndian.PutUint64(b[:8], uint64(s.now().Unix()))
	if _, err := rand.Read(b[8:24]); err != nil {
		return "", err
	}
	m := hmac.New(sha256.New, s.key)
	m.Write(b[:24])
	copy(b[24:], m.Sum(nil))
	return base64.RawURLEncoding.EncodeToString(b[:]), nil
}

var (
	errTokenInvalid = errors.New("invalid session token")
	errTokenAge     = errors.New("session token expired or too fresh")
	errTokenUsed    = errors.New("session token already used")
)

// redeem validates the token and marks it used.
func (s *sessionTokens) redeem(tok string) error {
	b, err := base64.RawURLEncoding.DecodeString(tok)
	if err != nil || len(b) != tokenLen {
		return errTokenInvalid
	}
	m := hmac.New(sha256.New, s.key)
	m.Write(b[:24])
	if !hmac.Equal(m.Sum(nil), b[24:]) {
		return errTokenInvalid
	}
	issued := time.Unix(int64(binary.BigEndian.Uint64(b[:8])), 0)
	age := s.now().Sub(issued)
	if age < s.minAge || age > s.maxAge {
		return errTokenAge
	}
	var nonce [16]byte
	copy(nonce[:], b[8:24])
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.used[nonce]; ok {
		return errTokenUsed
	}
	s.used[nonce] = issued
	return nil
}

// gc forgets nonces of tokens that are past maxAge anyway.
func (s *sessionTokens) gc() {
	s.mu.Lock()
	defer s.mu.Unlock()
	cut := s.now().Add(-s.maxAge - time.Minute)
	for k, t := range s.used {
		if t.Before(cut) {
			delete(s.used, k)
		}
	}
}
