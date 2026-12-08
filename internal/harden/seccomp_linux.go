//go:build linux

package harden

import (
	"errors"
	"fmt"
	"runtime"
	"syscall"
	"unsafe"

	"golang.org/x/sys/unix"
)

const (
	seccompSetModeFilter = 1
	seccompFlagTSYNC     = 1
	retKillProcess       = 0x80000000
	retErrno             = 0x00050000
	retAllow             = 0x7fff0000

	offNr   = 0
	offArch = 4
	offArg0 = 16 // low 32 bits on little endian

	bpfLD   = 0x00
	bpfW    = 0x00
	bpfABS  = 0x20
	bpfJMP  = 0x05
	bpfJEQ  = 0x10
	bpfJGE  = 0x30
	bpfJSET = 0x40
	bpfK    = 0x00
	bpfRET  = 0x06

	auditArchX8664   = 0xc000003e
	auditArchAArch64 = 0xc00000b7

	// namespace related clone flags that a web server never needs
	cloneNSFlags = unix.CLONE_NEWNS | unix.CLONE_NEWUTS | unix.CLONE_NEWIPC | unix.CLONE_NEWUSER |
		unix.CLONE_NEWPID | unix.CLONE_NEWNET | unix.CLONE_NEWCGROUP
)

// deniedCommon are system calls a game server never legitimately needs.
// They fail with EPERM instead of killing the process so that a bug shows
// up as an error in the logs rather than a crash loop.
var deniedCommon = []uintptr{
	unix.SYS_EXECVE, unix.SYS_EXECVEAT,
	unix.SYS_PTRACE, unix.SYS_PROCESS_VM_READV, unix.SYS_PROCESS_VM_WRITEV,
	unix.SYS_MOUNT, unix.SYS_UMOUNT2, unix.SYS_PIVOT_ROOT, unix.SYS_CHROOT,
	unix.SYS_FSOPEN, unix.SYS_FSMOUNT, unix.SYS_FSCONFIG, unix.SYS_FSPICK,
	unix.SYS_MOVE_MOUNT, unix.SYS_OPEN_TREE, unix.SYS_MOUNT_SETATTR,
	unix.SYS_SWAPON, unix.SYS_SWAPOFF, unix.SYS_REBOOT,
	unix.SYS_KEXEC_LOAD, unix.SYS_KEXEC_FILE_LOAD,
	unix.SYS_INIT_MODULE, unix.SYS_FINIT_MODULE, unix.SYS_DELETE_MODULE,
	unix.SYS_BPF, unix.SYS_PERF_EVENT_OPEN, unix.SYS_USERFAULTFD,
	unix.SYS_KEYCTL, unix.SYS_ADD_KEY, unix.SYS_REQUEST_KEY,
	unix.SYS_UNSHARE, unix.SYS_SETNS, unix.SYS_CLONE3,
	unix.SYS_PERSONALITY, unix.SYS_ACCT, unix.SYS_QUOTACTL,
	unix.SYS_OPEN_BY_HANDLE_AT, unix.SYS_NAME_TO_HANDLE_AT,
	unix.SYS_SETTIMEOFDAY, unix.SYS_CLOCK_SETTIME, unix.SYS_CLOCK_ADJTIME, unix.SYS_ADJTIMEX,
	unix.SYS_SETHOSTNAME, unix.SYS_SETDOMAINNAME, unix.SYS_VHANGUP,
	unix.SYS_FANOTIFY_INIT, unix.SYS_MOVE_PAGES, unix.SYS_MIGRATE_PAGES,
	unix.SYS_IO_URING_SETUP, unix.SYS_IO_URING_ENTER, unix.SYS_IO_URING_REGISTER,
	unix.SYS_SETUID, unix.SYS_SETGID, unix.SYS_SETREUID, unix.SYS_SETREGID,
	unix.SYS_SETRESUID, unix.SYS_SETRESGID, unix.SYS_SETGROUPS,
	unix.SYS_SETFSUID, unix.SYS_SETFSGID, unix.SYS_CAPSET,
	unix.SYS_LANDLOCK_CREATE_RULESET, unix.SYS_LANDLOCK_ADD_RULE,
}

func sockFilter(code uint16, jt, jf uint8, k uint32) unix.SockFilter {
	return unix.SockFilter{Code: code, Jt: jt, Jf: jf, K: k}
}

// buildFilter assembles the classic BPF program.
func buildFilter(arch uint32, denied []uintptr, x32 bool) []unix.SockFilter {
	p := []unix.SockFilter{
		// Wrong architecture (e.g. 32-bit compat entry): kill.
		sockFilter(bpfLD|bpfW|bpfABS, 0, 0, offArch),
		sockFilter(bpfJMP|bpfJEQ|bpfK, 1, 0, arch),
		sockFilter(bpfRET|bpfK, 0, 0, retKillProcess),
		sockFilter(bpfLD|bpfW|bpfABS, 0, 0, offNr),
	}
	if x32 { // x32 ABI syscalls have bit 30 set
		p = append(p,
			sockFilter(bpfJMP|bpfJGE|bpfK, 0, 1, 0x40000000),
			sockFilter(bpfRET|bpfK, 0, 0, retErrno|uint32(unix.EPERM)))
	}
	// clone(2) creating namespaces -> EPERM (threads stay allowed).
	p = append(p,
		sockFilter(bpfJMP|bpfJEQ|bpfK, 0, 4, uint32(unix.SYS_CLONE)),
		sockFilter(bpfLD|bpfW|bpfABS, 0, 0, offArg0),
		sockFilter(bpfJMP|bpfJSET|bpfK, 0, 1, cloneNSFlags),
		sockFilter(bpfRET|bpfK, 0, 0, retErrno|uint32(unix.EPERM)),
		sockFilter(bpfLD|bpfW|bpfABS, 0, 0, offNr),
	)
	for _, nr := range denied {
		p = append(p,
			sockFilter(bpfJMP|bpfJEQ|bpfK, 0, 1, uint32(nr)),
			sockFilter(bpfRET|bpfK, 0, 0, retErrno|uint32(unix.EPERM)))
	}
	return append(p, sockFilter(bpfRET|bpfK, 0, 0, retAllow))
}

func applySeccomp() (string, error) {
	var arch uint32
	switch runtime.GOARCH {
	case "amd64":
		arch = auditArchX8664
	case "arm64":
		arch = auditArchAArch64
	default:
		return "", errors.New("seccomp filter not available for " + runtime.GOARCH)
	}
	denied := append(append([]uintptr{}, deniedCommon...), deniedArch...)
	prog := buildFilter(arch, denied, runtime.GOARCH == "amd64")
	fprog := unix.SockFprog{Len: uint16(len(prog)), Filter: &prog[0]}
	if _, _, e := syscall.RawSyscall(unix.SYS_SECCOMP, seccompSetModeFilter, seccompFlagTSYNC,
		uintptr(unsafe.Pointer(&fprog))); e != 0 {
		return "", fmt.Errorf("seccomp(SET_MODE_FILTER, TSYNC): %w", e)
	}
	runtime.KeepAlive(prog)
	return fmt.Sprintf("%d syscalls denied (EPERM), foreign arch killed, %d BPF instructions", len(denied), len(prog)), nil
}
