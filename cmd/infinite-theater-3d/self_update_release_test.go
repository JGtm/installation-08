// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const testDigest = "2a99cd60ceebe0dd19559700e39883b7520d055300dd991d2c140c946864939b"

func releaseJSON(tag, exeName, digest string) string {
	return `{"tag_name":"` + tag + `","assets":[` +
		`{"name":"hindsight-x.zip","browser_download_url":"https://github.com/o/r/releases/download/` + tag + `/hindsight-x.zip","digest":"sha256:` + testDigest + `"},` +
		`{"name":"` + exeName + `","browser_download_url":"https://github.com/o/r/releases/download/` + tag + `/` + exeName + `","digest":"` + digest + `"}]}`
}

func TestParseReleaseUpdate(t *testing.T) {
	m, err := parseReleaseUpdate([]byte(releaseJSON("v0.2.4", "hindsight.exe", "sha256:"+strings.ToUpper(testDigest))))
	if err != nil {
		t.Fatal(err)
	}
	if m.Version != "0.2.4" || m.SHA256 != testDigest || m.Commit != "release v0.2.4" ||
		m.URL != "https://github.com/o/r/releases/download/v0.2.4/hindsight.exe" {
		t.Fatalf("got %+v", m)
	}
	for name, body := range map[string]string{
		"no exe":       releaseJSON("v0.2.4", "other.exe", "sha256:"+testDigest),
		"no digest":    releaseJSON("v0.2.4", "hindsight.exe", ""),
		"short digest": releaseJSON("v0.2.4", "hindsight.exe", "sha256:abcd"),
		"no tag":       releaseJSON("", "hindsight.exe", "sha256:"+testDigest),
		"not json":     "<html>",
	} {
		if _, err := parseReleaseUpdate([]byte(body)); err == nil {
			t.Errorf("%s: want an error", name)
		}
	}
}

// TestReleaseSourceOffersNewerOnly: the public release source offers a newer release's exe and
// nothing for the same or an older version.
func TestReleaseSourceOffersNewerOnly(t *testing.T) {
	tag := "v0.2.4"
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(releaseJSON(tag, "hindsight.exe", "sha256:"+testDigest)))
	}))
	defer srv.Close()
	for _, tc := range []struct {
		running string
		want    bool
	}{{"0.2.3", true}, {"0.2.4-rc.1", true}, {"0.2.4", false}, {"0.2.5", false}} {
		u := &selfUpdater{current: "abc123", version: tc.running, client: srv.Client(),
			st: selfUpdateStatus{Enabled: true, Phase: "idle"}}
		client := srv.Client()
		u.fetch = func(ctx context.Context) (updateManifest, error) { return fetchReleaseUpdate(ctx, client, srv.URL) }
		u.check(context.Background())
		st := u.status()
		if st.Available != tc.want || st.CheckErr != "" {
			t.Errorf("running %s: available=%v err=%q, want available=%v", tc.running, st.Available, st.CheckErr, tc.want)
		}
		if tc.want && (st.Version != "0.2.4" || st.Download != "https://github.com/o/r/releases/download/v0.2.4/hindsight.exe") {
			t.Errorf("running %s: got %+v", tc.running, st)
		}
	}
}
