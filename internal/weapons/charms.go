// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// charms.go — the weapon charms the stored matches' players equip, ported from the Library's charm
// path (infinite-library internal/viewer/weapons_source.go weaponBakeModelLocked, rigid_parts.go).
//
// A player's equipped weapon theme names a charm file (WeaponCharmPath); its TagId is the charm's
// `ocad` (haloapi.DecodeWeaponCharm), whose first entry poses a `bloc` at the weapon marker "charm"
// (weaponicons.ReadCharmObject). Each charm a stored match needs is written as its object's GLB
// (AttachmentKey of the bloc, uncoated: the object names no customization), and each weapon's
// "charm" marker frame on its third-person model is published, so the view hangs a player's charm
// at that frame (the Library's rest pose; no swing).

package weapons

import (
	"bytes"
	"context"
	"fmt"
	"log/slog"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync/atomic"

	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
	"github.com/llampwall/infinite-theater-3d/third_party/map-images/library"

	"github.com/llampwall/infinite-theater-3d/internal/haloapi"
	"github.com/llampwall/infinite-theater-3d/internal/texcompress"
	"github.com/llampwall/infinite-theater-3d/internal/weaponicons"
)

// CharmIndex is what the view needs to hang a player's charm: each charm's model key, and each
// weapon's "charm" marker frame (model space of its third-person model, GLB axes).
type CharmIndex struct {
	// Models: charm `ocad` (8 hex digits, the spartans route's charm_key) -> model key
	// (attach-<bloc>). A charm whose object does not read is absent.
	Models map[string]string `json:"models"`
	// Markers: weapon model key -> its "charm" marker frame. A weapon whose model has no such
	// marker is absent (it hangs no charm).
	Markers map[string]CharmFrame `json:"markers"`
	// Collision: charm model key -> what its swing collides with, from the charm's own physics
	// model. A charm whose phmo has no keyframed hull is absent (its swing collides with nothing).
	Collision map[string]CharmCollision `json:"collision,omitempty"`
}

// CharmCollision is a charm phmo's gun proxy and the charm's sphere (GLB axes, meters as stored).
// Hull: the keyframed convex hull body on the model's root node (the marker frame: the root node
// is at identity, libtool tag 1d08c5bb), as planes (nx, ny, nz, d: n.p + d <= 0 inside) and
// vertices, with its convex radius. Sphere: the charm body's sphere center in its node's space
// and its radius. Pair: the self-collision pairs block holds {hull body, sphere body}.
type CharmCollision struct {
	HullNode     int          `json:"hullNode"`
	HullRadius   float64      `json:"hullRadius"`
	Planes       [][4]float64 `json:"planes"`
	Vertices     [][3]float64 `json:"vertices"`
	SphereNode   int          `json:"sphereNode"`
	SphereCenter [3]float64   `json:"sphereCenter"`
	SphereRadius float64      `json:"sphereRadius"`
	Pair         bool         `json:"pair"`
}

// CharmFrame is a marker frame: origin P and rotation Q (quaternion x, y, z, w), GLB axes.
type CharmFrame struct {
	P [3]float64 `json:"p"`
	Q [4]float64 `json:"q"`
}

// storedCharms lists the charm `ocad` ids the stored matches' players equip, from each match's
// customization files and the shared GameCMS cache (<data>/gamecms). A charm file not in the
// cache is skipped (the fetch caches it with the match; the serve's full weapons build
// backfills the ones stored matches miss before it calls Build).
func storedCharms(dataDir string) []uint32 {
	seen := map[uint32]bool{}
	var out []uint32
	for _, p := range StoredCharmPaths(dataDir) {
		rel := strings.ToLower(strings.Trim(p, "/"))
		raw, err := os.ReadFile(filepath.Join(dataDir, "gamecms", filepath.FromSlash(rel)))
		if err != nil {
			continue
		}
		id, err := haloapi.DecodeWeaponCharm(raw)
		if err != nil || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out
}

// charmWearers says whose charms are fetched and built; nil means every stored player's.
var charmWearers atomic.Pointer[func(xuid string) bool]

// SetCharmWearers limits the charms to the players `wears` accepts (decimal xuid): a host that
// dresses only some players shows no charm on the others' weapons, so their charm files are neither
// fetched nor built. Nil means every stored player's. The returned function puts the previous rule
// back.
func SetCharmWearers(wears func(xuid string) bool) (restore func()) {
	var next *func(string) bool
	if wears != nil {
		next = &wears
	}
	old := charmWearers.Swap(next)
	return func() { charmWearers.Store(old) }
}

// wearsCharm is the charm rule for one listing, asked once per player: a player is stored with
// every match they played.
func wearsCharm() func(xuid string) bool {
	rule := charmWearers.Load()
	if rule == nil {
		return func(string) bool { return true }
	}
	known := map[string]bool{}
	return func(xuid string) bool {
		wears, ok := known[xuid]
		if !ok {
			wears = (*rule)(xuid)
			known[xuid] = wears
		}
		return wears
	}
}

// StoredCharmPaths lists the distinct charm files (the equipped themes' WeaponCharmPath, as
// the customization names them) the stored matches' players equip, cached or not, sorted. Only the
// players SetCharmWearers accepts count (a customization file is named by its player's xuid).
func StoredCharmPaths(dataDir string) []string {
	files, _ := filepath.Glob(filepath.Join(dataDir, "matches", "*", "customization", "*.json"))
	seen := map[string]bool{}
	var out []string
	wears := wearsCharm()
	for _, f := range files {
		if !wears(strings.TrimSuffix(filepath.Base(f), ".json")) {
			continue
		}
		body, err := os.ReadFile(f)
		if err != nil {
			continue
		}
		cores, err := haloapi.DecodeWeaponCores(body)
		if err != nil {
			continue
		}
		for _, c := range cores {
			if c.CharmPath == "" || seen[c.CharmPath] {
				continue
			}
			seen[c.CharmPath] = true
			out = append(out, c.CharmPath)
		}
	}
	sort.Strings(out)
	return out
}

// charmPasses read every weapon's "charm" marker frame and write the GLB of every charm the stored
// matches need, a pass an object. A charm or a weapon that does not read is logged and left out.
func (b *libraryBuild) charmPasses(ctx context.Context) []pass {
	b.idx.Charms = &CharmIndex{Models: map[string]string{}, Markers: map[string]CharmFrame{}, Collision: map[string]CharmCollision{}}
	passes := []pass{{"charm markers", func(context.Context, *Result) error {
		readCharmMarkers(b.a, b.idx.WeapKeys, b.idx.Charms.Markers)
		return nil
	}}}
	stored := storedCharms(b.dataDir)
	if len(stored) == 0 {
		return passes
	}
	ix, done, err := openIndex(ctx, b.paths...)
	if err != nil {
		slog.WarnContext(ctx, "charms: no tag index", "err", err)
		return passes
	}
	defer done()
	charms := map[uint32][]storedCharm{} // by object
	for _, ocad := range stored {
		raw, err := ix.Extract(ocad)
		if err != nil {
			slog.WarnContext(ctx, "charm not in the modules", "ocad", fmt.Sprintf("%08x", ocad), "err", err)
			continue
		}
		obj, err := weaponicons.ReadCharmObject(raw)
		if err != nil {
			slog.WarnContext(ctx, "charm unreadable", "ocad", fmt.Sprintf("%08x", ocad), "err", err)
			continue
		}
		charms[obj.Bloc] = append(charms[obj.Bloc], storedCharm{ocad, obj})
	}
	slog.InfoContext(ctx, "charms read", "stored", len(stored), "objects", len(charms))
	for _, bloc := range slices.Sorted(maps.Keys(charms)) {
		passes = append(passes, pass{fmt.Sprintf("charm %08x", bloc), func(ctx context.Context, res *Result) error {
			b.writeCharm(ctx, bloc, charms[bloc], res)
			return nil
		}})
	}
	return passes
}

// storedCharm is a charm the stored matches' players equip: its `ocad` id and the object it names.
type storedCharm struct {
	ocad uint32
	obj  weaponicons.CharmObject
}

// writeCharm writes the GLB of the object `bloc` that charms name, once, with its collision.
func (b *libraryBuild) writeCharm(ctx context.Context, bloc uint32, charms []storedCharm, res *Result) {
	key, written := AttachmentKey(bloc), false
	for _, c := range charms {
		if !written {
			n, err := buildCharmModel(ctx, b.a, b.gm, c.obj, b.dir)
			if err != nil {
				slog.WarnContext(ctx, "charm model not written", "ocad", fmt.Sprintf("%08x", c.ocad), "bloc", fmt.Sprintf("%08x", bloc), "err", err)
				continue
			}
			written = true
			res.wrote(n)
			if cc, ok := charmCollision(ctx, b.gm, bloc); ok {
				b.mu.Lock()
				b.idx.Charms.Collision[key] = cc
				b.mu.Unlock()
			}
		}
		b.mu.Lock()
		b.idx.Charms.Models[fmt.Sprintf("%08x", c.ocad)] = key
		b.mu.Unlock()
	}
}

// readCharmMarkers reads the "charm" marker frame of each weapon key into markers.
func readCharmMarkers(a *himap.Arsenal, keys []string, markers map[string]CharmFrame) {
	for _, key := range keys {
		id, err := parseKey(key)
		if err != nil {
			continue
		}
		mode, ok := a.ModeleDeLArme(id)
		if !ok {
			continue
		}
		ms, err := a.MarqueursDuModele(mode, map[uint32]bool{weaponicons.CharmMarker: true})
		if err != nil || len(ms) == 0 {
			continue
		}
		p, q := markerFrame(ms[0].Model)
		markers[key] = CharmFrame{P: p, Q: q}
	}
}

// buildCharmModel writes one charm object's GLB from its model chain (bloc -> hlmt -> mode, in
// the entry's variant when it names one) and returns its size.
func buildCharmModel(ctx context.Context, a *himap.Arsenal, gm *library.Game, obj weaponicons.CharmObject, dir string) (int64, error) {
	c, err := gm.ObjectChain(obj.Bloc, "bloc")
	if err != nil || c.RenderModel == 0 {
		return 0, fmt.Errorf("%w: charm %08x has no model chain (%v)", himap.ErrSansModele, obj.Bloc, err)
	}
	variant := c.Variant
	if obj.Variant != 0 && obj.Variant != 0xffffffff {
		variant = obj.Variant
	}
	m, _, err := a.ObjetMonte(ctx, himap.ModeleMonte{Hlmt: c.Model, Mode: c.RenderModel, Variante: variant}, nil)
	if err != nil {
		return 0, err
	}
	extras := map[string]any{"charm": fmt.Sprintf("%08x", obj.Bloc)}
	if sk := charmSkin(ctx, a, c.RenderModel, m); sk != nil {
		return writeSkinnedCharmGLB(ctx, dir, AttachmentKey(obj.Bloc), sk, extras)
	}
	return writeModelGLB(ctx, dir, AttachmentKey(obj.Bloc), m, nil, generatorWeapon, extras)
}

// charmSkin: the charm's mesh `m` (as ObjetMonte mounts it, in the entry's variant) with the
// render model's skeleton and per-vertex influences (the War Hero's mode 1d08c5bb is one skinned
// mesh, rigid node index 255, over root, link and charm nodes; libtool tag). Only when the skinned
// read's vertices are m's, in the same order (the same variant): otherwise nil, and the charm is
// written rigid as before.
func charmSkin(ctx context.Context, a *himap.Arsenal, mode uint32, m *himap.MaillageMonde) *himap.ModeleAPeau {
	sk, err := a.ModeleAPeauObjet(ctx, mode)
	if err != nil || len(sk.Noeuds) < 2 {
		slog.InfoContext(ctx, "charm written rigid", "mode", fmt.Sprintf("%08x", mode), "err", err)
		return nil
	}
	got, want := sk.Maillage.Structure.Sommets, m.Structure.Sommets
	if len(got) != len(want) {
		slog.InfoContext(ctx, "charm written rigid: skinned read differs", "mode", fmt.Sprintf("%08x", mode), "vertices", len(got)/3, "mounted", len(want)/3)
		return nil
	}
	for i := range got {
		if d := got[i] - want[i]; d > 1e-6 || d < -1e-6 {
			slog.InfoContext(ctx, "charm written rigid: vertex order differs", "mode", fmt.Sprintf("%08x", mode), "at", i/3)
			return nil
		}
	}
	return &himap.ModeleAPeau{Maillage: m, Noeuds: sk.Noeuds, Noms: sk.Noms, Influences: sk.Influences, Comptes: sk.Comptes, Armure: sk.Armure}
}

// writeSkinnedCharmGLB writes a skinned charm's GLB (himap.EcritGLBPeau: one bone per render
// model node at its rest pose), with the KTX2 pass writeModelGLB applies.
func writeSkinnedCharmGLB(ctx context.Context, dir, key string, sk *himap.ModeleAPeau, extras map[string]any) (int64, error) {
	var buf bytes.Buffer
	if err := himap.EcritGLBPeau(&buf, sk, generatorWeapon, withAxes(extras)); err != nil {
		return 0, err
	}
	glb, _, err := texcompress.CompressGLB(ctx, buf.Bytes(), texcompress.Options{Workers: 1})
	if err != nil {
		return 0, fmt.Errorf("ktx2: %w", err)
	}
	return writeGLB(dir, key, glb)
}
