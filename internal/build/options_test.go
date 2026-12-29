// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package build

import (
	"context"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/decfilm"
)

// TestBuildOptionsAsksBodyVelocities: the decoder writes tracks[].fullRate.velT/vx/vy/vz only on
// request, and the scene moves the bodies with them.
func TestBuildOptionsAsksBodyVelocities(t *testing.T) {
	opts, _ := buildOptions(context.Background(), "match", &decfilm.Film{}, nil, nil, Input{}, decfilm.MapQuantEntry{})
	if !opts.VitessesDesCorps {
		t.Fatal("the decoder is not asked for the body velocities")
	}
}
