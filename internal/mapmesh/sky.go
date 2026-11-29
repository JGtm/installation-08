// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapmesh

import (
	"context"
	"log/slog"

	"github.com/llampwall/infinite-theater-3d/internal/mapexport"
)

// skyOf reads the sky named by the scenario, when it is readable.
func skyOf(ctx context.Context, gameRoot string, t Target, m *mapexport.MaillageMonde) *mapexport.Ciel {
	src, err := mapexport.SourcesLumiereDe(t.MapModule, t.Module, m.BSP)
	var sky *mapexport.Ciel
	if err == nil {
		sky, err = mapexport.LitCiel(src, gameRoot, t.MapModule)
	}
	if err != nil {
		slog.WarnContext(ctx, "sky unreadable", "map", t.Key, "err", err)
	}
	return sky
}
