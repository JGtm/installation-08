// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weapons

// passes.go is what a library build does once its weapon models are written: the other models
// (grenades, equipment, the Spartan body, thrown devices, charms, projectiles), the index fields read
// from the tags and the coatings. Within a round none waits for another, so a round runs on the
// build's worker pool; the second one reads what the first one wrote.

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"slices"
	"sync"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/parallel"
	"github.com/llampwall/infinite-theater-3d/internal/refdata"
	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
	"github.com/llampwall/infinite-theater-3d/third_party/map-images/library"
)

// The bar's shares, by their time in a first start: the weapon models end at progressWeapons, the first
// round at progressFirst.
const (
	progressWeapons = 0.3
	progressFirst   = 0.8
)

// pass is one of the build's jobs: run fills its own fields of the index and counts the models it
// writes into res, its own.
type pass struct {
	name string
	run  func(ctx context.Context, res *Result) error
}

// add counts o's models in r.
func (r *Result) add(o Result) {
	r.Built += o.Built
	r.Skipped += o.Skipped
	r.Coatings += o.Coatings
	r.Bytes += o.Bytes
}

// wrote counts one model of n bytes.
func (r *Result) wrote(n int64) {
	r.Built++
	r.Bytes += n
}

// libraryBuild is one build's inputs and its index, shared by its passes.
type libraryBuild struct {
	modelWriter
	gameRoot, module, dataDir string
	paths                     []string      // the modules the map module's search path covers
	gm                        *library.Game // The Library's readers over them
	announce                  func(string)  // told each pass's name as it starts
	idx                       *Index

	mu sync.Mutex // the index's maps that several passes write to
}

// run runs both rounds; every file of theirs is on disk when it returns.
func (b *libraryBuild) run(ctx context.Context, files *effectFiles, res *Result) error {
	first, families, err := b.firstPasses(ctx)
	if err != nil {
		return err
	}
	if err := b.round(meshjobs.WithProgressRange(ctx, progressWeapons, progressFirst), "Effects and gear", first, res); err != nil {
		return err
	}
	b.idx.Equipment = families(ctx)
	if err := b.round(meshjobs.WithProgressRange(ctx, progressFirst, 1), "Projectiles and coatings", b.secondPasses(), res); err != nil {
		return err
	}
	return files.wait()
}

// round runs passes, reporting them as "what done / total" (their own reports stay unheard), and adds
// their models to res.
func (b *libraryBuild) round(ctx context.Context, what string, passes []pass, res *Result) error {
	built := make([]Result, len(passes))
	err := parallel.Run(meshjobs.WithoutProgress(ctx), parallel.Sequence(len(passes)), parallel.WorkersFor(ctx), meshjobs.Counted(ctx, what, len(passes)),
		func(ctx context.Context, i int) error {
			start := time.Now()
			b.announce(passes[i].name)
			if err := passes[i].run(ctx, &built[i]); err != nil {
				return fmt.Errorf("%s: %w", passes[i].name, err)
			}
			slog.InfoContext(ctx, "weapons library step", "step", passes[i].name, "seconds", time.Since(start).Seconds())
			return nil
		})
	for _, o := range built {
		res.add(o)
	}
	return err
}

// firstPasses is the round that needs nothing of the index but its weapon keys, the longest first;
// families then answers the index's equipment table.
func (b *libraryBuild) firstPasses(ctx context.Context) (passes []pass, families func(context.Context) map[string]string, err error) {
	a, root, module, dir, idx, keys := b.a, b.gameRoot, b.module, b.dir, b.idx, b.idx.WeapKeys
	grenades, err := b.grenadePasses()
	if err != nil {
		return nil, nil, err
	}
	labels := refdata.Labels()
	equipment, families := equipmentPasses(b.modelWriter, planEquipment(labels.EquipmentFamilies, labels.DeployedEquipment))
	passes = []pass{
		{"weapon shot effects", func(ctx context.Context, _ *Result) (err error) {
			idx.ShotEffects, err = readShotEffects(ctx, a, root, module, dir, keys)
			return err
		}},
		{"weapon idle effects", func(ctx context.Context, _ *Result) (err error) {
			idx.IdleEffects, err = readIdleEffects(ctx, a, root, module, dir, keys)
			return err
		}},
	}
	passes = append(passes, b.deployedPasses()...)
	passes = append(passes, grenades...)
	passes = append(passes,
		pass{"spartan body", func(ctx context.Context, res *Result) error {
			n, err := buildSpartanModel(ctx, root, module, dir)
			if err != nil {
				return err
			}
			res.wrote(n)
			return nil
		}},
		pass{"shroud screen", func(ctx context.Context, _ *Result) (err error) {
			idx.Shroud, err = readShroud(ctx, a, root, module, dir)
			return err
		}},
		pass{"shield events", func(ctx context.Context, _ *Result) (err error) {
			idx.ShieldEvents, err = readShieldEvents(ctx, a, root, module, dir)
			return err
		}},
		pass{"drop wall", func(ctx context.Context, res *Result) (err error) {
			idx.DropWall, err = readDropWall(ctx, a, root, module, dir, res)
			return err
		}},
		pass{"pad glows", func(ctx context.Context, _ *Result) error {
			idx.PadGlows = readPadGlows(ctx, a, root, module, dir)
			return nil
		}},
		pass{"left hand's IK", func(ctx context.Context, _ *Result) error {
			idx.HandIK = readHandIK(ctx, a, keys)
			return nil
		}},
		pass{"team banners", func(ctx context.Context, _ *Result) (err error) {
			idx.Banners, err = readBanners(ctx, a, root, module, dir, keys)
			return err
		}},
		pass{"red reticle ranges", func(ctx context.Context, _ *Result) (err error) {
			idx.ReticleRanges, err = readReticleRanges(ctx, root, module, keys)
			return err
		}},
		pass{"shield impact", func(ctx context.Context, _ *Result) (err error) {
			idx.ShieldHit, err = readShieldHit(ctx, a, root, module, dir)
			return err
		}},
		pass{"scope lens", func(ctx context.Context, _ *Result) (err error) {
			idx.ScopeLens, err = readScopeLens(ctx, a, dir)
			return err
		}},
		pass{"active camo", func(ctx context.Context, _ *Result) error {
			idx.ActiveCamo = readActiveCamo(ctx, a, dir, keys)
			return nil
		}},
		pass{"outline patterns", func(ctx context.Context, _ *Result) error {
			idx.OutlinePatterns = readOutlinePatterns(ctx, a, dir)
			return nil
		}},
		pass{"navpoint markers", func(ctx context.Context, _ *Result) error {
			idx.NavpointMarkers = readNavpointMarkers(ctx, a, keys)
			return nil
		}},
	)
	passes = append(passes, equipment...)
	return append(passes, b.charmPasses(ctx)...), families, nil
}

// secondPasses is the round that reads the equipment table and the shot effects the first one wrote,
// and the coatings of the models painted so far.
func (b *libraryBuild) secondPasses() []pass {
	a, root, module, dir, idx := b.a, b.gameRoot, b.module, b.dir, b.idx
	equipment := slices.Sorted(maps.Values(idx.Equipment))
	items := append(slices.Clone(idx.WeapKeys), equipment...)
	markers := shieldBodyMarkers(idx.ShotEffects)
	var passes []pass
	if b.coats != nil {
		passes = append(passes, pass{"coatings", func(ctx context.Context, res *Result) (err error) {
			if idx.Coatings, err = b.coats.Finish(ctx, a, dir); err != nil {
				return err
			}
			res.Coatings, res.Bytes = idx.Coatings.Coatings, idx.Coatings.Bytes
			return nil
		}})
	}
	passes = append(passes,
		pass{"gadget effects", func(ctx context.Context, _ *Result) (err error) {
			idx.GadgetEffects, err = readGadgetEffects(ctx, a, root, module, dir, idx.Equipment)
			return err
		}},
		pass{"pad item effects", func(ctx context.Context, _ *Result) error {
			if idx.ShotEffects == nil {
				return nil
			}
			return readPadItems(ctx, a, root, module, dir, equipment, idx.ShotEffects)
		}},
		pass{"held equipment", func(ctx context.Context, _ *Result) (err error) {
			idx.HeldAttach = readModelMarker(ctx, a, equipment, markerGadgetAttach)
			idx.HeldEquipment, err = readHeldEquipment(ctx, root, module, idx.Equipment)
			return err
		}},
		pass{"body markers", func(ctx context.Context, _ *Result) (err error) {
			idx.BodyMarkers, err = readBodyMarkers(ctx, root, module, markers)
			return err
		}},
		pass{"ground scales", func(ctx context.Context, _ *Result) (err error) {
			idx.GroundScales, err = readGroundScales(ctx, root, module, items)
			return err
		}},
		pass{"pad offsets", func(ctx context.Context, _ *Result) error {
			idx.PadOffsets = readPadOffsets(ctx, a, items)
			return nil
		}},
	)
	return append(passes, b.projectilePasses()...)
}

// grenadePasses write each grenade projectile's GLB (a projectile without a model is skipped, not an
// error). Its model is the one The Library's chain names (library.ObjectChain: root hlmt, its render
// model, the drawn variant), drawn by himap.ObjetMonte, not the byte scan Arsenal.Grenade makes.
func (b *libraryBuild) grenadePasses() ([]pass, error) {
	projs, err := b.a.ProjectilesDeGrenade()
	if err != nil && !errors.Is(err, himap.ErrSansModele) {
		return nil, fmt.Errorf("grenades: %w", err)
	}
	var passes []pass
	for rank, proj := range projs {
		passes = append(passes, pass{fmt.Sprintf("grenade %d", rank), func(ctx context.Context, res *Result) error {
			n, err := buildGrenadeModel(ctx, b.a, b.gm, rank, proj, b.dir)
			if errors.Is(err, himap.ErrSansModele) {
				res.Skipped++
				return nil
			}
			if err != nil {
				return err
			}
			res.wrote(n)
			return nil
		}})
	}
	return passes, nil
}

// deployedPasses write each deployed device's GLB and name it in the index by its family. A device
// whose chain or model does not read is absent (logged): the view then draws no device, never a
// guessed one.
func (b *libraryBuild) deployedPasses() []pass {
	var passes []pass
	for _, d := range deployedProjectiles {
		passes = append(passes, pass{"deployed " + d.family, func(ctx context.Context, res *Result) error {
			n, err := buildProjectileModel(ctx, b.a, b.gm, d.proj, b.dir)
			if err != nil {
				slog.WarnContext(ctx, "deployed equipment without a readable model", "family", d.family, "proj", fmt.Sprintf("%08x", d.proj), "err", err)
				res.Skipped++
				return nil
			}
			res.wrote(n)
			b.mu.Lock()
			defer b.mu.Unlock()
			b.idx.DeployedModels[d.family] = ProjectileKey(d.proj)
			return nil
		}})
	}
	return passes
}

// projectilePasses write the render model of every barrel projectile the shot table names
// (WeaponShot.Projectile), as a grenade's (buildProjectileModel), under ProjectileKey, and set the
// Model of the weapons that fire it to that key. A projectile without a model chain (a bullet) is
// skipped and its weapons keep no key: it draws nothing in flight but its effects.
func (b *libraryBuild) projectilePasses() []pass {
	if b.idx.ShotEffects == nil {
		return nil
	}
	shots := b.idx.ShotEffects.Weapons
	fires := map[uint32][]string{} // the weapon keys, by projectile
	for key, s := range shots {
		if id, err := parseKey(s.Projectile); err == nil {
			fires[id] = append(fires[id], key)
		}
	}
	var passes []pass
	for _, id := range slices.Sorted(maps.Keys(fires)) {
		passes = append(passes, pass{fmt.Sprintf("projectile %08x", id), func(ctx context.Context, res *Result) error {
			n, err := buildProjectileModel(ctx, b.a, b.gm, id, b.dir)
			if errors.Is(err, himap.ErrSansModele) {
				res.Skipped++
				return nil
			}
			if err != nil {
				slog.WarnContext(ctx, "projectile model unreadable", "proj", fmt.Sprintf("%08x", id), "err", err)
				return nil
			}
			res.wrote(n)
			b.mu.Lock()
			defer b.mu.Unlock()
			for _, key := range fires[id] {
				s := shots[key]
				s.Model = ProjectileKey(id)
				shots[key] = s
			}
			return nil
		}})
	}
	return passes
}
