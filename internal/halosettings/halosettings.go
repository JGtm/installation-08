// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// Package halosettings reads the player's own Halo Infinite settings, read-only, so the viewer can
// start from them: the game keeps them on every PC it runs on, in
// %LOCALAPPDATA%\HaloInfinite\Settings, as SpecControlSettings.json and SpecControlMPSettings.json,
// each key an object {"version": n, "value": v}.
//
// Only the keys the viewer maps are read (Keys); every other key in those files is skipped without
// decoding its value. Those files also hold the voice chat device's hash, the window position and
// the graphics card: none of it is read, returned or logged. Nothing here writes, keeps the files
// open, or sends them anywhere: the answer goes only to the viewer on this PC.
package halosettings

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
)

// Files are the game's two settings files: the general one and the multiplayer one.
var Files = []string{"SpecControlSettings.json", "SpecControlMPSettings.json"}

// Keys are the settings the viewer maps, each to one of its own (web settings/haloSettings.ts).
// Defaults and ranges are the game's registrations (infinite-library docs/research/player-settings.md).
var Keys = map[string]bool{
	"spec_control_field_of_view":    true, // Video > Field of View, degrees
	"spec_control_sharpening":       true, // Video > Sensory > Sharpening, 0..100, default 60
	"hud_opacity":                   true, // Gameplay > HUD Opacity, 0..200, default 100
	"friendly_ui_color":             true, // Friendly UI Color, index into dcgd a8677112's Friendly list
	"enemy_ui_color":                true, // Enemy UI Color, index into its Enemy list
	"observer_team_1_color":         true, // Observer Team 1 Color, index into its Observer Team list, default 7
	"observer_team_2_color":         true, // Observer Team 2 Color, index into its Observer Team list, default 15
	"event_feed_background_mode":    true, // MP file: 0 none, 1 yours (default), 2 all
	"event_feed_background_opacity": true, // MP file: 0..100, default 50
	"reticle_outline_thickness":     true, // Reticle Outline Thickness, 0..200, default 100
	"reticle_outline_opacity":       true, // Reticle Outline Opacity, 0..100, default 60
	"navpoint_opacity":              true, // MP file: HUD Marker Opacity, 0..100, default 100
	"bloom_enabled":                 true, // UI Visual Effects > Bloom, 0/1, default 1
	"spec_control_screen_effects":   true, // Full Screen Effects, 0..100 (ScreenShaderMultiplier x 100), default 100
	"spec_control_exposure":         true, // Screen effect Exposure, 0..100 (ScreenEffectsExposureMultiplier x 100), default 100
	// Audio > ... (the game's sliders, each sent as value/10 except Dynamic Range): the viewer's
	// Game audio settings default from these (web/src/features/match-replay/sound/gameAudioSettings.ts).
	"spec_control_dynamic_range":        true, // Dynamic Range, 0 Dynamic Mode / nonzero Compressed Mode
	"spec_control_master_volume":        true, // Master, 0..10, default 10
	"spec_control_music_volume":         true, // Music, 0..10, default 10
	"spec_control_dialog_volume":        true, // Dialog, 0..10, default 10
	"spec_control_sfx_volume":           true, // Sound effects, 0..10, default 10
	"spec_control_hit_detection_volume": true, // Hit detection, 0..10, default 10
	"spec_control_ambience_volume":      true, // Ambience, 0..10, default 10
}

// maxFileBytes bounds a read: the real files are 15 KB and 1 KB.
const maxFileBytes = 1 << 20

// Settings is what the viewer gets: whether either file exists, and the mapped keys found with
// an integer value.
type Settings struct {
	Found  bool           `json:"found"`
	Values map[string]int `json:"values"`
}

// Dir is the game's settings folder on this PC ("" when LOCALAPPDATA is not set).
func Dir() string {
	base := os.Getenv("LOCALAPPDATA")
	if base == "" {
		return ""
	}
	return filepath.Join(base, "HaloInfinite", "Settings")
}

// Read reads the mapped keys from the files in dir. A missing folder or file is not an error
// (Found stays false when neither exists); an unreadable or malformed file contributes nothing.
func Read(dir string) Settings {
	s := Settings{Values: map[string]int{}}
	if dir == "" {
		return s
	}
	for _, name := range Files {
		raw, err := readCapped(filepath.Join(dir, name))
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		s.Found = true
		if err != nil {
			continue
		}
		for k, v := range mappedValues(raw) {
			s.Values[k] = v
		}
	}
	return s
}

// readCapped reads at most maxFileBytes of a file and closes it at once.
func readCapped(path string) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(io.LimitReader(f, maxFileBytes))
}

// mappedValues decodes the integer value of each mapped key; any other key's value stays an
// undecoded raw message.
func mappedValues(raw []byte) map[string]int {
	var top map[string]json.RawMessage
	if json.Unmarshal(raw, &top) != nil {
		return nil
	}
	out := map[string]int{}
	for k, entry := range top {
		if !Keys[k] {
			continue
		}
		var e struct {
			Value json.RawMessage `json:"value"`
		}
		if json.Unmarshal(entry, &e) != nil {
			continue
		}
		dec := json.NewDecoder(bytes.NewReader(e.Value))
		dec.UseNumber()
		var n json.Number
		if dec.Decode(&n) != nil {
			continue
		}
		if v, err := n.Int64(); err == nil {
			out[k] = int(v)
		}
	}
	return out
}
