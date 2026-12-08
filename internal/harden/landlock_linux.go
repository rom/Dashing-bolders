//go:build linux

package harden

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"syscall"
	"unsafe"

	"golang.org/x/sys/unix"
)

// Landlock access rights (see include/uapi/linux/landlock.h).
const (
	llExecute    = 1 << 0
	llWriteFile  = 1 << 1
	llReadFile   = 1 << 2
	llReadDir    = 1 << 3
	llRemoveDir  = 1 << 4
	llRemoveFile = 1 << 5
	llMakeChar   = 1 << 6
	llMakeDir    = 1 << 7
	llMakeReg    = 1 << 8
	llMakeSock   = 1 << 9
	llMakeFifo   = 1 << 10
	llMakeBlock  = 1 << 11
	llMakeSym    = 1 << 12
	llRefer      = 1 << 13 // ABI 2
	llTruncate   = 1 << 14 // ABI 3
	llIoctlDev   = 1 << 15 // ABI 5

	llNetBindTCP    = 1 << 0 // ABI 4
	llNetConnectTCP = 1 << 1 // ABI 4

	llScopeAbstractUnix = 1 << 0 // ABI 6
	llScopeSignal       = 1 << 1 // ABI 6

	llCreateRulesetVersion = 1 << 0
	llRulePathBeneath      = 1
	llRuleNetPort          = 2
)

type rulesetAttr struct {
	handledFS  uint64
	handledNet uint64
	scoped     uint64
}

type pathBeneathAttr struct { // packed in the kernel: 12 bytes used
	allowed  uint64
	parentFD int32
	_        int32
}

type netPortAttr struct {
	allowed uint64
	port    uint64
}

func landlockABI() int {
	v, _, e := syscall.Syscall(unix.SYS_LANDLOCK_CREATE_RULESET, 0, 0, llCreateRulesetVersion)
	if e != 0 {
		return 0
	}
	return int(v)
}

// landlockPrep is a fully populated ruleset that is not enforced yet.
type landlockPrep struct {
	fd     int
	detail string
}

func (l *landlockPrep) restrict() error {
	defer unix.Close(l.fd)
	// Landlock domains are per thread; apply to every OS thread of the
	// process (requires CGO_ENABLED=0).
	if _, _, e := syscall.AllThreadsSyscall(unix.SYS_LANDLOCK_RESTRICT_SELF, uintptr(l.fd), 0, 0); e != 0 {
		return fmt.Errorf("restrict self: %w", e)
	}
	return nil
}

func prepareLandlock(o Options) (prep *landlockPrep, err error) {
	abi := landlockABI()
	if abi < 1 {
		return nil, errors.New("landlock not supported by this kernel (or disabled)")
	}
	fsAll := uint64(llExecute | llWriteFile | llReadFile | llReadDir | llRemoveDir | llRemoveFile |
		llMakeChar | llMakeDir | llMakeReg | llMakeSock | llMakeFifo | llMakeBlock | llMakeSym)
	fileRights := uint64(llExecute | llWriteFile | llReadFile)
	if abi >= 2 {
		fsAll |= llRefer
	}
	if abi >= 3 {
		fsAll |= llTruncate
		fileRights |= llTruncate
	}
	if abi >= 5 {
		fsAll |= llIoctlDev
		fileRights |= llIoctlDev
	}
	attr := rulesetAttr{handledFS: fsAll}
	size := unsafe.Sizeof(attr.handledFS)
	if abi >= 4 {
		attr.handledNet = llNetBindTCP | llNetConnectTCP
		size = unsafe.Offsetof(attr.scoped)
	}
	if abi >= 6 {
		attr.scoped = llScopeAbstractUnix | llScopeSignal
		size = unsafe.Sizeof(attr)
	}
	fd, _, e := syscall.Syscall(unix.SYS_LANDLOCK_CREATE_RULESET, uintptr(unsafe.Pointer(&attr)), size, 0)
	if e != 0 {
		return nil, fmt.Errorf("create ruleset: %w", e)
	}
	defer func() {
		if err != nil {
			unix.Close(int(fd))
		}
	}()

	ro := uint64(llReadFile | llReadDir)
	rw := ro | llWriteFile | llRemoveFile | llMakeReg
	if abi >= 2 {
		rw |= llRefer
	}
	if abi >= 3 {
		rw |= llTruncate
	}

	addPath := func(p string, access uint64) error {
		f, err := os.OpenFile(p, unix.O_PATH|unix.O_CLOEXEC, 0)
		if err != nil {
			return err
		}
		defer f.Close()
		st, err := f.Stat()
		if err != nil {
			return err
		}
		if !st.IsDir() {
			access &= fileRights
		}
		pb := pathBeneathAttr{allowed: access, parentFD: int32(f.Fd())}
		if _, _, e := syscall.Syscall6(unix.SYS_LANDLOCK_ADD_RULE, fd, llRulePathBeneath,
			uintptr(unsafe.Pointer(&pb)), 0, 0, 0); e != 0 {
			return fmt.Errorf("add rule %s: %w", p, e)
		}
		return nil
	}
	seen := map[string]bool{}
	var paths []string
	for _, p := range o.ReadWrite {
		if p == "" || seen[p] {
			continue
		}
		seen[p] = true
		if err := addPath(p, rw); err != nil {
			return nil, err
		}
		paths = append(paths, p+"(rw)")
	}
	for _, p := range o.ReadOnly {
		// Also allow the symlink target's directory (e.g. Let's Encrypt
		// live/ -> archive/) so renewed certificates stay readable.
		cands := []string{p}
		if real, err := filepath.EvalSymlinks(p); err == nil && real != p {
			cands = append(cands, real)
		}
		for _, c := range cands {
			if c == "" || seen[c] {
				continue
			}
			seen[c] = true
			if err := addPath(c, ro); err != nil {
				return nil, err
			}
			paths = append(paths, c+"(ro)")
		}
	}

	netDetail := "network rules unsupported (ABI<4)"
	if abi >= 4 {
		for _, port := range o.BindPorts {
			np := netPortAttr{allowed: llNetBindTCP, port: uint64(port)}
			if _, _, e := syscall.Syscall6(unix.SYS_LANDLOCK_ADD_RULE, fd, llRuleNetPort,
				uintptr(unsafe.Pointer(&np)), 0, 0, 0); e != 0 {
				return nil, fmt.Errorf("add net rule %d: %w", port, e)
			}
		}
		netDetail = fmt.Sprintf("tcp bind only %v, no outbound tcp connect", o.BindPorts)
	}

	return &landlockPrep{fd: int(fd), detail: fmt.Sprintf("ABI v%d; fs: %v; %s", abi, paths, netDetail)}, nil
}
