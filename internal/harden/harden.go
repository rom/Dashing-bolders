// Package harden applies in-process sandboxing after the server has opened
// its sockets and files: switching to an unprivileged user, dropping Linux
// capabilities, setting no_new_privs, restricting the filesystem and network
// with Landlock and filtering system calls with seccomp-bpf.
//
// Every step is best effort unless Options.Strict is set; a Report lists
// what was applied so the operator can verify it in the logs.
package harden

// Options selects the hardening steps.
type Options struct {
	User, Group string // switch to this user/group when running as root
	NoNewPrivs  bool
	DropCaps    bool
	Landlock    bool
	Seccomp     bool
	Strict      bool // fail instead of warn when a step is unavailable

	ReadOnly  []string // paths (files or dirs) that stay readable
	ReadWrite []string // directories that stay writable
	BindPorts []int    // TCP ports we are allowed to bind (already bound)
}

// Step records the outcome of one hardening step.
type Step struct {
	Name    string
	Applied bool
	Detail  string
}

// Report is the list of steps attempted.
type Report []Step

func (r *Report) add(name string, ok bool, detail string) {
	*r = append(*r, Step{Name: name, Applied: ok, Detail: detail})
}
