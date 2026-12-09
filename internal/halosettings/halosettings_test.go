// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package halosettings

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

// The files' own shape (Jordan's, 2026-12-01): only the mapped keys come back, a string value
// ("Low") or a non-mapped key (the voice device hash) never does.
func TestReadReturnsOnlyMappedKeys(t *testing.T) {
	dir := t.TempDir()
	write := func(name, body string) {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("SpecControlSettings.json", `{
		"spec_control_field_of_view": {"version": 0, "value": 108},
		"spec_control_sharpening": {"version": 0, "value": 100},
		"hud_opacity": {"version": 0, "value": 100},
		"enemy_ui_color": {"version": 0, "value": 0},
		"friendly_ui_color": {"version": 0, "value": 3},
		"observer_team_1_color": {"version": 0, "value": 7},
		"observer_team_2_color": {"version": 0, "value": 15},
		"spec_control_voice_input_device_id_hash": {"version": 0, "value": 123456789},
		"spec_control_basic": {"version": 0, "value": "Low"}
	}`)
	write("SpecControlMPSettings.json", `{
		"event_feed_background_mode": {"version": 0, "value": 1},
		"event_feed_background_opacity": {"version": 0, "value": 50},
		"navpoint_opacity": {"version": 0, "value": 70}
	}`)
	got := Read(dir)
	want := Settings{Found: true, Values: map[string]int{
		"spec_control_field_of_view":    108,
		"spec_control_sharpening":       100,
		"hud_opacity":                   100,
		"enemy_ui_color":                0,
		"friendly_ui_color":             3,
		"observer_team_1_color":         7,
		"observer_team_2_color":         15,
		"event_feed_background_mode":    1,
		"event_feed_background_opacity": 50,
		"navpoint_opacity":              70,
	}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Read = %+v, want %+v", got, want)
	}
}

// Game audio: Jordan's own values (2026-12-07) come back; a file without them yields none of them.
func TestReadGameAudioKeys(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "SpecControlSettings.json"), []byte(`{
		"spec_control_dynamic_range": {"version": 0, "value": 1},
		"spec_control_master_volume": {"version": 0, "value": 10},
		"spec_control_music_volume": {"version": 0, "value": 1},
		"spec_control_dialog_volume": {"version": 0, "value": 5},
		"spec_control_sfx_volume": {"version": 0, "value": 10},
		"spec_control_hit_detection_volume": {"version": 0, "value": 10},
		"spec_control_ambience_volume": {"version": 0, "value": 3},
		"spec_control_menu_music_volume": {"version": 0, "value": 7},
		"spec_control_speaker_type": {"version": 0, "value": 2}
	}`), 0o600); err != nil {
		t.Fatal(err)
	}
	got := Read(dir)
	want := map[string]int{
		"spec_control_dynamic_range":        1,
		"spec_control_master_volume":        10,
		"spec_control_music_volume":         1,
		"spec_control_dialog_volume":        5,
		"spec_control_sfx_volume":           10,
		"spec_control_hit_detection_volume": 10,
		"spec_control_ambience_volume":      3,
	}
	if !reflect.DeepEqual(got.Values, want) {
		t.Fatalf("Read = %+v, want %+v", got.Values, want)
	}

	none := t.TempDir()
	if err := os.WriteFile(filepath.Join(none, "SpecControlSettings.json"), []byte(`{"hud_opacity":{"version":0,"value":100}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	gotNone := Read(none)
	for k := range want {
		if _, ok := gotNone.Values[k]; ok {
			t.Fatalf("Read(no game-audio keys) unexpectedly has %q", k)
		}
	}
}

// No folder, or a folder without the files: nothing found, nothing returned.
func TestReadWithoutFiles(t *testing.T) {
	for _, dir := range []string{"", filepath.Join(t.TempDir(), "absent"), t.TempDir()} {
		got := Read(dir)
		if got.Found || len(got.Values) != 0 {
			t.Fatalf("Read(%q) = %+v, want nothing", dir, got)
		}
	}
}

// A malformed file counts as found and contributes nothing; the other file still reads.
func TestReadMalformedFile(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "SpecControlSettings.json"), []byte("{not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "SpecControlMPSettings.json"), []byte(`{"event_feed_background_opacity":{"value":40}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	got := Read(dir)
	if !got.Found || len(got.Values) != 1 || got.Values["event_feed_background_opacity"] != 40 {
		t.Fatalf("Read = %+v", got)
	}
}
