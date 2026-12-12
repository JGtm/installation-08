// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package hostserver

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
)

func variantStateOf(t *testing.T, h http.Handler, id, query string) map[string]any {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/api/matches/"+id+"/variant/state"+query, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestVariantStateGivesTheSharedFileIdentity(t *testing.T) {
	x, root := storeHost(t)
	register(t, root, storeMatchA, "moda", "mvar-a")
	register(t, root, storeMatchC, "moda", "mvar-a")
	inner := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"state": "ready"})
	})
	h := x.h.withVariantIdentity(inner)

	if _, has := variantStateOf(t, h, storeMatchA, "")["identity"]; has {
		t.Fatal("identity given while the shared file does not exist")
	}
	shared := sharedOf(root, storeMatchA, meshjobs.QualityStandard)
	writeBytes(t, shared, 10)
	want := strings.TrimSuffix(filepath.Base(shared), ".glb")
	a := variantStateOf(t, h, storeMatchA, "")
	c := variantStateOf(t, h, storeMatchC, "")
	if a["identity"] != want || c["identity"] != want || want == "" {
		t.Fatalf("identities %v and %v, want %q for both", a["identity"], c["identity"], want)
	}
	if a["state"] != "ready" {
		t.Errorf("the inner answer was lost: %v", a)
	}
	// The high-quality layer is another file, not built: no identity.
	if _, has := variantStateOf(t, h, storeMatchA, "?quality=high")["identity"]; has {
		t.Error("identity given for a quality whose shared file does not exist")
	}
}
