// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSystemNvidiaVersion(t *testing.T) {
	for driver, want := range map[string]string{
		"32.0.16.2147": "621.47",
		"32.0.16.1088": "610.88",
		"31.0.15.5222": "552.22",
		"32.0.15.6094": "560.94",
		"32.0.16.2205": "622.05",
		"32.0.16":      "",
		"32.0.16.21x7": "",
		"":             "",
	} {
		if got := nvidiaVersion(driver); got != want {
			t.Errorf("nvidiaVersion(%q) = %q, want %q", driver, got, want)
		}
	}
}

func TestSystemBlockJSON(t *testing.T) {
	host := hostSystem{
		Adapters: []systemAdapter{
			adapterOf("NVIDIA GeForce RTX 4080", "NVIDIA", "32.0.16.2147"),
			adapterOf("Meta Virtual Monitor", "Meta", "1.0.0.1"),
		},
		WindowsBuild: "26200.7462",
	}
	page := pageSystem{WebView2: "158.0.4370.61", Renderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 (0x00002704) Direct3D11 vs_5_0 ps_5_0, D3D11)"}
	body, err := json.Marshal(newSystemBlock(host, page))
	if err != nil {
		t.Fatal(err)
	}
	want := `{"adapters":[{"name":"NVIDIA GeForce RTX 4080","vendor":"NVIDIA","driver":"32.0.16.2147","nvidia":"621.47","active":true},` +
		`{"name":"Meta Virtual Monitor","vendor":"Meta","driver":"1.0.0.1"}],"windowsBuild":"26200.7462",` +
		`"webview2":"158.0.4370.61","renderer":"ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 (0x00002704) Direct3D11 vs_5_0 ps_5_0, D3D11)"}`
	if string(body) != want {
		t.Errorf("system block\n got %s\nwant %s", body, want)
	}
	// The host's cache is not changed by marking the active adapter.
	if host.Adapters[0].Active {
		t.Error("newSystemBlock wrote into the host's adapters")
	}
}

func TestSystemStampedOnLoadReport(t *testing.T) {
	l := newLoadReports(t.TempDir(), testSampler())
	l.system = func() hostSystem {
		return hostSystem{Adapters: []systemAdapter{adapterOf("NVIDIA GeForce RTX 4080", "NVIDIA", "32.0.16.2147")}, WindowsBuild: "26200.1"}
	}
	// An older page: no system object, only the renderer's gpu name.
	line, err := l.finish([]byte(`{"id":"a1","outcome":"ready","totalMs":1000,"renderer":{"gpu":"ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 Direct3D11)"}}`))
	if err != nil {
		t.Fatal(err)
	}
	var r loadReport
	if err := json.Unmarshal(mustRead(t, filepath.Join(l.dir, line.File)), &r); err != nil {
		t.Fatal(err)
	}
	if r.System == nil || len(r.System.Adapters) != 1 || !r.System.Adapters[0].Active || r.System.Adapters[0].Nvidia != "621.47" || !strings.HasPrefix(r.System.Renderer, "ANGLE") {
		t.Errorf("system = %+v", r.System)
	}
	// A record written before the stamp reads fine.
	var old loadReport
	if err := json.Unmarshal([]byte(`{"id":"x","client":{}}`), &old); err != nil || old.System != nil {
		t.Errorf("old record: %v %+v", err, old.System)
	}
}

func TestSystemNvidiaDriverOld(t *testing.T) {
	cases := []struct {
		drivers []string
		version string
		old     *bool
	}{
		{[]string{"32.0.16.1088"}, "610.88", ptr(true)},
		{[]string{"32.0.16.2147"}, "621.47", ptr(false)},
		{[]string{"32.0.16.2205"}, "622.05", ptr(false)},
		{[]string{"32.0.15.6094"}, "560.94", ptr(true)},
		{[]string{"not.a.driver"}, "", nil},
		{nil, "", nil},
		// Several NVIDIA adapters: the oldest decides.
		{[]string{"32.0.16.2205", "32.0.16.1088"}, "610.88", ptr(true)},
	}
	for _, c := range cases {
		v, old := nvidiaDriverOld(c.drivers)
		if v != c.version || (old == nil) != (c.old == nil) || (old != nil && *old != *c.old) {
			t.Errorf("nvidiaDriverOld(%v) = %q %v, want %q %v", c.drivers, v, fmtBool(old), c.version, fmtBool(c.old))
		}
	}
}

func TestSystemDriverNotice(t *testing.T) {
	host := hostSystem{Adapters: []systemAdapter{
		adapterOf("NVIDIA GeForce RTX 4080", "NVIDIA", "32.0.16.2147"),
		adapterOf("Meta Virtual Monitor", "Meta", "1.0.0.1"),
	}}
	if n := driverNoticeOf(host, ""); n.NvidiaDriver != "621.47" || n.NvidiaDriverOld == nil || *n.NvidiaDriverOld {
		t.Errorf("real = %+v", n)
	}
	if n := driverNoticeOf(host, "32.0.16.1088"); n.NvidiaDriver != "610.88" || n.NvidiaDriverOld == nil || !*n.NvidiaDriverOld {
		t.Errorf("fake = %+v", n)
	}
	body, _ := json.Marshal(driverNoticeOf(hostSystem{Adapters: []systemAdapter{adapterOf("AMD Radeon", "Advanced Micro Devices, Inc.", "31.0.21001.45002")}}, ""))
	if string(body) != `{"nvidiaDriverOld":null}` {
		t.Errorf("no NVIDIA = %s", body)
	}
}

func ptr(b bool) *bool { return &b }

func fmtBool(b *bool) string {
	if b == nil {
		return "null"
	}
	if *b {
		return "true"
	}
	return "false"
}

func mustRead(t *testing.T, path string) []byte {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return b
}
