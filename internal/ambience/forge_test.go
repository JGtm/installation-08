// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package ambience

import "testing"

func forgeTestLayout() Layout {
	return Layout{
		Fallback:       "c4ec951c",
		Files:          map[string]string{"c4ec951c": "ambience_3ebc86d4.ogg"},
		Gains:          map[string]float64{"c4ec951c": -10},
		Buses:          map[string]float64{"c4ec951c": -32},
		BusIDs:         map[string]string{"c4ec951c": "ea242354"},
		Zones:          []Shape{{Zone: 0, Loop: "c4ec951c", Reverb: "11111111"}, {Zone: 1, Reverb: "11111111"}},
		Reverbs:        map[string]Reverb{"11111111": {File: "reverb_11111111.wav"}},
		FallbackReverb: "11111111",
	}
}

func forgeTestCatalog() *ForgeAmbience {
	bus := -20.0
	return &ForgeAmbience{
		BaseAir:    map[string]string{"e030798e": "d31abc09"},
		Sweeteners: map[string]string{"0a57e93b": "77789d88"},
		Reverbs:    map[string]string{"8f0ce31d": "a519ed76"},
		Loops: map[string][]Take{
			"d31abc09": {{File: "ambience_313602d4.ogg", GainDB: -4, BusDB: &bus, Bus: "ea242354"}},
			"77789d88": {{File: "ambience_0000aaaa.ogg", GainDB: -6}},
		},
		ReverbFiles: map[string]Reverb{"a519ed76": {File: "reverb_a519ed76.wav", WetDB: -3}},
	}
}

// TestApplyForgeReplacesBedAndReverb: the Base Air pick replaces every zone loop and the
// fallback (the canvas loop is no longer served), the sweetener is layered, and the reverb pick is
// every zone's reverb.
func TestApplyForgeReplacesBedAndReverb(t *testing.T) {
	o := AmbientOverride{On: true, BaseAir: 0xe030798e, Sweetener: 0x0a57e93b, Reverb: 0x8f0ce31d, MixState: 0x2e676d20}
	lay := applyForge(forgeTestLayout(), forgeTestCatalog(), o)
	if lay.Fallback != "d31abc09" || lay.Files["d31abc09"] != "ambience_313602d4.ogg" || lay.Gains["d31abc09"] != -4 || lay.Buses["d31abc09"] != -20 {
		t.Fatalf("bed: %+v", lay)
	}
	if _, ok := lay.Files["c4ec951c"]; ok {
		t.Error("canvas loop still served")
	}
	if lay.Sweetener != "77789d88" || lay.Files["77789d88"] != "ambience_0000aaaa.ogg" || lay.Gains["77789d88"] != -6 {
		t.Errorf("sweetener: %q %v", lay.Sweetener, lay.Files)
	}
	if lay.Zones[0].Loop != "d31abc09" || lay.Zones[1].Loop != "" {
		t.Errorf("zones: %+v", lay.Zones)
	}
	if lay.FallbackReverb != "a519ed76" || lay.Zones[0].Reverb != "a519ed76" || lay.Zones[1].Reverb != "a519ed76" || len(lay.Reverbs) != 1 {
		t.Errorf("reverb: %+v %+v", lay.Reverbs, lay.Zones)
	}
	if lay.MixState != "2e676d20" {
		t.Errorf("mix state %q", lay.MixState)
	}
}

// TestApplyForgeKeepsCanvas: no override flag changes nothing; a pick the catalog does not name
// ("<default>", "<none>") keeps the canvas bed and reverb and adds no sweetener.
func TestApplyForgeKeepsCanvas(t *testing.T) {
	for _, o := range []AmbientOverride{
		{On: false, BaseAir: 0xe030798e, Reverb: 0x8f0ce31d},
		{On: true, BaseAir: 0xbbb9960b, Sweetener: 0x5f6166f0, Reverb: 0x12345678},
	} {
		lay := applyForge(forgeTestLayout(), forgeTestCatalog(), o)
		if lay.Fallback != "c4ec951c" || lay.Sweetener != "" || lay.FallbackReverb != "11111111" || lay.Zones[0].Loop != "c4ec951c" || len(lay.Files) != 1 {
			t.Errorf("%+v: %+v", o, lay)
		}
	}
	if lay := applyForge(forgeTestLayout(), nil, AmbientOverride{On: true, BaseAir: 0xe030798e}); lay.Fallback != "c4ec951c" {
		t.Errorf("no catalog: %+v", lay)
	}
}
