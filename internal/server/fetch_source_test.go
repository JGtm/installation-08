// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package server

import (
	"context"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/haloapi"
	"github.com/llampwall/infinite-theater-3d/internal/store"
)

// The app's own Halo client satisfies the source interface without an adapter.
var _ ArtifactSource = (*haloapi.Client)(nil)

// fourMethodSource is a match-data source that has only the four reads the interface names: no
// mode or map naming, no context metadata. It records what it was asked.
type fourMethodSource struct {
	mu    sync.Mutex
	calls []string
}

func (s *fourMethodSource) record(call string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.calls = append(s.calls, call)
}

func (s *fourMethodSource) Stats(_ context.Context, id string) ([]byte, error) {
	s.record("stats " + id)
	return []byte(`{"MatchInfo":{"MapVariant":{"AssetId":"map","VersionId":"ver"},"UgcGameVariant":{"PublicName":"Slayer"}},"Players":[{"PlayerId":"xuid(123)","LastTeamId":1}]}`), nil
}

func (s *fourMethodSource) Mvar(_ context.Context, id, version string) ([]byte, error) {
	s.record("mvar " + id + " " + version)
	return []byte("map-data"), nil
}

func (s *fourMethodSource) Customization(_ context.Context, xuid string) ([]byte, error) {
	s.record("customization " + xuid)
	return []byte(`{"ArmorCores":{"ArmorCores":[{"CoreId":"core","CorePath":"core.json","IsEquipped":true,"Themes":[{"IsEquipped":true,"ThemePath":"infinite/customization/armor/cores/core/theme.json"}]}]},"SpartanBody":{"BodyType":"Medium"}}`), nil
}

func (s *fourMethodSource) ProgressionFile(_ context.Context, path string) ([]byte, error) {
	s.record("file " + path)
	return []byte(`{"CommonData":{"Id":"theme","Type":"ArmorTheme"},"TagId":1234}`), nil
}

// TestFetchArtifactsFromAFourMethodSource: a source with only the four reads stores the match
// folder's data files (stats, map variant, customization) and the equipped definitions in the
// shared cache; nothing else is asked of it.
func TestFetchArtifactsFromAFourMethodSource(t *testing.T) {
	root, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	src := &fourMethodSource{}
	if err = fetchArtifacts(context.Background(), root, src, "abc"); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"stats.json", "stats-full.json", "map.mvar", "customization/123.json"} {
		if _, err = os.Stat(filepath.Join(root.MatchesDir(), "abc", name)); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
	def := gamecmsPath(root, "infinite/customization/armor/cores/core/theme.json")
	if _, err = os.Stat(def); err != nil {
		t.Errorf("armor definition not cached: %v", err)
	}
	want := []string{
		"stats abc",
		"mvar map ver",
		"customization 123",
		"file infinite/customization/armor/cores/core/theme.json",
	}
	if len(src.calls) != len(want) {
		t.Fatalf("calls = %v, want %v", src.calls, want)
	}
	for i := range want {
		if src.calls[i] != want[i] {
			t.Fatalf("calls = %v, want %v", src.calls, want)
		}
	}
}
