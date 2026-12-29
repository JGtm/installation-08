// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// Package himap — vehicule_monte.go (LOCAL-CHANGE (infinite-theater-3d, onyx)): a vehicle drawn
// from the model chain The Library's reader names (library.VehicleChain, ported from
// infinite-library 85a64c2: the `obje` root's `hlmt` at +0x78, the `mode` it names, the variant
// the vehicle is drawn in) instead of the byte scan RefModeleVehicule makes, with the child objects
// that variant mounts (its `objects` block: a Warthog's turret, a Scorpion's or Wraith's cannon)
// each drawn at its parent marker.
//
// A mount whose child marker is set (the child posed by one of its own markers) is not drawn:
// none of the vehicle mounts measured sets one (2026-11-22, 13 chassis), and its offset is not
// read. The same path draws any object the chain resolves with no mount (a grenade projectile).
// A mounted child's own mounts are drawn at its markers, as deep as the caller resolved them.
//
// The arsenal keeps one decoded geometry asset per render model (a.assetCache): a build that draws
// a chassis and its variants, or a chassis and the turret it mounts, would otherwise re-open and
// re-decode the same `mode` once per model that poses it. The cache is per-arsenal and is shared
// only by the models a single build draws, so two builds never see each other's assets.
package himap

import (
	"context"
	"fmt"
	"log/slog"
	"sync"
)

// ModeleMonte is a model to draw: its `hlmt`, the `mode` that model names, and the variant
// (StringID; 0: the first permutation of each region) it is drawn in.
type ModeleMonte struct {
	Hlmt, Mode, Variante uint32
}

// Montage is a child object a vehicle variant mounts: the parent model's marker it is posed at,
// the child's own marker (0: its origin), the child's model, and the objects the child's own
// variant mounts in turn (Enfants).
type Montage struct {
	Parent, Enfant uint32
	Objet          uint32
	Modele         ModeleMonte
	Enfants        []Montage
}

// ObjetMonte draws `modele` in its variant, then each of `montages` at its parent marker, in
// the vehicle's local frame; ErrSansModele when nothing visible is drawn. It also reports how many
// mounts were drawn.
func (a *Arsenal) ObjetMonte(ctx context.Context, modele ModeleMonte, montages []Montage) (*MaillageMonde, int, error) {
	m := &MaillageMonde{avecNormales: true}
	racine := PlacementScenario{Echelle: 1}.Instance()
	if !a.poseModeleMonte(ctx, m, modele, racine) {
		return nil, 0, fmt.Errorf("%w: mode %08x", ErrSansModele, modele.Mode)
	}
	poses := a.poseMontages(ctx, m, modele, racine, montages)
	m.Ombre = GroupeMaillage{}
	if m.Structure.Triangles() == 0 {
		return nil, 0, fmt.Errorf("%w: mode %08x without a visible triangle", ErrSansModele, modele.Mode)
	}
	m.surfaceCote, m.surfaceImages = a.surfaceCote, a.surfaceImages
	m.lisMateriaux(a.mats, a.geo)
	m.resoutTextures(ctx, a.geo)
	slog.InfoContext(ctx, "vehicle read", "mode", fmt.Sprintf("%08x", modele.Mode), "variant", fmt.Sprintf("%08x", modele.Variante),
		"mounts", poses, "triangles", m.Structure.Triangles(), "materiaux", len(m.Materiaux))
	return m, poses, nil
}

// poseMontages draws each of `montages` at its marker of `parent` (drawn at `pose`), then the
// child's own mounts; it returns how many models it drew.
func (a *Arsenal) poseMontages(ctx context.Context, m *MaillageMonde, parent ModeleMonte, pose Instance, montages []Montage) int {
	if len(montages) == 0 {
		return 0
	}
	tag, err := a.geo.Extract(parent.Mode)
	if err != nil {
		return 0
	}
	noeuds, _ := ModeNodes(tag)        // no node: the markers pose in the model frame
	groupes, _ := MarqueursDuMode(tag) // no marker block: no mount is posed (logged)
	poses := 0
	for _, mt := range montages {
		local, ok := poseAttache(mt.Parent, groupes, noeuds)
		if !ok || mt.Enfant != 0 {
			slog.WarnContext(ctx, "vehicle mount not posed", "mode", fmt.Sprintf("%08x", parent.Mode), "child", fmt.Sprintf("%08x", mt.Objet),
				"marker", ok, "childMarker", fmt.Sprintf("%08x", mt.Enfant))
			continue
		}
		at := composeInstance(pose, local)
		if a.poseModeleMonte(ctx, m, mt.Modele, at) {
			poses += 1 + a.poseMontages(ctx, m, mt.Modele, at, mt.Enfants)
		}
	}
	return poses
}

// poseModeleMonte draws `modele` at `pose` into m; false when its render model is unreadable.
// The render model's decoded asset is memoized on the arsenal (assetForMode) so a build that poses
// the same model more than once (a chassis and its variants, a chassis and the turret it mounts)
// decodes it once.
func (a *Arsenal) poseModeleMonte(ctx context.Context, m *MaillageMonde, modele ModeleMonte, pose Instance) bool {
	if g, _, ok := a.geo.Lookup(modele.Mode); !ok || g != GroupeMode {
		return false
	}
	asset := a.assetForMode(ctx, modele.Mode)
	if asset == nil {
		return false
	}
	var v VarianteModele
	if modele.Variante != 0 && modele.Hlmt != 0 {
		if tag, err := a.geo.Extract(modele.Hlmt); err == nil {
			if lue, ok, err := LitVarianteModele(tag, modele.Variante); err == nil && ok {
				v = lue
			}
		}
	}
	mp := lisModelePose(asset, GroupeMode, v)
	m.poseModele(&mp, pose)
	return true
}

// assetForMode returns the render model `mode`'s decoded geometry asset, memoized on the arsenal
// (a.assetCache) so a model posed more than once by a build is decoded once. It returns the same
// *RuntimeGeoAsset for the same id. The asset is immutable once decoded, so it is safe to share
// between the goroutines of a build; lisModelePose and poseModele only read it.
//
// The decode runs outside the map lock: a.assetMu guards only the lookup and the insert, and a
// per-key sync.Once (assetEntry.once) decides which caller decodes. Two callers for the same model
// race once and the second waits on the Once for the first's result; callers for different models
// decode in parallel. Absences (a nil asset) are memoized the same way.
func (a *Arsenal) assetForMode(ctx context.Context, mode uint32) *RuntimeGeoAsset {
	if a == nil {
		return nil
	}
	a.assetMu.Lock()
	if a.assetCache == nil {
		a.assetCache = map[uint32]*assetEntry{}
	}
	e, ok := a.assetCache[mode]
	if !ok {
		e = &assetEntry{}
		a.assetCache[mode] = e
	}
	a.assetMu.Unlock()
	e.once.Do(func() { e.val = ouvreAsset(ctx, a.geo, mode, GroupeMode) })
	return e.val
}

// assetEntry is one render model's memo slot in a.assetCache: a sync.Once that decodes exactly
// once (even when two goroutines pose the model at the same instant) and the decoded asset.
type assetEntry struct {
	once sync.Once
	val  *RuntimeGeoAsset
}

// ResetAssetCache drops the arsenal's decoded-asset cache (a.assetCache) so its memory is freed.
// LOCAL-CHANGE (infinite-theater-3d, onyx): a vehicle build holds one decoded asset per render
// model it poses (a chassis, its variants, the turrets they mount) for the whole step; resetting
// the cache when the step ends releases them. A build that has finished drawing with the arsenal
// does not call this (the cache then only slows a later lookup, and the arsenal is closed anyway);
// a build that keeps using the arsenal for other work should call it when the vehicle step is done.
func (a *Arsenal) ResetAssetCache() {
	if a == nil {
		return
	}
	a.assetMu.Lock()
	defer a.assetMu.Unlock()
	a.assetCache = nil
}
