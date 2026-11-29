// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapexport

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"github.com/JGtm/halo-infinite-map-images/himap"
)

func TestStructuresNommeesModuleScenario(t *testing.T) {
	dir := t.TempDir()
	geo := filepath.Join(dir, "geometrie.module")
	carte := filepath.Join(dir, "carte.module")
	for _, tc := range []struct {
		opts    OptionsMonde
		attendu string
	}{
		{OptionsMonde{OptionsCuisson: himap.OptionsCuisson{CheminModule: geo}, CheminModuleCarte: carte}, carte},
		{OptionsMonde{OptionsCuisson: himap.OptionsCuisson{CheminModule: geo}}, geo},
	} {
		_, err := structuresNommees(context.Background(), tc.opts)
		if err == nil || !strings.Contains(err.Error(), tc.attendu) {
			t.Fatalf("module attendu %s, erreur %v", tc.attendu, err)
		}
	}
}
