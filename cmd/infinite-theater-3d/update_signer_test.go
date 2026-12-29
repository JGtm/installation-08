// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"context"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/asn1"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func testCert(name, city string, usages ...asn1.ObjectIdentifier) *x509.Certificate {
	return &x509.Certificate{
		Subject:            pkix.Name{CommonName: name, Organization: []string{name}, Locality: []string{city}, Country: []string{"US"}},
		UnknownExtKeyUsage: usages,
	}
}

// TestUpdateSignerSame: the validated name or the certificate profile makes two signers one; what
// every Artifact Signing certificate carries does not.
func TestUpdateSignerSame(t *testing.T) {
	anyone := asn1.ObjectIdentifier{1, 3, 6, 1, 4, 1, 311, 97, 1, 0}
	profile := asn1.ObjectIdentifier{1, 3, 6, 1, 4, 1, 311, 97, 990309390, 766961637, 194916062, 941502583}
	other := asn1.ObjectIdentifier{1, 3, 6, 1, 4, 1, 311, 97, 990309390, 766961637, 194916062, 7}
	own := codeSignerOf(testCert("Example Maker", "Springfield", anyone, profile))
	if own.Name != "Example Maker" || own.Profile != profile.String() {
		t.Fatalf("signer = %+v", own)
	}
	for _, c := range []struct {
		what string
		cert *x509.Certificate
		want bool
	}{
		{"a later certificate of the same profile", testCert("Example Maker", "Springfield", anyone, profile), true},
		{"a new profile, the same name", testCert("Example Maker", "Springfield", anyone, other), true},
		{"a new name, the same profile", testCert("Renamed Maker", "Springfield", anyone, profile), true},
		{"a new name and a new profile", testCert("Renamed Maker", "Springfield", anyone, other), false},
		{"another maker of the same name elsewhere", testCert("Example Maker", "Shelbyville", anyone, other), false},
		{"another issuer's certificate", testCert("Somebody Else", "Springfield"), false},
	} {
		if got := own.same(codeSignerOf(c.cert)); got != c.want {
			t.Errorf("%s: same = %v, want %v", c.what, got, c.want)
		}
	}
	if (codeSigner{}).same(codeSigner{}) {
		t.Error("two signers without a name are the same one")
	}
}

// TestUpdateSignerRule: which update a copy may install, by who signed the two files.
func TestUpdateSignerRule(t *testing.T) {
	maker, stranger := codeSigner{Name: "Maker", Subject: "CN=Maker"}, codeSigner{Name: "Stranger", Subject: "CN=Stranger"}
	broken := errors.New("bad digest")
	type file struct {
		s   codeSigner
		err error
	}
	unsigned := file{err: errNotSigned}
	for _, c := range []struct {
		what            string
		running, update file
		want            string // part of the reason; "" accepts
		refused         bool
	}{
		{"unsigned to unsigned", unsigned, unsigned, "", false},
		{"unsigned to signed", unsigned, file{s: maker}, "", false},
		{"signed to the same signer", file{s: maker}, file{s: maker}, "", false},
		{"signed to unsigned", file{s: maker}, unsigned, "not signed", true},
		{"signed to another signer", file{s: maker}, file{s: stranger}, `signed by "Stranger", not by "Maker"`, true},
		{"signed to a broken signature", file{s: maker}, file{err: broken}, "bad digest", true},
		{"a copy whose own signature is broken", file{err: broken}, file{s: maker}, "own signature", false},
	} {
		asked := map[string]bool{}
		err := checkUpdateSigner(func(path string, revoked bool) (codeSigner, error) {
			asked[path] = revoked
			if path == "running" {
				return c.running.s, c.running.err
			}
			return c.update.s, c.update.err
		}, "running", "update")
		if (err == nil) != (c.want == "") || (err != nil && !strings.Contains(err.Error(), c.want)) {
			t.Errorf("%s: err %v, want %q", c.what, err, c.want)
		}
		if errors.As(err, new(refusedUpdate)) != c.refused {
			t.Errorf("%s: refused = %v, want %v", c.what, !c.refused, c.refused)
		}
		if asked["running"] {
			t.Errorf("%s: asked for the running copy's revocation", c.what)
		}
	}
}

// TestSelfUpdateRefusesAnotherSigner: a refused download leaves the copy as it was, says why, and
// takes its link out of the state the dialog reads; a later failure of another kind brings it back.
func TestSelfUpdateRefusesAnotherSigner(t *testing.T) {
	newExe := []byte("the new exe")
	var m updateManifest
	srv := serveManifest(t, &m, newExe)
	pub, priv := testKey(t)
	m = testManifest(priv, newExe, srv.URL+"/hindsight.exe")
	exe := filepath.Join(t.TempDir(), "hindsight.exe")
	if err := os.WriteFile(exe, []byte("the old exe"), 0o755); err != nil {
		t.Fatal(err)
	}
	u := &selfUpdater{pub: pub, client: srv.Client(), exePath: func() (string, error) { return exe, nil },
		start: func(string) error { t.Error("started a refused update"); return nil },
		signer: func(path string, _ bool) (codeSigner, error) {
			if path == exe {
				return codeSigner{Name: "Maker", Subject: "CN=Maker"}, nil
			}
			return codeSigner{}, errNotSigned
		},
		st: selfUpdateStatus{Enabled: true, Available: true, Phase: "idle", Download: m.URL}}
	err := u.apply(context.Background(), m)
	if err == nil {
		t.Fatal("an unsigned update went into a signed copy")
	}
	u.setPhase("failed", err)
	if s := u.status(); s.Err != "the update is not signed" || s.Download != "" {
		t.Errorf("state after a refusal: error %q, download %q", s.Err, s.Download)
	}
	if got, _ := os.ReadFile(exe); string(got) != "the old exe" {
		t.Errorf("exe after a refusal = %q", got)
	}
	for _, left := range []string{exe + "~", exe + ".new"} {
		if _, err := os.Stat(left); !os.IsNotExist(err) {
			t.Errorf("%s left behind", filepath.Base(left))
		}
	}
	u.setPhase("failed", errors.New("download: timeout"))
	if s := u.status(); s.Download != m.URL {
		t.Errorf("state after a plain failure: download %q, want the link", s.Download)
	}
}
