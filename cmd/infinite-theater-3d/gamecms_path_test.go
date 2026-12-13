// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

// gamecms_path_test.go — a GameCMS path comes from JSON the service sent (a theme or emblem
// name); it never leads out of <data>\gamecms.

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

var hostilePaths = []string{
	"Inventory/../../secret.json",
	"Inventory/Spartan/Emblems/..\\..\\..\\..\\secret.json",
	"Inventory\\..\\x.json",
	"C:/Windows/win.ini",
	"C:\\Windows\\win.ini",
	"Inventory/a/./b.json",
	"Inventory//b.json",
	"Inventory/a\x00b.json",
	"..",
	"",
}

func TestGamecmsPathStaysInTheCache(t *testing.T) {
	root := newFakeStore(t)
	cache := filepath.Join(root.Dir(), "gamecms")
	for _, p := range hostilePaths {
		if _, ok := gamecmsPathChecked(root, p); ok {
			t.Errorf("%q accepted", p)
		}
		got := gamecmsPath(root, p)
		rel, err := filepath.Rel(cache, got)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			t.Errorf("gamecmsPath(%q) = %q, outside %q", p, got, cache)
		}
	}
	if got, ok := gamecmsPathChecked(root, "Inventory/Spartan/Emblems/Foo.json"); !ok ||
		got != filepath.Join(cache, "inventory", "spartan", "emblems", "foo.json") {
		t.Errorf("a plain inventory path = %q, %v", got, ok)
	}
}

// An emblem stem with a parent segment does not read (or fetch) a file outside the emblem folder.
func TestEmblemThemeNameRefusesAStemOutOfTheFolder(t *testing.T) {
	root := newFakeStore(t)
	body := []byte(`{"ThemeName":{"m_identifier":7}}`)
	for rel, p := range map[string]string{
		"secret.json":                          filepath.Join(root.Dir(), "secret.json"),
		"gamecms/inventory/spartan/other.json": gamecmsPath(root, "Inventory/Spartan/other.json"),
	} {
		if err := root.WriteFile(p, body); err != nil {
			t.Fatalf("%s: %v", rel, err)
		}
	}
	fetched := false
	s := newNameplateSource(func(context.Context, string) ([]byte, error) {
		fetched = true
		return body, nil
	})
	for _, stem := range []string{"../other", "..\\other", "..\\..\\..\\..\\secret", "a/b"} {
		if _, ok := s.emblemThemeName(context.Background(), root, stem); ok {
			t.Errorf("stem %q read a file", stem)
		}
	}
	if fetched {
		t.Error("a refused stem reached the service")
	}
	if _, err := os.Stat(filepath.Join(root.Dir(), "secret.json")); err != nil {
		t.Fatal(err)
	}
	if _, ok := s.emblemThemeName(context.Background(), root, "ok"); !ok {
		t.Error("a plain stem is refused")
	}
}
