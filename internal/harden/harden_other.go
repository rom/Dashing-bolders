//go:build !linux

package harden

import "errors"

// Apply is a no-op outside Linux.
func Apply(o Options) (Report, error) {
	var r Report
	r.add("sandbox", false, "not supported on this OS")
	if o.Strict {
		return r, errors.New("hardening is only supported on Linux")
	}
	return r, nil
}

// ChownForUser is a no-op outside Linux.
func ChownForUser([]string, string, string) error { return nil }
