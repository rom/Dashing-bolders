//go:build linux && arm64

package harden

import "golang.org/x/sys/unix"

// deniedArch lists arm64 specific additions.
var deniedArch = []uintptr{unix.SYS_LOOKUP_DCOOKIE, unix.SYS_NFSSERVCTL}
