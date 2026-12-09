// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"net/http"
	"net/url"
	"testing"
)

// TestHTTPSOnlyClientRedirects: the update client follows an https redirect (a GitHub release
// asset's) and refuses one to plain http.
func TestHTTPSOnlyClientRedirects(t *testing.T) {
	c := httpsOnlyClient()
	if c.CheckRedirect == nil {
		t.Fatal("no redirect check")
	}
	req := func(raw string) *http.Request {
		u, err := url.Parse(raw)
		if err != nil {
			t.Fatal(err)
		}
		return &http.Request{URL: u}
	}
	via := []*http.Request{req("https://github.com/o/r/releases/latest/download/channel.json")}
	if err := c.CheckRedirect(req("https://objects.githubusercontent.com/x/channel.json"), via); err != nil {
		t.Fatalf("https redirect refused: %v", err)
	}
	if err := c.CheckRedirect(req("http://objects.githubusercontent.com/x/channel.json"), via); err == nil {
		t.Fatal("http redirect followed")
	}
	long := make([]*http.Request, 10)
	for i := range long {
		long[i] = via[0]
	}
	if err := c.CheckRedirect(req("https://example.com/next"), long); err == nil {
		t.Fatal("11th redirect followed")
	}
}
