// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// self_update_test.go — the private update channel (self_update.go): signature accept and
// reject, https only, same commit means no update, and the download, swap and rollback on
// dummy files. No network: httptest TLS servers only.

package main

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func testKey(t *testing.T) (ed25519.PublicKey, ed25519.PrivateKey) {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return pub, priv
}

func testManifest(priv ed25519.PrivateKey, exe []byte, url string) updateManifest {
	sum := sha256.Sum256(exe)
	return signManifest(updateManifest{Version: "0.2.0", Commit: "newcommit", URL: url, SHA256: hex.EncodeToString(sum[:]), Notes: "notes"}, priv)
}

// serveManifest serves m at /manifest.json and exe at /hindsight.exe over TLS.
func serveManifest(t *testing.T, m *updateManifest, exe []byte) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/manifest.json", func(w http.ResponseWriter, r *http.Request) { _ = json.NewEncoder(w).Encode(m) })
	mux.HandleFunc("/hindsight.exe", func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write(exe) })
	srv := httptest.NewTLSServer(mux)
	t.Cleanup(srv.Close)
	return srv
}

func TestSelfUpdateManifestSignature(t *testing.T) {
	pub, priv := testKey(t)
	m := testManifest(priv, []byte("exe"), "https://example.invalid/hindsight.exe")
	if err := verifyManifest(m, pub); err != nil {
		t.Fatalf("good manifest rejected: %v", err)
	}
	tampered := m
	tampered.Commit = "othercommit"
	if err := verifyManifest(tampered, pub); err == nil {
		t.Fatal("tampered manifest accepted")
	}
	otherPub, _ := testKey(t)
	if err := verifyManifest(m, otherPub); err == nil {
		t.Fatal("manifest signed by another key accepted")
	}
	broken := m
	broken.Sig = "not base64!"
	if err := verifyManifest(broken, pub); err == nil {
		t.Fatal("malformed signature accepted")
	}
}

func TestSelfUpdateRejectsNonHTTPS(t *testing.T) {
	pub, priv := testKey(t)
	m := testManifest(priv, []byte("exe"), "http://example.invalid/hindsight.exe")
	if err := verifyManifest(m, pub); err == nil || !strings.Contains(err.Error(), "https") {
		t.Fatalf("http download URL: err %v, want an https rejection", err)
	}
	if _, err := fetchManifest(context.Background(), http.DefaultClient, "http://127.0.0.1:1/manifest.json", pub); err == nil {
		t.Fatal("http manifest URL accepted")
	}
	if err := downloadVerified(context.Background(), http.DefaultClient, "http://127.0.0.1:1/x.exe", m.SHA256, filepath.Join(t.TempDir(), "x.new"), nil); err == nil {
		t.Fatal("http download accepted")
	}
}

func TestSelfUpdateCheckSameCommitNoUpdate(t *testing.T) {
	pub, priv := testKey(t)
	var m updateManifest
	srv := serveManifest(t, &m, []byte("exe"))
	m = testManifest(priv, []byte("exe"), srv.URL+"/hindsight.exe")
	u := &selfUpdater{manifestURL: srv.URL + "/manifest.json", pub: pub, current: "newcommit", client: srv.Client(), st: selfUpdateStatus{Enabled: true, Phase: "idle"}}
	u.check(context.Background())
	if s := u.status(); !s.Checked || s.Available || s.CheckErr != "" {
		t.Fatalf("same commit: %+v, want checked and not available", s)
	}
	u.current = "oldcommit"
	u.check(context.Background())
	if s := u.status(); !s.Available || s.Version != "0.2.0" || s.Notes != "notes" {
		t.Fatalf("other commit: %+v, want available 0.2.0", s)
	}
	// A bad signature is "no update" with the reason.
	m.Sig = testManifest(priv, []byte("other"), m.URL).Sig
	u.check(context.Background())
	if s := u.status(); s.Available || s.CheckErr == "" {
		t.Fatalf("bad signature: %+v, want not available with an error", s)
	}
}

// TestSelfUpdateOffersNewerOnly: a running build newer than the published one is offered nothing,
// whatever the commit (Jordan's 0.1.2-test.70 was offered the channel's 0.1.2-test.2); an equal
// version is not offered either, and a newer one is.
func TestSelfUpdateOffersNewerOnly(t *testing.T) {
	pub, priv := testKey(t)
	var m updateManifest
	srv := serveManifest(t, &m, []byte("exe"))
	publish := func(version string) {
		m = testManifest(priv, []byte("exe"), srv.URL+"/hindsight.exe")
		m.Version = version
		m = signManifest(m, priv)
	}
	u := &selfUpdater{manifestURL: srv.URL + "/manifest.json", pub: pub, current: "runningcommit", version: "0.1.2-test.70", client: srv.Client(), st: selfUpdateStatus{Enabled: true, Phase: "idle"}}
	for _, c := range []struct {
		published string
		want      bool
	}{
		{"0.1.2-test.2", false},
		{"0.1.2-test.70", false},
		{"0.1.2-test.9", false},
		{"0.1.2-test.71", true},
		{"0.1.2", true},
		{"0.2.0-rc.4", true},
	} {
		publish(c.published)
		u.check(context.Background())
		if s := u.status(); s.Available != c.want || s.CheckErr != "" {
			t.Errorf("running 0.1.2-test.70, published %s: available %v (err %q), want %v", c.published, s.Available, s.CheckErr, c.want)
		}
	}
}

func TestSelfUpdateApplySwap(t *testing.T) {
	pub, priv := testKey(t)
	newExe := []byte("the new exe")
	var m updateManifest
	srv := serveManifest(t, &m, newExe)
	m = testManifest(priv, newExe, srv.URL+"/hindsight.exe")
	dir := t.TempDir()
	exe := filepath.Join(dir, "hindsight.exe")
	if err := os.WriteFile(exe, []byte("the old exe"), 0o755); err != nil {
		t.Fatal(err)
	}
	started := ""
	u := &selfUpdater{pub: pub, client: srv.Client(), exePath: func() (string, error) { return exe, nil },
		start: func(p string) error { started = p; return nil }}
	if err := u.apply(context.Background(), m); err != nil {
		t.Fatalf("apply: %v", err)
	}
	if got, _ := os.ReadFile(exe); string(got) != "the new exe" {
		t.Fatalf("exe after apply = %q", got)
	}
	if got, _ := os.ReadFile(exe + "~"); string(got) != "the old exe" {
		t.Fatalf("exe~ after apply = %q", got)
	}
	if started != exe {
		t.Fatalf("started %q, want %q", started, exe)
	}
	if _, err := os.Stat(exe + ".new"); !os.IsNotExist(err) {
		t.Fatalf(".new left behind: %v", err)
	}
}

func TestSelfUpdateApplyRollback(t *testing.T) {
	pub, priv := testKey(t)
	newExe := []byte("the new exe")
	var m updateManifest
	srv := serveManifest(t, &m, newExe)
	m = testManifest(priv, newExe, srv.URL+"/hindsight.exe")
	dir := t.TempDir()
	exe := filepath.Join(dir, "hindsight.exe")
	if err := os.WriteFile(exe, []byte("the old exe"), 0o755); err != nil {
		t.Fatal(err)
	}
	u := &selfUpdater{pub: pub, client: srv.Client(), exePath: func() (string, error) { return exe, nil },
		start: func(string) error { return errors.New("start failed") }}
	// The new copy fails to start: the swap is undone.
	if err := u.apply(context.Background(), m); err == nil || !strings.Contains(err.Error(), "start failed") {
		t.Fatalf("apply: err %v, want the start failure", err)
	}
	if got, _ := os.ReadFile(exe); string(got) != "the old exe" {
		t.Fatalf("exe after rollback = %q", got)
	}
	for _, leftover := range []string{exe + "~", exe + ".new"} {
		if _, err := os.Stat(leftover); !os.IsNotExist(err) {
			t.Fatalf("%s left behind: %v", filepath.Base(leftover), err)
		}
	}
	// A download whose hash does not match never touches the exe.
	bad := m
	bad.SHA256 = strings.Repeat("0", 64)
	u.start = func(string) error { t.Fatal("started after a hash mismatch"); return nil }
	if err := u.apply(context.Background(), bad); err == nil || !strings.Contains(err.Error(), "SHA-256") {
		t.Fatalf("hash mismatch: err %v", err)
	}
	if got, _ := os.ReadFile(exe); string(got) != "the old exe" {
		t.Fatalf("exe after hash mismatch = %q", got)
	}
	if _, err := os.Stat(exe + ".new"); !os.IsNotExist(err) {
		t.Fatalf(".new left after a hash mismatch: %v", err)
	}
}

func TestSelfUpdateSwapRestoresOnFailure(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "hindsight.exe")
	if err := os.WriteFile(exe, []byte("old"), 0o755); err != nil {
		t.Fatal(err)
	}
	// No .new file: the second rename fails and the first is undone.
	if _, err := swapExe(exe, exe+".new"); err == nil {
		t.Fatal("swap without a new file succeeded")
	}
	if got, _ := os.ReadFile(exe); string(got) != "old" {
		t.Fatalf("exe after failed swap = %q", got)
	}
}

func TestSelfUpdateSigningKeyRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "update-signing.key")
	priv, created, err := loadOrCreateSigningKey(path)
	if err != nil || !created {
		t.Fatalf("create: created %v err %v", created, err)
	}
	again, created, err := loadOrCreateSigningKey(path)
	if err != nil || created || !again.Equal(priv) {
		t.Fatalf("reload: created %v err %v same %v", created, err, again.Equal(priv))
	}
}
