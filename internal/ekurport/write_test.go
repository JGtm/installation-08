// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package ekurport

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestWriteArchive: the archive holds every job's files, counted by part, and is the same bytes on
// every run; a file that is there already is refused, and a job's failure is the archive's.
func TestWriteArchive(t *testing.T) {
	var jobs []writeJob
	want := map[string]string{}
	for i := range 50 {
		material := exportFile{fmt.Sprintf("materials/%d.json", i), []byte(fmt.Sprintf(`{"textures":{"Asg":%d}}`, i))}
		a, b := exportFile{fmt.Sprintf("styles/%d_1.json", i), []byte("{}")}, exportFile{fmt.Sprintf("styles/%d_2.json", i), []byte(`{"grime_amount":0.5}`)}
		jobs = append(jobs,
			writeJob{partMaterials, func() ([]exportFile, error) { return []exportFile{material}, nil }},
			writeJob{partStyles, func() ([]exportFile, error) { return []exportFile{a, b}, nil }})
		for _, f := range []exportFile{material, a, b} {
			want[f.rel] = string(f.data)
		}
	}
	dir := t.TempDir()
	first, second := filepath.Join(dir, "1.zip"), filepath.Join(dir, "2.zip")
	counts, size, err := writeArchive(t.Context(), first, jobs)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := writeArchive(t.Context(), second, jobs); err != nil {
		t.Fatal(err)
	}
	z, err := zip.OpenReader(first)
	if err != nil {
		t.Fatal(err)
	}
	defer z.Close()
	var bytesOf int64
	for rel, body := range want {
		got, err := fs.ReadFile(z, rel)
		if err != nil || string(got) != body {
			t.Fatalf("%s = %q, %v; want %q", rel, got, err, body)
		}
		bytesOf += int64(len(body))
	}
	if len(z.File) != len(want) || counts[partMaterials] != 50 || counts[partStyles] != 100 || size != bytesOf {
		t.Errorf("%d files, counts %v, %d bytes; want %d files, %d bytes", len(z.File), counts, size, len(want), bytesOf)
	}
	one, err := os.ReadFile(first)
	if err != nil {
		t.Fatal(err)
	}
	if two, err := os.ReadFile(second); err != nil || !bytes.Equal(one, two) {
		t.Errorf("two archives of the same files differ (%v)", err)
	}
	if _, _, err := writeArchive(t.Context(), first, jobs); !errors.Is(err, fs.ErrExist) {
		t.Errorf("a file that is there already: %v", err)
	}
	broken := errors.New("no such tag")
	jobs = append(jobs, writeJob{partStyles, func() ([]exportFile, error) { return nil, broken }})
	if _, _, err := writeArchive(t.Context(), filepath.Join(dir, "3.zip"), jobs); !errors.Is(err, broken) {
		t.Errorf("a failed job answered %v", err)
	}
}

// A job that panics fails the export with an error instead of ending the process.
func TestWriteArchivePanicBecomesError(t *testing.T) {
	jobs := []writeJob{{part: 0, files: func() ([]exportFile, error) {
		var s []int
		_ = s[0]
		return nil, nil
	}}}
	_, _, err := writeArchive(context.Background(), filepath.Join(t.TempDir(), "export.zip"), jobs)
	if err == nil || !strings.Contains(err.Error(), "panic") {
		t.Fatalf("writeArchive did not report the panic as an error: %v", err)
	}
}
