// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// coatingwork.go — the coating distillation of a library build (LevelUp's
// internal/mapmesh revetements.go, AGPL-3.0, JGtm): while the GLBs are being
// written, each material the viewer paints (extras.surfaceBrute) receives its
// style read from the Ekur reference (extras.style); at the end, the style
// lists they name give the common table, one file per coating and the
// gradient images, read from the game files. A material the reference does not
// know, or that has no style, stays without extras.style (neutral render); a
// gradient that cannot be read has no image (the viewer replaces it with a
// neutral gradient). Both are counted in the index and logged.
package spartanpieces

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"maps"
	"path/filepath"
	"slices"
	"sync"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/parallel"
	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
)

// CoatingWork is one build's coating distillation: the Ekur reference read,
// the painted materials annotated (Annotate) and the coating files written at
// the end (Finish). The Spartan piece library owns its own work; the weapon
// library reuses it to paint the weapon models it writes.
type CoatingWork struct {
	ref    ekurRef
	index  CoatingsIndex
	loaded map[uint32]*ekurMaterial
	// compared: the materials whose masks were held against the reference's. A material is looked
	// up before its GLB is written, and its masks are read from the GLB.
	compared  map[uint32]bool
	lists     map[string]bool
	gradients map[uint32]bool
	// mu (LOCAL-CHANGE (infinite-theater-3d)): one CoatingWork is shared by every piece/weapon/
	// rig of a library build, and the parallel build pool calls PaintableGLB (so material,
	// below) from several goroutines at once. Everything that reads or mutates loaded, lists,
	// gradients or index.* in this file holds mu; Finish runs after the pool has drained (no
	// concurrent caller left) and its own workers write none of them, so it does not need it.
	mu sync.Mutex
}

// OpenCoatingWork validates the reference folder; nil, nil when it is not
// given.
func OpenCoatingWork(folder string) (*CoatingWork, error) {
	if folder == "" {
		return nil, nil
	}
	if !EkurValid(folder) {
		return nil, fmt.Errorf("ekur reference %s: missing one of the contract entries", folder)
	}
	files, err := openEkur(folder)
	if err != nil {
		return nil, err
	}
	return &CoatingWork{ref: ekurRef{files},
		index:  CoatingsIndex{Source: filepath.Base(folder)},
		loaded: map[uint32]*ekurMaterial{}, compared: map[uint32]bool{}, lists: map[string]bool{},
		gradients: map[uint32]bool{}}, nil
}

// Annotate puts extras.style on a painted material (himap.AnnotateMateriauxGLB).
func (a *CoatingWork) Annotate(ctx context.Context) func(extras map[string]any) bool {
	return func(extras map[string]any) bool {
		id, ok := himap.NombreJSON(extras["id"])
		raw, painted := extras[himap.CleSurfaceBrute].(map[string]any)
		if !ok || !painted {
			return false
		}
		m := a.material(ctx, id, raw)
		if m == nil || m.StyleInfo == nil {
			return false
		}
		extras[ExtrasStyleKey] = styleOf(*m.StyleInfo)
		return true
	}
}

// PaintableGLB writes m (through write, which encodes m with its current
// surface flags) so that only the hard surfaces the viewer can actually paint
// are raw: a material the reference styles is written raw (extras.surfaceBrute)
// and annotated (extras.style); one it cannot style is baked (extras.surfaceDure,
// the neutral textured render), because a raw surface with no style renders
// flat grey. The materials already in m.SurfacesBrutesDe stay raw whatever
// their style (a first-person rig's arms, painted from the armor library).
// mark, when not nil, is called on every raw styled material's extras that is
// not one of those kept materials (a rig marks its weapon). A nil work writes
// m with only the kept materials raw.
func (a *CoatingWork) PaintableGLB(ctx context.Context, m *himap.MaillageMonde, write func() ([]byte, error),
	mark func(extras map[string]any)) ([]byte, error) {
	keep := map[uint32]bool{}
	for id, raw := range m.SurfacesBrutesDe {
		if raw {
			keep[id] = true
		}
	}
	raw := maps.Clone(keep)
	m.SurfacesBrutes, m.SurfacesBrutesDe = false, raw
	if a == nil {
		return write()
	}
	styled, unstyled := 0, 0
	for _, id := range m.HardSurfaceMaterials() {
		if keep[id] {
			continue
		}
		if em := a.material(ctx, id, nil); em != nil && em.StyleInfo != nil {
			raw[id] = true
			styled++
		} else {
			unstyled++
		}
	}
	if unstyled > 0 {
		slog.InfoContext(ctx, "hard surfaces without style baked (neutral render)", "materials", unstyled, "styled", styled)
	}
	glb, err := write()
	m.SurfacesBrutesDe = keep // a second call must not take the styled ones for kept ones
	if err != nil {
		return nil, err
	}
	annotate := a.Annotate(ctx)
	return himap.AnnoteMateriauxGLB(glb, func(extras map[string]any) bool {
		if id, ok := himap.NombreJSON(extras["id"]); !ok || keep[id] {
			return false
		}
		changed := annotate(extras)
		if changed && mark != nil {
			mark(extras)
		}
		return changed
	})
}

// material returns the reference's material id (read once, counted once); nil when it is missing. raw,
// when not nil, is the material's surfaceBrute: its masks are held against the reference's, once.
func (a *CoatingWork) material(ctx context.Context, id uint32, raw map[string]any) *ekurMaterial {
	a.mu.Lock()
	defer a.mu.Unlock()
	m, seen := a.loaded[id]
	if !seen {
		m = a.load(ctx, id)
		a.loaded[id] = m
	}
	if m == nil || m.StyleInfo == nil || raw == nil || a.compared[id] {
		return m
	}
	a.compared[id] = true
	if sameMasks(raw, m.Textures) {
		a.index.MasksAgree++
	} else {
		a.index.MasksDisagree++
		slog.WarnContext(ctx, "material masks differ from the ekur reference", "material", Identifier(id),
			"read", raw["bitmaps"], "reference", m.Textures)
	}
	return m
}

// load reads material id from the reference and counts it (the lock is held); nil when it is missing.
func (a *CoatingWork) load(ctx context.Context, id uint32) *ekurMaterial {
	m, err := a.ref.material(id)
	if err != nil {
		a.index.Missing++
		slog.WarnContext(ctx, "material unknown to the ekur reference: neutral render", "material", Identifier(id), "err", err)
		return nil
	}
	if m.StyleInfo == nil {
		a.index.WithoutStyle++
		slog.WarnContext(ctx, "material without style in the ekur reference: neutral render", "material", Identifier(id))
		return &m
	}
	a.index.Materials++
	a.lists[idFrom(m.StyleInfo.Stylelist)] = true
	return &m
}

// sameMasks says whether the reader's images (surfaceBrute) are the reference's:
// the same bitmap on both sides, or an image absent on both (not bound, or an
// empty game image the reader does not publish, when Ekur names nothing: -1,
// 0 or key absent).
func sameMasks(raw map[string]any, textures map[string]int32) bool {
	// The reader's surfaceBrute names its masks asg / masque0 / masque1 (French
	// keys, the vendored reader's own); the reference names them Asg / Mask0 /
	// Mask1. The keys must match what the reader actually writes.
	bitmaps, _ := raw["bitmaps"].(map[string]any)
	for key, name := range map[string]string{"asg": "Asg", "masque0": "Mask0", "masque1": "Mask1"} {
		read, _ := himap.NombreJSON(bitmaps[key])
		ref, named := textures[name]
		if named && read == uint32(ref) {
			continue
		}
		_, published := himap.NombreJSON(raw[key])
		if published || (named && ref != 0 && ref != -1) {
			return false
		}
	}
	return true
}

// Finish writes the common table, one file per coating and the gradient images in folder, on the
// build's workers; it returns the index section.
func (a *CoatingWork) Finish(ctx context.Context, arsenal *himap.Arsenal, folder string) (*CoatingsIndex, error) {
	table, perStyle, styles, err := a.distill(ctx)
	if err != nil {
		return nil, err
	}
	n, err := writeJSON(filepath.Join(folder, FileCoatings), table)
	if err != nil {
		return nil, err
	}
	a.index.Bytes += n
	coatings, gradients := sortedKeys(perStyle), slices.Sorted(maps.Keys(a.gradients))
	sizes := make([]int64, len(coatings)+len(gradients)) // each file's: the coatings', then the gradients'
	err = parallel.Run(ctx, parallel.Sequence(len(sizes)), parallel.WorkersFor(ctx), meshjobs.Counted(ctx, "Coatings", len(sizes)),
		func(ctx context.Context, i int) (err error) {
			if i < len(coatings) {
				sizes[i], err = writeCoating(folder, coatings[i], perStyle[coatings[i]], styles)
			} else {
				sizes[i], err = writeSwatch(ctx, arsenal, folder, gradients[i-len(coatings)])
			}
			return err
		})
	if err != nil {
		return nil, err
	}
	for i, n := range sizes {
		a.index.Bytes += n
		switch {
		case i < len(coatings):
			a.index.Coatings++
		case n > 0:
			a.index.Swatches++
		default:
			a.index.SwatchesMissing++
		}
	}
	a.index.Lists, a.index.Styles = len(a.lists), len(styles)
	slog.InfoContext(ctx, "library coatings written", "materials", a.index.Materials, "withoutStyle", a.index.WithoutStyle,
		"missing", a.index.Missing, "masksDisagree", a.index.MasksDisagree, "lists", a.index.Lists, "styles", a.index.Styles,
		"coatings", a.index.Coatings, "swatches", a.index.Swatches, "swatchesMissing", a.index.SwatchesMissing, "bytes", a.index.Bytes)
	return &a.index, nil
}

// writeCoating writes the file of the coating style `key`, its reference per list in lists, and
// returns its size.
func writeCoating(folder, key string, lists map[string]string, styles map[string]CoatingStyle) (int64, error) {
	c := Coating{Style: key, Lists: lists, Styles: map[string]CoatingStyle{}}
	for _, ref := range lists {
		c.Styles[ref] = styles[ref]
	}
	return writeJSON(filepath.Join(folder, FileCoating(key)), c)
}

// writeSwatch writes the image of the gradient bitmap id, read from the game, and returns its size (0
// for one that does not read, logged).
func writeSwatch(ctx context.Context, arsenal *himap.Arsenal, folder string, id uint32) (int64, error) {
	png, err := arsenal.Nuancier(id)
	if err != nil {
		slog.WarnContext(ctx, "swatch gradient unreadable: neutral gradient", "bitmap", Identifier(id), "err", err)
		return 0, nil
	}
	return writeFile(filepath.Join(folder, FileSwatch(Identifier(id))), func(w io.Writer) error {
		_, err := w.Write(png)
		return err
	})
}

// distill reads what the materials' style lists name in the reference: the common table, each style
// name's (a coating's StyleId) reference per list, and the styles by key (referenceStyle), each read
// once, on the build's workers. The gradients they name are added to a.gradients.
func (a *CoatingWork) distill(ctx context.Context) (t CoatingTable, perStyle map[string]map[string]string, styles map[string]CoatingStyle, err error) {
	t = CoatingTable{Schema: SchemaPieces, Defaults: map[string]string{}, Styles: map[string]CoatingStyle{}}
	var g ekurGlobals
	var v ekurVisors
	err = errors.Join(a.ref.readJSON("globals.json", &g), a.ref.readJSON("visor_data.json", &v))
	if err == nil {
		t.Globals, err = globalsOf(g, a.gradients)
	}
	if err == nil {
		t.Visors, err = visorsOf(v, a.gradients)
	}
	if err != nil {
		return t, nil, nil, err
	}
	refs := map[string]string{} // the reference of each style key
	named := func(ref string) (string, error) {
		key, _, err := referenceStyle(ref)
		refs[key] = ref
		return key, err
	}
	perStyle = map[string]map[string]string{}
	for _, list := range sortedKeys(a.lists) {
		l, err := a.ref.list(list)
		if errors.Is(err, fs.ErrNotExist) {
			slog.WarnContext(ctx, "style list absent from the ekur reference: materials in neutral render", "list", list)
			continue
		}
		if err != nil {
			return t, nil, nil, err
		}
		if t.Defaults[list], err = named(l.DefaultStyle.Reference); err != nil {
			return t, nil, nil, err
		}
		for name, e := range l.Styles {
			s, err := idFromText(name)
			if err != nil {
				return t, nil, nil, err
			}
			if perStyle[s] == nil {
				perStyle[s] = map[string]string{}
			}
			if perStyle[s][list], err = named(e.Reference); err != nil {
				return t, nil, nil, err
			}
		}
	}
	keys := sortedKeys(refs)
	read := make([]CoatingStyle, len(keys))
	gradients := make([]map[uint32]bool, len(keys))
	err = parallel.Run(ctx, parallel.Sequence(len(keys)), parallel.WorkersFor(ctx), nil, func(_ context.Context, i int) error {
		_, old, err := referenceStyle(refs[keys[i]])
		if err != nil {
			return err
		}
		s, err := a.ref.style(refs[keys[i]])
		if err != nil {
			return err
		}
		gradients[i] = map[uint32]bool{}
		read[i], err = coatingStyleOf(s, old, gradients[i])
		return err
	})
	if err != nil {
		return t, nil, nil, err
	}
	styles = make(map[string]CoatingStyle, len(keys))
	for i, key := range keys {
		styles[key] = read[i]
		maps.Copy(a.gradients, gradients[i])
	}
	for _, key := range t.Defaults {
		t.Styles[key] = styles[key]
	}
	return t, perStyle, styles, nil
}
