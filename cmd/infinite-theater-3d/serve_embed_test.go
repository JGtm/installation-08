// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// freePort returns a TCP port that is free when the test runs.
func freePort(t *testing.T) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	return strconv.Itoa(ln.Addr().(*net.TCPAddr).Port)
}

// occupyPort binds the port and returns the listener so the test holds it.
func occupyPort(t *testing.T, port string) net.Listener {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:"+port)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	return ln
}

// withFakeOpenBrowser replaces openBrowser with a recorder and restores it on test end.
// It returns the recorded URLs (safe to read once the test's action has settled).
func withFakeOpenBrowser(t *testing.T) *[]string {
	t.Helper()
	var mu sync.Mutex
	var urls []string
	orig := openBrowser
	openBrowser = func(u string) error {
		mu.Lock()
		urls = append(urls, u)
		mu.Unlock()
		return nil
	}
	t.Cleanup(func() { openBrowser = orig })
	t.Cleanup(func() {
		mu.Lock()
		defer mu.Unlock()
	})
	return &urls
}

func readUrls(urls *[]string) []string {
	out := make([]string, len(*urls))
	copy(out, *urls)
	return out
}

// waitFor polls cond until it is true or the timeout elapses.
func waitFor(t *testing.T, timeout time.Duration, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	if !cond() {
		t.Fatalf("condition not met within %s", timeout)
	}
}

// TestAppWindowURL: the window opens the root with the version as the query, so a release is a
// new cache key; a build with no version opens the bare root.
func TestAppWindowURL(t *testing.T) {
	if got := appWindowURL("http://127.0.0.1:8178", "0.1.0-test.19"); got != "http://127.0.0.1:8178/?v=0.1.0-test.19" {
		t.Fatalf("versioned: %q", got)
	}
	if got := appWindowURL("http://127.0.0.1:8178", ""); got != "http://127.0.0.1:8178/" {
		t.Fatalf("unversioned: %q", got)
	}
}

// TestOpenOnListen — openOnListen opens the browser exactly once on the server's
// address, through the fake opener; no real browser is launched.
func TestOpenOnListen(t *testing.T) {
	urls := withFakeOpenBrowser(t)
	port := freePort(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	openOnListen(ctx, "127.0.0.1:"+port)
	waitFor(t, 2*time.Second, func() bool { return len(*urls) >= 1 })
	got := readUrls(urls)
	if len(got) != 1 || got[0] != "http://127.0.0.1:"+port {
		t.Fatalf("opened on %v, want one open on http://127.0.0.1:%s", got, port)
	}
}

// TestOpenOnListenCancelled — a context already canceled before the open starts is
// never opened.
func TestOpenOnListenCancelled(t *testing.T) {
	urls := withFakeOpenBrowser(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	openOnListen(ctx, "127.0.0.1:"+freePort(t))
	time.Sleep(50 * time.Millisecond)
	if got := readUrls(urls); len(got) != 0 {
		t.Fatalf("opened on %v, want none", got)
	}
}

// TestUrlForAddr — the listen address to URL mapping.
func TestUrlForAddr(t *testing.T) {
	cases := map[string]string{
		"127.0.0.1:8177": "http://127.0.0.1:8177",
		":8177":          "http://localhost:8177",
		"0.0.0.0:8177":   "http://localhost:8177",
		"192.168.1.5:80": "http://192.168.1.5:80",
	}
	for in, want := range cases {
		if got := urlForAddr(in); got != want {
			t.Errorf("urlForAddr(%q) = %q, want %q", in, got, want)
		}
	}
	if got := urlForAddr("no-port"); got != "" {
		t.Errorf("urlForAddr(no-port) = %q, want empty", got)
	}
}

// TestPortInUseOpensExisting: when another running copy holds the address (its health
// route answers), the browser opens on that copy and the run reports no error.
func TestPortInUseOpensExisting(t *testing.T) {
	copyServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/health" {
			http.NotFound(w, r)
			return
		}
		writeTestJSON(w, `{"ok":"true","version":"test"}`)
	}))
	t.Cleanup(copyServer.Close)
	addr := copyServer.Listener.Addr().String()
	urls := withFakeOpenBrowser(t)
	if err := openOnExisting(addr, errors.New("address in use"), uiBrowser); err != nil {
		t.Fatalf("running copy on the port: %v", err)
	}
	got := readUrls(urls)
	if len(got) != 1 || got[0] != "http://"+addr {
		t.Fatalf("opened on %v, want one open on http://%s", got, addr)
	}
}

// TestPortInUseByCopyWithoutViewer: a copy of this program that serves no viewer (a
// development server, whose page is served by Vite) holds the address: no browser opens on
// its 404, and the error says how to get past it.
func TestPortInUseByCopyWithoutViewer(t *testing.T) {
	copyServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeTestJSON(w, `{"ok":"true","version":"dev","viewer":"false"}`)
	}))
	t.Cleanup(copyServer.Close)
	urls := withFakeOpenBrowser(t)
	err := openOnExisting(copyServer.Listener.Addr().String(), errors.New("address in use"), uiBrowser)
	if err == nil || !strings.Contains(err.Error(), "--addr") {
		t.Fatalf("err = %v, want an error naming --addr", err)
	}
	if got := readUrls(urls); len(got) != 0 {
		t.Fatalf("opened %v, want no browser open", got)
	}
}

// TestPortInUseByAnotherProgram: when something that is not this program holds the
// address, the listen error is returned and no browser opens.
func TestPortInUseByAnotherProgram(t *testing.T) {
	port := freePort(t)
	ln := occupyPort(t, port)
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			conn.Close()
		}
	}()
	urls := withFakeOpenBrowser(t)
	listenErr := errors.New("address in use")
	if err := openOnExisting("127.0.0.1:"+port, listenErr, uiBrowser); !errors.Is(err, listenErr) {
		t.Fatalf("err = %v, want the listen error", err)
	}
	if got := readUrls(urls); len(got) != 0 {
		t.Fatalf("opened %v, want no browser open", got)
	}
}

// writeTestJSON answers a request with a JSON body, as the server's health route does.
func writeTestJSON(w http.ResponseWriter, body string) {
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write([]byte(body + "\n"))
}
