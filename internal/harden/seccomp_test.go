//go:build linux

package harden

import "testing"

func TestBuildFilter(t *testing.T) {
	p := buildFilter(auditArchX8664, []uintptr{1, 2, 3}, true)
	if len(p) < 10 {
		t.Fatalf("filter too short: %d", len(p))
	}
	last := p[len(p)-1]
	if last.Code != bpfRET|bpfK || last.K != retAllow {
		t.Fatal("filter must end with ALLOW")
	}
	if p[2].K != retKillProcess {
		t.Fatal("foreign arch must be killed")
	}
	for i, ins := range p {
		if ins.Code&0x07 == bpfJMP && i+1+int(ins.Jt) >= len(p) {
			t.Fatalf("jump out of range at %d", i)
		}
	}
}
