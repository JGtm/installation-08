// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapvar

// fx.go (LOCAL-CHANGE (infinite-theater-3d, onyx)): a placed Forge FX object's FXProperties, bag
// field #8.25[0]. The field names and ids are the game's own Bond schema (infinite-library
// docs/research/forge-schema.md "MapVariant.FXProperties", writer 0x143318f90, `exe bond`):
// .0 m_numOfColorOverrides, .3/.4 m_colorOverride1IdPaletteType/Index, .5/.6
// m_colorOverride2IdPaletteType/Index, .7 m_effectSizeScale (default 1). Solitude's lift column
// (object 2255, bloc f6458046) stores {0:2 3:1 4:55 5:1 6:85}.

// FXColorOverride is one of an FX object's two color overrides: the palette its type names (the
// light bag's selector scheme: 1 the object palette, 2 the lighting palette; CONFIRMED, infinite-library
// forge-objects.md N-forgefx) and the index into it. Set is false when the bag carries no index for it.
type FXColorOverride struct {
	PaletteType int  `json:"paletteType"`
	Index       int  `json:"index"`
	Set         bool `json:"set"`
}

// FXProperties is an FX object's bag #8.25[0].
type FXProperties struct {
	// NumColorOverrides is .0, the panel's count of overrides: not a gate (infinite-library
	// forge-objects.md N-forgefx, CONFIRMED there). The RGB fields .1/.2 are never read by the game.
	NumColorOverrides int                `json:"numColorOverrides"`
	ColorOverrides    [2]FXColorOverride `json:"colorOverrides"`
	// EffectSizeScale is .7, 1 when absent (its registered default). Exported, not applied yet.
	EffectSizeScale float64 `json:"effectSizeScale"`
}

// fxBagFX is the bag field that holds FXProperties.
const fxBagFX uint16 = 25

// readFX reads #8.25[0]; nil when the object carries none.
func readFX(bag Value) *FXProperties {
	lst, ok := bag.Field(fxBagFX)
	if !ok || len(lst.Items) == 0 {
		return nil
	}
	rec := lst.Items[0]
	integer := func(id uint16) (int, bool) {
		f, ok := rec.Field(id)
		if !ok {
			return 0, false
		}
		return int(int64(f.Uint) + f.Int), true
	}
	fx := &FXProperties{EffectSizeScale: 1}
	fx.NumColorOverrides, _ = integer(0)
	for k, ids := range [2][2]uint16{{3, 4}, {5, 6}} {
		fx.ColorOverrides[k].PaletteType, _ = integer(ids[0])
		fx.ColorOverrides[k].Index, fx.ColorOverrides[k].Set = integer(ids[1])
	}
	if f, ok := rec.Field(7); ok {
		fx.EffectSizeScale = f.Float
	}
	return fx
}
