//go:build linux && !amd64 && !arm64

package harden

var deniedArch []uintptr
