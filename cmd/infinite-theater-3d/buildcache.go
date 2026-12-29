// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"context"
	"log/slog"

	"github.com/llampwall/infinite-theater-3d/internal/texcompress"
)

// commandEncodeCache gives a build command the encode cache the server's builds use, in the data
// folder of IT3D_DATA_DIR or the default one. done waits for the folder's trim, since the process
// ends right after. Without a data folder the command builds without a cache.
func commandEncodeCache(ctx context.Context) (_ context.Context, done func()) {
	dataDir, err := dataDirFor("")
	if err != nil {
		slog.WarnContext(ctx, "build without the texture encode cache", "err", err)
		return ctx, func() {}
	}
	ctx, release := texcompress.UseEncodeCache(ctx, dataDir)
	return ctx, func() {
		release()
		texcompress.WaitEncodeCacheTrim()
	}
}
