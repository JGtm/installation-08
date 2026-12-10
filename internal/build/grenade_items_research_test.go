// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build research

package build

// grenade_items_research_test.go: a measuring instrument for the dispenser grenades' detonations
// (the decoder's grenade_items.go). For one film decoded with the app's own options, it lists every
// genre-5 detonation that stands within 3 m of a dispenser grenade, with that grenade's life, so a
// shot dispenser grenade the decoder leaves unlinked shows why (place, packet, deletion). Read-only,
// ONE film per process.
//
// GUARD: GRENADE_FILM (the match's chunk folder).

import (
	"context"
	"math"
	"os"
	"strconv"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/replay"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

func atof(s string) float64 {
	f, _ := strconv.ParseFloat(s, 64)
	return f
}

func TestGrenadeItemDetonationsResearch(t *testing.T) {
	dir := os.Getenv("GRENADE_FILM")
	if dir == "" {
		t.Skip("GRENADE_FILM absent: instrument skipped")
	}
	ctx := context.Background()
	in := Input{ChunkDir: dir}
	entry, err := resolveMapEntry(in)
	if err != nil {
		t.Fatalf("map: %v", err)
	}
	matchID := resolveMatchID(in)
	film, _ := loadFilm(ctx, in, matchID)
	if film == nil {
		t.Fatal("film unreadable")
	}
	deaths := scanDeaths(ctx, matchID, film)
	killsource := decodeKills(ctx, matchID, film, entry)
	opts, _ := buildOptions(ctx, matchID, film, deaths, killsource, in, entry)
	var detos []types.ProjectileDetonation
	var reads []types.CarriedEquipmentRead
	opts.Observe = func(step string, v any) {
		switch step {
		case "detonations":
			detos, _ = v.([]types.ProjectileDetonation)
		case "carriedEquipment":
			reads, _ = v.([]types.CarriedEquipmentRead)
		}
	}
	doc, err := replay.BuildFromFilm(ctx, matchID, in.TitleSlug, film, opts)
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	for i, g := range doc.GrenadeItems {
		if g.Deto != nil {
			t.Logf("shot: grenadeItem/%d %s holder %d t1 %d deto %+v", i, g.Family, g.Holder, *g.T1, *g.Deto)
		}
	}
	// Each dispenser's grenade objects on the film clock: created and deleted, in microseconds.
	type life struct {
		holder     uint32
		newUS, del uint64
	}
	at := map[uint32][3]float32{}
	for _, g := range doc.GrenadeItems {
		at[g.Holder] = [3]float32{g.X, g.Y, g.Z}
	}
	lives := map[types.LifeKey]*life{}
	for _, r := range reads {
		if _, ok := at[r.Carrier]; ok && r.Kind == types.CarriedNew {
			lives[r.Object] = &life{holder: r.Carrier, newUS: r.TimestampUS}
		}
		if l := lives[r.Object]; l != nil && r.Kind == types.CarriedDel && l.del == 0 {
			l.del = r.TimestampUS
		}
	}
	for _, d := range detos {
		if d.Genre != 5 || !d.HasPosition {
			continue
		}
		for k, l := range lives {
			p := at[l.holder]
			h := math.Hypot(float64(d.X-p[0]), float64(d.Y-p[1]))
			if h > 1 || l.newUS > d.TimestampUS || (l.del != 0 && l.del+2_000_000 < d.TimestampUS) {
				continue
			}
			t.Logf("near: deto us=%d proj=%v (%.2f,%.2f,%.2f) | grenade %v holder %d (%.2f,%.2f,%.2f) h=%.2f dz=%.2f deletion-deto=%.0f ms",
				d.TimestampUS, d.Projectile, d.X, d.Y, d.Z, k, l.holder, p[0], p[1], p[2], h, d.Z-p[2],
				(float64(l.del)-float64(d.TimestampUS))/1000)
		}
	}
	var origin uint64
	if doc.OriginMs != nil {
		origin = uint64(*doc.OriginMs) * 1000
	}
	step := float64(doc.FrameIntervalMS) * 1000
	t.Logf("map %s frameIntervalMs %d items %d detonations %d coverage %+v", entry.Module, doc.FrameIntervalMS,
		len(doc.GrenadeItems), len(detos), doc.Coverage.GrenadeItems)
	for _, d := range detos {
		frame := (float64(d.TimestampUS) - float64(origin)) / step
		if lo, hi := os.Getenv("GRENADE_FROM"), os.Getenv("GRENADE_TO"); lo != "" && hi != "" {
			if f0, f1 := atof(lo), atof(hi); frame >= f0 && frame <= f1 {
				t.Logf("window: genre %d frame=%.1f proj=%v/%v pos=%v (%.2f,%.2f,%.2f)", d.Genre, frame, d.Projectile,
					d.HasProjectile, d.HasPosition, d.X, d.Y, d.Z)
			}
		}
		if d.Genre != 5 || !d.HasPosition {
			continue
		}
		for _, g := range doc.GrenadeItems {
			h := math.Hypot(float64(d.X-g.X), float64(d.Y-g.Y))
			t1 := -1
			if g.T1 != nil {
				t1 = *g.T1
			}
			if h > 3 || float64(g.T0) > frame+1 || (t1 >= 0 && float64(t1) < frame-30) {
				continue
			}
			t.Logf("deto frame=%.1f proj=%v/%v at (%.2f,%.2f,%.2f) | item t0=%d t1=%d (%.2f,%.2f,%.2f) %s holder %d h=%.2f dz=%.2f linked=%v",
				frame, d.Projectile, d.HasProjectile, d.X, d.Y, d.Z, g.T0, t1, g.X, g.Y, g.Z, g.Family, g.Holder,
				h, d.Z-g.Z, g.Deto != nil)
		}
	}
}
