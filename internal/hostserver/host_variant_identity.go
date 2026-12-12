// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package hostserver

import (
	"bytes"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
)

// withVariantIdentity answers the variant layer's state route with one more field, `identity`: the
// name (no folder, no extension) of the shared file that holds the layer. Two matches whose layers
// are the same file report the same identity, so a host page can keep one decoded copy for both.
// The field is absent while the shared file does not exist (the layer is built, or still legacy
// per-match, or not yet built): the page then keys the layer by its address. Every other request
// goes to `next` untouched.
func (h serverHandlers) withVariantIdentity(next http.Handler) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/matches/{id}/variant/state", func(w http.ResponseWriter, r *http.Request) {
		rec := &bufferedResponse{header: http.Header{}, status: http.StatusOK}
		next.ServeHTTP(rec, r)
		body := rec.body.Bytes()
		if rec.status == http.StatusOK {
			if quality, ok := meshjobs.ParseQuality(r.URL.Query().Get("quality")); ok {
				if identity := variantLayerIdentity(h, r.PathValue("id"), quality); identity != "" {
					var state map[string]any
					if json.Unmarshal(body, &state) == nil {
						state["identity"] = identity
						if out, err := json.Marshal(state); err == nil {
							body = append(out, '\n')
						}
					}
				}
			}
		}
		for k, v := range rec.header {
			w.Header()[k] = v
		}
		w.Header().Del("Content-Length")
		w.WriteHeader(rec.status)
		_, _ = w.Write(body)
	})
	mux.Handle("/", next)
	return mux
}

// variantLayerIdentity is the shared layer file's name without folder or extension, or "" when the
// match has no shared layer file for `quality` yet.
func variantLayerIdentity(h serverHandlers, id string, quality meshjobs.Quality) string {
	shared := variantSharedGLB(h.root, id, quality)
	if shared == "" {
		return ""
	}
	if info, err := os.Stat(shared); err != nil || info.IsDir() {
		return ""
	}
	base := filepath.Base(shared)
	return strings.TrimSuffix(base, filepath.Ext(base))
}

// bufferedResponse holds a handler's answer so it can be completed before it is sent.
type bufferedResponse struct {
	header http.Header
	status int
	body   bytes.Buffer
}

func (b *bufferedResponse) Header() http.Header         { return b.header }
func (b *bufferedResponse) WriteHeader(status int)       { b.status = status }
func (b *bufferedResponse) Write(p []byte) (int, error) { return b.body.Write(p) }
