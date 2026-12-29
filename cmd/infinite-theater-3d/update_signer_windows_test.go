// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// signedTestFiles finds two programs of one signer and one of another among what a Windows PC
// usually has installed, so the check runs on real signatures without a signing key.
func signedTestFiles(t *testing.T) (a, b, other string) {
	t.Helper()
	var paths []string
	for _, pattern := range []string{
		`${ProgramFiles(x86)}\Microsoft\Edge\Application\*.exe`,
		`${ProgramFiles(x86)}\Microsoft\EdgeWebView\Application\*\*.exe`,
		`${ProgramFiles}\Git\cmd\git.exe`,
		`${ProgramFiles}\nodejs\node.exe`,
		`${ProgramFiles}\PowerShell\7\pwsh.exe`,
	} {
		found, _ := filepath.Glob(os.Expand(pattern, os.Getenv))
		paths = append(paths, found...)
	}
	first := codeSigner{}
	for _, p := range paths {
		if info, err := os.Stat(p); err != nil || info.Size() > 64<<20 {
			continue
		}
		s, err := fileSigner(p, false)
		switch {
		case err != nil:
		case a == "":
			a, first = p, s
		case b == "" && s.same(first):
			b = p
		case other == "" && !s.same(first):
			other = p
		}
	}
	if a == "" || b == "" || other == "" {
		t.Skipf("no three signed programs to compare here (%q, %q, %q)", a, b, other)
	}
	return a, b, other
}

// TestSelfUpdateSignedPrograms walks whole updates between real signed programs: the same signer
// goes in; another signer, a changed file and an unsigned one stay out.
func TestSelfUpdateSignedPrograms(t *testing.T) {
	a, b, other := signedTestFiles(t)
	t.Logf("running %s, update %s, stranger %s", filepath.Base(a), filepath.Base(b), filepath.Base(other))
	read := func(path string) []byte {
		raw, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	running, update := read(a), read(b)
	changed := append([]byte(nil), update...)
	changed[len(changed)/2] ^= 0xff
	self, err := os.Executable() // go test's own program, which nobody signed
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		what string
		exe  []byte
		want string // part of the reason; "" goes in
	}{
		{"the same signer", update, ""},
		{"another signer", read(other), "signed by"},
		{"a changed file", changed, "signature is not valid"},
		{"an unsigned file", read(self), "not signed"},
	} {
		t.Run(c.what, func(t *testing.T) {
			var m updateManifest
			srv := serveManifest(t, &m, c.exe)
			pub, priv := testKey(t)
			m = testManifest(priv, c.exe, srv.URL+"/hindsight.exe")
			exe := filepath.Join(t.TempDir(), "hindsight.exe")
			if err := os.WriteFile(exe, running, 0o755); err != nil {
				t.Fatal(err)
			}
			started := false
			u := &selfUpdater{pub: pub, client: srv.Client(), exePath: func() (string, error) { return exe, nil },
				start: func(string) error { started = true; return nil }}
			err := u.apply(context.Background(), m)
			got, _ := os.ReadFile(exe)
			if c.want == "" {
				if err != nil || !started || string(got) != string(c.exe) {
					t.Fatalf("err %v, started %v, swapped %v", err, started, string(got) == string(c.exe))
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), c.want) || !errors.As(err, new(refusedUpdate)) {
				t.Fatalf("err %v, want a refusal with %q", err, c.want)
			}
			t.Log(err)
			if started || string(got) != string(running) {
				t.Fatalf("started %v, the running copy changed %v", started, string(got) != string(running))
			}
		})
	}
}
