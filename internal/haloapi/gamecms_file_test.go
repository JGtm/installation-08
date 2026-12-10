// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package haloapi

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestGameCMSFile(t *testing.T) {
	var gotPath, gotAuth string
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotAuth = r.Header.Get("x-343-authorization-spartan")
		fmt.Fprint(w, "png-bytes")
	}))
	defer s.Close()
	api := New(s.Client(), Endpoints{GameCMS: s.URL + "/hi"}, "spartan-token", "clearance")
	raw, err := api.GameCMSFile(context.Background(), "/Waypoint/file/images/nameplates/a_n1.png")
	if err != nil {
		t.Fatal(err)
	}
	if string(raw) != "png-bytes" || gotPath != "/hi/Waypoint/file/images/nameplates/a_n1.png" || gotAuth != "spartan-token" {
		t.Fatalf("body %q path %q auth %q", raw, gotPath, gotAuth)
	}
	for _, bad := range []string{"", "  ", "a/../b", "https://x/y", "a?b", `a\b`, "a//b"} {
		if _, err := api.GameCMSFile(context.Background(), bad); err == nil {
			t.Errorf("%q accepted", bad)
		}
	}
}
