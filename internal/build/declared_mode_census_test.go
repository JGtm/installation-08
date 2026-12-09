// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package build

// The declared-mode census over every cached film: what the match declares (its
// GameVariantCategory, its film's variant options) against every mode detector the decoder used
// before (the name keyword scan, the VIP token, the hill keyword, the three flag signals of the
// cached document). Opt-in: IT3D_MODE_CENSUS_DATA names a data folder holding matches/<id>/.

import (
	"compress/gzip"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/decfilm"
	"github.com/llampwall/infinite-theater-3d/internal/store"
)

// censusNameWords and censusHill reproduce the retired hill keyword gate (resolve.go before
// the declared mode), so the census can say where it disagreed.
var censusNameWords = regexp.MustCompile(`[^a-z0-9]+`)

func censusHill(variant string) bool {
	name := " " + censusNameWords.ReplaceAllString(strings.ToLower(variant), " ") + " "
	return strings.Contains(name, " king of the hill ") || strings.Contains(name, " koth ")
}

type censusFlagCoverage struct {
	FlagFilm bool `json:"flagFilm"`
	Bursts   int  `json:"bursts"`
	Captures int  `json:"captures"`
	Steals   int  `json:"steals"`
	Carries  int  `json:"carries"`
}

func censusCachedFlag(path string) (censusFlagCoverage, bool) {
	f, err := os.Open(path) //nolint:gosec // test data path
	if err != nil {
		return censusFlagCoverage{}, false
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return censusFlagCoverage{}, false
	}
	var doc struct {
		Coverage struct {
			FlagCarries *censusFlagCoverage `json:"flagCarries"`
		} `json:"coverage"`
	}
	if json.NewDecoder(gz).Decode(&doc) != nil || doc.Coverage.FlagCarries == nil {
		return censusFlagCoverage{}, false
	}
	return *doc.Coverage.FlagCarries, true
}

func TestDeclaredModeCensus(t *testing.T) {
	data := os.Getenv("IT3D_MODE_CENSUS_DATA")
	if data == "" {
		t.Skip("IT3D_MODE_CENSUS_DATA not set")
	}
	dirs, err := os.ReadDir(storedMatchesDir(t, data))
	if err != nil {
		t.Fatal(err)
	}
	var mismatches []string
	films := 0
	byMode := map[string]int{}
	for _, d := range dirs {
		dir := filepath.Join(storedMatchesDir(t, data), d.Name())
		statsPath := filepath.Join(dir, "stats.json")
		chunks := filepath.Join(dir, "chunks")
		if _, err := os.Stat(filepath.Join(chunks, "chunk_00.bin")); err != nil {
			continue
		}
		films++
		id := d.Name()[:8]
		m := StoredDeclaredMode(statsPath, chunks)
		s, _ := loadStats(t.Context(), Input{StatsPath: statsPath})
		byMode[m.Mode]++
		nameFamily := decfilm.ObjectiveTypeOf(s.GameVariantName)
		vipToken := strings.Contains(strings.ToLower(s.GameVariantName), "vip")
		flag, cached := censusCachedFlag(filepath.Join(dir, "replay.json.gz"))
		signals := flag.Bursts > 0 && flag.Captures > 0 && flag.Captures <= flag.Bursts && flag.Steals > 0
		t.Logf("%s cat=%-2d variant=%-11q declared=%-11q (%s) name=%q nameFamily=%q cachedFlagFilm=%v signals(b%d c%d s%d)=%v carries=%d",
			id, m.Category, m.VariantMode, m.Mode, m.Source, s.GameVariantName, nameFamily,
			flag.FlagFilm, flag.Bursts, flag.Captures, flag.Steals, signals, flag.Carries)
		if m.Mode == "" || m.Conflict {
			t.Errorf("%s: declared mode %+v (undeclared or category/variant conflict)", id, m)
		}
		add := func(detector, said, declared string) {
			mismatches = append(mismatches, fmt.Sprintf("%s %-24s said %-8q declared %-8q (name %q, category %d)",
				id, detector, said, declared, s.GameVariantName, m.Category))
		}
		if nameFamily != m.Family {
			add("name keyword", nameFamily, m.Family)
		}
		if vipToken != (m.Family == decfilm.ObjectiveTypeVip) {
			add("VIP token", fmt.Sprint(vipToken), m.Family)
		}
		if censusHill(s.GameVariantName) != (m.Family == decfilm.ObjectiveTypeHill) {
			add("hill keyword", fmt.Sprint(censusHill(s.GameVariantName)), m.Family)
		}
		ctf := m.Family == decfilm.ObjectiveTypeFlag
		if cached && signals != ctf {
			add("three flag signals", fmt.Sprint(signals), m.Family)
		}
		if cached && flag.FlagFilm != ctf {
			add("cached doc flagFilm", fmt.Sprint(flag.FlagFilm), m.Family)
		}
		if !cached {
			add("cached doc", "no flag coverage", m.Family)
		}
	}
	modes := make([]string, 0, len(byMode))
	for k, v := range byMode {
		modes = append(modes, fmt.Sprintf("%s=%d", k, v))
	}
	sort.Strings(modes)
	t.Logf("%d films; declared modes: %s", films, strings.Join(modes, " "))
	t.Logf("%d disagreements of the retired detectors with the declared mode:", len(mismatches))
	for _, line := range mismatches {
		t.Log("  " + line)
	}
}

// storedMatchesDir is the match store of the data folder data: IT3D_MATCHES_DIR when set,
// else data\matches (store.ResolveMatchesDir, the app's own resolution).
func storedMatchesDir(t *testing.T, data string) string {
	t.Helper()
	dir, err := store.ResolveMatchesDir("", data)
	if err != nil {
		t.Fatal(err)
	}
	return dir
}