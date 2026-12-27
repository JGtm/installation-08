// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package texdepot

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// TestStore: an image stored twice is one file named by its content, another image gets its own, and
// a type no GLB carries is refused.
func TestStore(t *testing.T) {
	dir := t.TempDir()
	d := New(dir)
	first, err := d.Store([]byte("same image"), "image/png")
	if err != nil {
		t.Fatal(err)
	}
	again, err := d.Store([]byte("same image"), "image/png")
	if err != nil || again != first {
		t.Fatalf("the same image is %q then %q (%v)", first, again, err)
	}
	other, err := d.Store([]byte("other image"), "image/ktx2")
	if err != nil || other == first {
		t.Fatalf("another image is %q (%v)", other, err)
	}
	if got := d.Counts(); got != (Counts{Files: 2, Bytes: 21, References: 3}) {
		t.Errorf("counts %+v", got)
	}
	if !IsFile(first) || !IsFile(other) || !strings.HasSuffix(first, ".png") || !strings.HasSuffix(other, ".ktx2") {
		t.Errorf("names %q %q", first, other)
	}
	for _, name := range []string{"", "texture-0123456789abcdef.ktx2", first + ".tmp", "../" + first, strings.ToUpper(first), strings.TrimSuffix(first, ".png") + ".glb"} {
		if IsFile(name) {
			t.Errorf("%q is no depot file name", name)
		}
	}
	if _, err = d.Store([]byte("x"), "image/webp"); err == nil {
		t.Error("an unsupported type must be refused")
	}
	if left, _ := filepath.Glob(filepath.Join(dir, "*.tmp")); len(left) != 0 {
		t.Errorf("temporary files left: %v", left)
	}
}

// TestStoreKeepsWholeFile: a whole file of an image's name, from an earlier build, is not written
// again; one cut short is replaced.
func TestStoreKeepsWholeFile(t *testing.T) {
	dir := t.TempDir()
	data := []byte("image of an earlier build")
	name, err := New(dir).Store(data, "image/png")
	if err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, name)
	old := time.Now().Add(-time.Hour).Truncate(time.Second)
	if err := os.Chtimes(file, old, old); err != nil {
		t.Fatal(err)
	}
	if _, err = New(dir).Store(data, "image/png"); err != nil {
		t.Fatal(err)
	}
	if info, err := os.Stat(file); err != nil || !info.ModTime().Equal(old) {
		t.Errorf("a whole file was written again (%v)", err)
	}
	if err := os.WriteFile(file, data[:5], 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err = New(dir).Store(data, "image/png"); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(file); !bytes.Equal(got, data) {
		t.Errorf("a file cut short stayed: %q", got)
	}
}

// TestStoreSharedFolder: models built side by side store the same images at once, through one depot and
// through several of one folder. Each succeeds and every file is whole.
func TestStoreSharedFolder(t *testing.T) {
	dir := t.TempDir()
	images := make([][]byte, 4)
	for i := range images {
		images[i] = bytes.Repeat([]byte{'a' + byte(i), 'm', 'a', 's', 'k'}, 200_000)
	}
	shared := New(dir)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := range 32 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			d := shared
			if i%2 == 0 {
				d = New(dir)
			}
			<-start
			for k := range images {
				if _, err := d.Store(images[(i+k)%len(images)], "image/ktx2"); err != nil {
					t.Error(err)
				}
			}
		}()
	}
	close(start)
	wg.Wait()
	files, _ := os.ReadDir(dir)
	if len(files) != len(images) {
		t.Fatalf("%d files, want %d", len(files), len(images))
	}
	for _, f := range files {
		got, _ := os.ReadFile(filepath.Join(dir, f.Name()))
		if len(got) == 0 || !bytes.Equal(got, images[got[0]-'a']) {
			t.Errorf("%s is torn: %d bytes", f.Name(), len(got))
		}
	}
	if got := shared.Counts(); got.Files != 4 || got.References != 16*4 {
		t.Errorf("counts %+v", got)
	}
}
