//go:build linux

package harden

import (
	"errors"
	"fmt"
	"io/fs"
	"mime"
	"os"
	"os/user"
	"path/filepath"
	"strconv"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/unix"
)

// Apply runs the selected hardening steps in a safe order.
func Apply(o Options) (Report, error) {
	var r Report
	var errs []error
	fail := func(step string, err error) {
		r.add(step, false, err.Error())
		if o.Strict {
			errs = append(errs, fmt.Errorf("%s: %w", step, err))
		}
	}

	// Warm up lazily-loaded runtime data that lives on the filesystem
	// before Landlock hides it.
	_ = time.Now().Local().String()
	_ = mime.TypeByExtension(".js")

	// Never leave core dumps with secrets lying around.
	_ = unix.Setrlimit(unix.RLIMIT_CORE, &unix.Rlimit{Cur: 0, Max: 0})
	if _, _, e := syscall.AllThreadsSyscall(syscall.SYS_PRCTL, unix.PR_SET_DUMPABLE, 0, 0); e != 0 {
		fail("non-dumpable", e)
	} else {
		r.add("non-dumpable", true, "PR_SET_DUMPABLE=0, RLIMIT_CORE=0")
	}

	// 0. while still privileged: shrink the bounding set (needs CAP_SETPCAP)
	//    and open the Landlock rule paths (the target user may not be able
	//    to traverse parent directories such as /etc/letsencrypt).
	if o.DropCaps {
		dropBoundingSet()
	}
	var ll *landlockPrep
	if o.Landlock {
		var err error
		if ll, err = prepareLandlock(o); err != nil {
			fail("landlock", err)
		}
	}

	// 1. identity switch
	if o.User != "" {
		if os.Geteuid() != 0 {
			r.add("drop-user", false, "not root, keeping current user "+strconv.Itoa(os.Geteuid()))
		} else if err := switchUser(o.User, o.Group); err != nil {
			// Running as root after a failed switch is never acceptable.
			r.add("drop-user", false, err.Error())
			return r, fmt.Errorf("switch user: %w", err)
		} else {
			r.add("drop-user", true, fmt.Sprintf("uid=%d gid=%d", os.Getuid(), os.Getgid()))
		}
	} else if os.Geteuid() == 0 {
		r.add("drop-user", false, "running as root without -user: strongly discouraged")
	}

	// 2. capabilities
	if o.DropCaps {
		if err := dropCaps(); err != nil {
			fail("drop-caps", err)
		} else {
			r.add("drop-caps", true, "effective/permitted/inheritable/ambient cleared"+boundingDetail())
		}
	}

	// 3. no_new_privs (also required for unprivileged seccomp/landlock)
	if o.NoNewPrivs || o.Seccomp || o.Landlock {
		if _, _, e := syscall.AllThreadsSyscall(syscall.SYS_PRCTL, unix.PR_SET_NO_NEW_PRIVS, 1, 0); e != 0 {
			fail("no-new-privs", e)
		} else {
			r.add("no-new-privs", true, "PR_SET_NO_NEW_PRIVS=1")
		}
	}

	// 4. landlock
	if ll != nil {
		if err := ll.restrict(); err != nil {
			fail("landlock", err)
		} else {
			r.add("landlock", true, ll.detail)
		}
	}

	// 5. seccomp last: it forbids some of the calls above.
	if o.Seccomp {
		if detail, err := applySeccomp(); err != nil {
			fail("seccomp", err)
		} else {
			r.add("seccomp", true, detail)
		}
	}
	return r, errors.Join(errs...)
}

func lookupIDs(name, group string) (uid, gid int, err error) {
	u, err := user.Lookup(name)
	if err != nil {
		return 0, 0, err
	}
	if uid, err = strconv.Atoi(u.Uid); err != nil {
		return 0, 0, err
	}
	if gid, err = strconv.Atoi(u.Gid); err != nil {
		return 0, 0, err
	}
	if group != "" {
		g, err := user.LookupGroup(group)
		if err != nil {
			return 0, 0, err
		}
		if gid, err = strconv.Atoi(g.Gid); err != nil {
			return 0, 0, err
		}
	}
	return uid, gid, nil
}

// ChownForUser hands the given writable paths (recursively) to the account
// the process will switch to. It is a no-op unless running as root with a
// target user configured.
func ChownForUser(paths []string, name, group string) error {
	if name == "" || os.Geteuid() != 0 {
		return nil
	}
	uid, gid, err := lookupIDs(name, group)
	if err != nil {
		return err
	}
	for _, p := range paths {
		err := filepath.WalkDir(p, func(path string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if d.Type()&fs.ModeSymlink != 0 {
				return nil // never follow symlinks
			}
			return os.Lchown(path, uid, gid)
		})
		if err != nil {
			return err
		}
	}
	return nil
}

func switchUser(name, group string) error {
	uid, gid, err := lookupIDs(name, group)
	if err != nil {
		return err
	}
	if uid == 0 {
		return errors.New("refusing to 'switch' to uid 0")
	}
	// Go >= 1.16 applies these to all OS threads.
	if err := syscall.Setgroups([]int{gid}); err != nil {
		return fmt.Errorf("setgroups: %w", err)
	}
	if err := syscall.Setgid(gid); err != nil {
		return fmt.Errorf("setgid: %w", err)
	}
	if err := syscall.Setuid(uid); err != nil {
		return fmt.Errorf("setuid: %w", err)
	}
	if syscall.Setuid(0) == nil {
		return errors.New("could regain root after setuid")
	}
	return nil
}

func dropCaps() error {
	// Ambient set first (requires no capability).
	if _, _, e := syscall.AllThreadsSyscall(syscall.SYS_PRCTL, unix.PR_CAP_AMBIENT, unix.PR_CAP_AMBIENT_CLEAR_ALL, 0); e != 0 && e != syscall.EINVAL {
		return fmt.Errorf("clear ambient: %w", e)
	}
	hdr := unix.CapUserHeader{Version: unix.LINUX_CAPABILITY_VERSION_3}
	var data [2]unix.CapUserData // all zero: no effective, permitted, inheritable caps
	if _, _, e := syscall.AllThreadsSyscall(unix.SYS_CAPSET,
		uintptr(unsafe.Pointer(&hdr)), uintptr(unsafe.Pointer(&data[0])), 0); e != 0 {
		return fmt.Errorf("capset: %w", e)
	}
	return nil
}

// dropBoundingSet removes every capability from the bounding set. This only
// works while CAP_SETPCAP is held (i.e. started as root); otherwise it is a
// no-op and systemd's CapabilityBoundingSet= does the job.
func dropBoundingSet() {
	for c := 0; c <= unix.CAP_LAST_CAP; c++ {
		syscall.AllThreadsSyscall(syscall.SYS_PRCTL, unix.PR_CAPBSET_DROP, uintptr(c), 0)
	}
}

func boundingDetail() string {
	for c := 0; c <= unix.CAP_LAST_CAP; c++ {
		if v, _ := unix.PrctlRetInt(unix.PR_CAPBSET_READ, uintptr(c), 0, 0, 0); v == 1 {
			return "; bounding set left to the service manager"
		}
	}
	return "; bounding set empty"
}
