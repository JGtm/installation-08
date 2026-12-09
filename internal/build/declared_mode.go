// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package build

// declared_mode.go — the mode a match declares (decfilm.DeclaredModeOf) and the rules its film's
// own game variant declares (decfilm.DeclaredMatchInfo): the one input of every mode decision in
// Installation 08 (the decoder's carrier layers, the hill score bar, the score target, the served
// objective catalog, the map's mode filters, the context's clock, timeline and round rules, the
// random starts). Never a keyword of the variant's display name, never a pattern of film events.

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"

	"github.com/JGtm/halo-infinite-film-decoder/decfilm"
)

// Declaration is what a stored match declares: its mode, and its film variant's rules.
type Declaration struct {
	Mode decfilm.DeclaredMode
	// Info is the film variant's match information; InfoRead is false when chunk 0 does not
	// read (every Info field is then absent).
	Info     decfilm.InfosDeMatch
	InfoRead bool
}

// ScoreToWin is the variant's declared score to win; false when the film does not declare one.
func (d Declaration) ScoreToWin() (int, bool) {
	if !d.InfoRead || d.Info.ScoreDeVictoire == nil || *d.Info.ScoreDeVictoire <= 0 {
		return 0, false
	}
	return int(*d.Info.ScoreDeVictoire), true
}

// RoundSeconds is the variant's declared round time limit and its overtime (0 when none);
// false when the film declares no time limit.
func (d Declaration) RoundSeconds() (limit, overtime int, ok bool) {
	if !d.InfoRead || d.Info.DureeSecondes == nil || *d.Info.DureeSecondes <= 0 {
		return 0, 0, false
	}
	if d.Info.ProlongationSecondes != nil && *d.Info.ProlongationSecondes > 0 {
		overtime = int(*d.Info.ProlongationSecondes)
	}
	return int(*d.Info.DureeSecondes), overtime, true
}

// RandomStarts says whether the variant draws its starting loadout at random; false, false when
// the film declares no loadout.
func (d Declaration) RandomStarts() (random, ok bool) {
	if !d.InfoRead || d.Info.Dotation == nil {
		return false, false
	}
	return d.Info.Dotation.Aleatoire, true
}

// declaredMode reads the mode of the film being built and logs where it came from.
func declaredMode(ctx context.Context, matchID string, category int, chunk0 []byte) decfilm.DeclaredMode {
	m := decfilm.DeclaredModeOf(category, chunk0)
	level := slog.LevelInfo
	if m.Conflict || m.Source == "undeclared" {
		level = slog.LevelWarn
	}
	slog.Log(ctx, level, "declared mode", "match_id", matchID, "mode", m.Mode, "family", m.Family,
		"source", m.Source, "category", m.Category, "variantMode", m.VariantMode, "conflict", m.Conflict)
	return m
}

// StoredDeclaration reads what a stored match declares: the category from stats.json (else the
// stats-full.json beside it), the film variant from chunks/chunk_00.bin. A missing file leaves
// the other declaration to decide; both missing is "undeclared".
func StoredDeclaration(statsPath, chunkDir string) Declaration {
	return declarationOf(StoredCategory(statsPath), chunkDir)
}

// StoredDeclaredMode is StoredDeclaration's mode.
func StoredDeclaredMode(statsPath, chunkDir string) decfilm.DeclaredMode {
	return StoredDeclaration(statsPath, chunkDir).Mode
}

// StoredCategory is a stored match's GameVariantCategory (stats.json, else stats-full.json
// beside it); 0 when neither says.
func StoredCategory(statsPath string) int {
	if statsPath == "" {
		return 0
	}
	if _, err := os.Stat(statsPath); err == nil {
		if s, ok := loadStats(context.Background(), Input{StatsPath: statsPath}); ok {
			return s.GameVariantCategory
		}
	}
	return fullStatsCategory(filepath.Join(filepath.Dir(statsPath), "stats-full.json"))
}

func declarationOf(category int, chunkDir string) Declaration {
	var chunk0 []byte
	if chunkDir != "" {
		chunk0, _ = os.ReadFile(filepath.Join(chunkDir, "chunk_00.bin")) //nolint:gosec // store path
	}
	d := Declaration{Mode: decfilm.DeclaredModeOf(category, chunk0)}
	d.Info, d.InfoRead = decfilm.DeclaredMatchInfo(chunk0)
	return d
}
