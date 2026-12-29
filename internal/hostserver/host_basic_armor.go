// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package hostserver

import (
	"encoding/json"
	"hash/fnv"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/armor"
)

// reasonNotDressed is the reason a player wears the default armor when the host does not dress
// them and the library holds no basic armor to give them.
const reasonNotDressed armor.Reason = "not_dressed"

// basicCores are the cores the basic armors are drawn from, in a fixed order (a player's basic
// is an index into the cores the library holds, in this order). A basic is a core's own base
// regions, with no piece, coating, visor or emblem on top: every piece of it is a piece of the
// shared library that any match already needs, so a session loads the set once. The team color
// reaches a painted armor through the outline only, exactly as for a real armor.
var basicCores = []string{
	"e7232c0b",
	"53dae95d",
	"491f3f7f",
	"101f4ba9",
	"18f393d2",
}

// withBasicArmor answers the players route with a basic armor for every player the host does
// not dress. `dresses` says whether an xuid wears their real armor and real weapon coatings;
// nil keeps every player as the route served them. A player the route already put on the
// default armor (a bot, an unreadable customization) is left as is. A stranger gets one of the
// basics, the same for the same xuid, and no weapon coatings (the weapons keep the default
// coating). When the library holds no basic, a stranger wears the default armor. Every other
// request goes to `next` untouched.
func withBasicArmor(piecesDir func() string, dresses func(xuid string) bool, next http.Handler) http.Handler {
	if dresses == nil {
		return next
	}
	basics := &basicLibrary{dir: piecesDir}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/matches/{id}/spartans", func(w http.ResponseWriter, r *http.Request) {
		rec := &bufferedResponse{header: http.Header{}, status: http.StatusOK}
		next.ServeHTTP(rec, r)
		body := rec.body.Bytes()
		if rec.status == http.StatusOK {
			var spartans armor.Spartans
			if json.Unmarshal(body, &spartans) == nil {
				set := basics.manifests()
				for i, p := range spartans.Players {
					spartans.Players[i] = basicOf(p, dresses, set)
				}
				if out, err := json.Marshal(spartans); err == nil {
					body = append(out, '\n')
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

// basicOf is player p as the host serves them: unchanged when they wear their real armor or
// the default one, else dressed in their basic.
func basicOf(p armor.Spartan, dresses func(string) bool, basics []armor.Manifest) armor.Spartan {
	if p.Status != armor.StatusArmor || p.XUID == "" || dresses(p.XUID) {
		return p
	}
	if len(basics) == 0 {
		return armor.Spartan{XUID: p.XUID, Status: armor.StatusDefault, Reason: reasonNotDressed}
	}
	h := fnv.New32a()
	_, _ = h.Write([]byte(p.XUID))
	m := basics[int(h.Sum32()%uint32(len(basics)))]
	return armor.Spartan{XUID: p.XUID, Status: armor.StatusArmor, Manifest: &m}
}

// basicLibrary reads the basic manifests from the piece library's index, again whenever the
// index file changes (the library is rebuilt) or the folder that serves it moves, and not otherwise.
type basicLibrary struct {
	// dir is the pieces folder served now, resolved at each read.
	dir func() string

	mu    sync.Mutex
	stamp libraryStamp
	set   []armor.Manifest
}

type libraryStamp struct {
	path string
	mod  time.Time
	size int64
}

// manifests returns the basics the library holds, in the order of basicCores; empty when the
// index is missing or unreadable.
func (b *basicLibrary) manifests() []armor.Manifest {
	index := filepath.Join(b.dir(), "index.json")
	info, err := os.Stat(index)
	b.mu.Lock()
	defer b.mu.Unlock()
	if err != nil {
		b.stamp, b.set = libraryStamp{}, nil
		return nil
	}
	stamp := libraryStamp{path: index, mod: info.ModTime(), size: info.Size()}
	if stamp == b.stamp {
		return b.set
	}
	b.stamp, b.set = stamp, basicsOf(index)
	return b.set
}

// basicsOf builds one manifest per basic core the index at `path` holds as a read theme.
func basicsOf(path string) []armor.Manifest {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var ix struct {
		Themes []struct {
			Name        string `json:"name"`
			Permutation string `json:"permutation"`
			Read        bool   `json:"read"`
			BaseRegions []struct {
				Region      string `json:"region"`
				Permutation string `json:"permutation"`
			} `json:"base_regions"`
		} `json:"themes"`
	}
	if json.Unmarshal(raw, &ix) != nil {
		return nil
	}
	var out []armor.Manifest
	for _, core := range basicCores {
		for _, t := range ix.Themes {
			if t.Permutation != core || !t.Read || len(t.BaseRegions) == 0 {
				continue
			}
			m := armor.Manifest{
				CoreID: "basic-" + core, ThemeID: t.Name, VariantID: signedKey(core), ConfigHash: "basic-" + core,
				Regions: make([]armor.Region, 0, len(t.BaseRegions)), Attachments: []armor.Attachment{}, Emblems: []armor.Emblem{},
			}
			for _, r := range t.BaseRegions {
				m.Regions = append(m.Regions, armor.Region{
					Region: signedKey(r.Region), Permutation: signedKey(r.Permutation),
					RegionKey: r.Region, PermutationKey: r.Permutation, Source: "theme",
				})
			}
			out = append(out, m)
			break
		}
	}
	return out
}

// signedKey is the signed 32-bit identifier whose unsigned hexadecimal form is `key`; 0 for
// a key that is not eight hexadecimal digits.
func signedKey(key string) int32 {
	n, err := strconv.ParseUint(key, 16, 32)
	if err != nil {
		return 0
	}
	return int32(uint32(n))
}
