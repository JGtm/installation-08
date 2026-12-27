// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

// charms_backfill.go — caches the weapon charm files stored matches name but never fetched.
//
// A match fetched since the charms landed caches its players' charm files with the match
// (fetchWeaponDefinitions). A match stored before that names a WeaponCharmPath in its
// customization with no file under <data>\gamecms, so the spartans route serves no charm_key
// and the weapons build (storedCharms) builds no charm GLB for it. The start of an app whose weapon
// library is due fetches those files through the same GameCMS call as the fetch, beside the builds that
// come before it, and the weapons build waits for the rest of them: its scan sees them, and the spartans
// route serves their charm_key from then on.

import (
	"context"
	"log/slog"
	"os"
	"sync"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/haloapi"
	"github.com/llampwall/infinite-theater-3d/internal/store"
	"github.com/llampwall/infinite-theater-3d/internal/weapons"
)

// charmsBackfillClient is the Halo API client the backfill fetches with; an error (signed out,
// offline) skips the backfill quietly and the build runs without those charms. Tests replace it.
var charmsBackfillClient = func(ctx context.Context, root *store.Root) (*haloapi.Client, error) {
	api, _, err := apiClient(ctx, root.Dir())
	return api, err
}

// charmsBackfillTimeout bounds one backfill, so a slow service delays the weapons build by
// at most that.
const charmsBackfillTimeout = 30 * time.Second

// charmsBackfillRun is held by the one backfill under way: the weapons build waits for the startup's.
var charmsBackfillRun sync.Mutex

// charmsBackfillTried holds the charm files the backfill asked for in this process (fetched,
// absent or failed): each is asked at most once per run.
var charmsBackfillTried = struct {
	sync.Mutex
	paths map[string]bool
}{paths: map[string]bool{}}

// backfillCharms caches every charm file the stored matches name but the GameCMS cache lacks,
// and returns how many it wrote. Nothing is asked when none is missing; a failure logs and
// leaves that charm out, as before.
func backfillCharms(ctx context.Context, root *store.Root) int {
	charmsBackfillRun.Lock()
	defer charmsBackfillRun.Unlock()
	var missing []string
	charmsBackfillTried.Lock()
	for _, p := range weapons.StoredCharmPaths(root.Dir()) {
		if charmsBackfillTried.paths[p] {
			continue
		}
		if _, err := os.Stat(gamecmsPath(root, p)); err == nil {
			continue
		}
		charmsBackfillTried.paths[p] = true
		missing = append(missing, p)
	}
	charmsBackfillTried.Unlock()
	if len(missing) == 0 {
		return 0
	}
	ctx, cancel := context.WithTimeout(ctx, charmsBackfillTimeout)
	defer cancel()
	api, err := charmsBackfillClient(ctx, root)
	if err != nil || api == nil {
		slog.Info("weapon charms backfill skipped: no Halo API client", "missing", len(missing), "err", err)
		return 0
	}
	wrote := 0
	for _, p := range missing {
		if ctx.Err() != nil {
			break
		}
		cacheDefinition(ctx, root, api, "weapon charm", p)
		if _, err := os.Stat(gamecmsPath(root, p)); err == nil {
			wrote++
		}
	}
	slog.Info("weapon charms backfilled", "missing", len(missing), "written", wrote)
	return wrote
}
