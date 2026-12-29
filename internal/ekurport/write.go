// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// Piece 5a-1 of the Ekur port: write the five parts the coating builders read to a zip
// file, in the exact layout Ekur uses. Open the tag index on a deploy root, reproduce
// globals.json, visor_data.json, stylelists/, styles/, and materials/ from the installed
// game, and write them to disk.
//
// The stylelist display names (the `name` field) come from the game's string table; the
// current modules carry none, so names fall back to the string id as a signed decimal.
// That is the only field a strings map would change, and it is not one the builders read
// (they use the default-style reference and each style's reference, keyed by id).
package ekurport

import (
	"archive/zip"
	"bytes"
	"compress/flate"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"hash/crc32"
	"maps"
	"os"
	"slices"
	"strconv"
	"sync"

	"github.com/llampwall/infinite-theater-3d/internal/parallel"
)

// ExportStats reports the parts WriteExport produced: one file per entry for the three
// directories, and 1 each for the two singletons; Bytes is their total before compression.
type ExportStats struct {
	Globals    int   `json:"globals"`
	Visor      int   `json:"visor"`
	StyleLists int   `json:"stylelists"`
	Styles     int   `json:"styles"`
	Materials  int   `json:"materials"`
	Bytes      int64 `json:"bytes"`
}

// part indexes the per-part file counts WriteExport tallies.
const (
	partGlobals = iota
	partVisor
	partStyleLists
	partStyles
	partMaterials
	numParts
)

// Tag ids of the two singleton exports (coating globals and visor).
const (
	coatingGlobalsTagID = 680672300
	visorTagID          = -1260457915
)

// writeJob names the part it feeds and lazily produces the files it writes.
type writeJob struct {
	part  int
	files func() ([]exportFile, error)
}

// exportFile is one file a job writes: its path in the export and its bytes.
type exportFile struct {
	rel  string
	data []byte
}

// WriteExport opens the tag index on deployRoot, reproduces the five Ekur export parts,
// and writes them into the new zip file archive in the layout the builders read:
// globals.json, visor_data.json, stylelists/<id>.json, styles/<ref>.json,
// materials/<id>.json. The material files carry only textures and style_info, the two
// fields the builders read.
//
// One archive, never loose files: they are ~52,000 of about 2 KB each, and creating them took
// most of the export's time (50 s in all on a six-core laptop).
func WriteExport(ctx context.Context, deployRoot, archive string) (ExportStats, error) {
	idx, err := OpenTagIndex(deployRoot)
	if err != nil {
		return ExportStats{}, err
	}
	defer idx.Close()

	cmsw, err := decodeCoatingSwatches(idx)
	if err != nil {
		return ExportStats{}, err
	}
	mwsw, err := decodeMaterialSwatches(idx)
	if err != nil {
		return ExportStats{}, err
	}
	mwpl, err := decodePalettes(idx)
	if err != nil {
		return ExportStats{}, err
	}

	jobs := make([]writeJob, 0, 52000)
	jobs = append(jobs,
		writeJob{partGlobals, func() ([]exportFile, error) {
			root, err := rootOf(idx, coatingGlobalsTagID)
			if err != nil {
				return nil, err
			}
			lay, err := ReadCoatingGlobals(root)
			if err != nil {
				return nil, err
			}
			v, err := ProcessCoatingGlobals(lay, cmsw)
			if err != nil {
				return nil, err
			}
			return oneFile("globals.json", v)
		}},
		writeJob{partVisor, func() ([]exportFile, error) {
			root, err := rootOf(idx, visorTagID)
			if err != nil {
				return nil, err
			}
			lay, err := ReadVisor(root)
			if err != nil {
				return nil, err
			}
			v, err := ProcessVisor(lay, mwsw)
			if err != nil {
				return nil, err
			}
			return oneFile("visor_data.json", v)
		}},
	)

	for _, id := range idx.IDs("rucs") {
		jobs = append(jobs, writeJob{partStyleLists, func() ([]exportFile, error) {
			root, err := rootOf(idx, id)
			if err != nil {
				return nil, err
			}
			lay, err := ReadRuntimeCoatingStyles(root)
			if err != nil {
				return nil, err
			}
			return oneFile("stylelists/"+idName(id)+".json", ProcessRuntimeCoatingStyles(lay, nil))
		}})
	}
	for _, id := range idx.IDs("mwsy") {
		jobs = append(jobs, writeJob{partStyleLists, func() ([]exportFile, error) {
			root, err := rootOf(idx, id)
			if err != nil {
				return nil, err
			}
			lay, err := ReadMaterialStyles(root)
			if err != nil {
				return nil, err
			}
			list, _, err := ProcessMaterialCoatings(id, lay, mwpl, mwsw, nil)
			if err != nil {
				return nil, err
			}
			return oneFile("stylelists/"+idName(id)+".json", list)
		}})
	}

	for _, id := range idx.IDs("rucy") {
		jobs = append(jobs, writeJob{partStyles, func() ([]exportFile, error) {
			root, err := rootOf(idx, id)
			if err != nil {
				return nil, err
			}
			lay, err := ReadRuntimeCoatingStyle(root)
			if err != nil {
				return nil, err
			}
			co, err := ProcessRuntimeCoatings(lay, cmsw)
			if err != nil {
				return nil, err
			}
			return oneFile("styles/"+idName(id)+".json", co)
		}})
	}
	for _, id := range idx.IDs("mwsy") {
		jobs = append(jobs, writeJob{partStyles, func() ([]exportFile, error) {
			root, err := rootOf(idx, id)
			if err != nil {
				return nil, err
			}
			lay, err := ReadMaterialStyles(root)
			if err != nil {
				return nil, err
			}
			_, styles, err := ProcessMaterialCoatings(id, lay, mwpl, mwsw, nil)
			if err != nil {
				return nil, err
			}
			out := make([]exportFile, 0, len(styles))
			for _, ref := range slices.Sorted(maps.Keys(styles)) {
				file, err := oneFile("styles/"+ref+".json", styles[ref])
				if err != nil {
					return nil, err
				}
				out = append(out, file...)
			}
			return out, nil
		}})
	}

	for _, id := range idx.IDs("mat ") {
		jobs = append(jobs, writeJob{partMaterials, func() ([]exportFile, error) {
			root, err := rootOf(idx, id)
			if err != nil {
				return nil, err
			}
			lay, err := ReadMaterial(root)
			if err != nil {
				return nil, err
			}
			co, err := ProcessMaterial(lay)
			if err != nil {
				return nil, err
			}
			return oneFile("materials/"+idName(id)+".json", co)
		}})
	}

	counts, size, err := writeArchive(ctx, archive, jobs)
	if err != nil {
		return ExportStats{}, err
	}
	return ExportStats{
		Globals:    counts[partGlobals],
		Visor:      counts[partVisor],
		StyleLists: counts[partStyleLists],
		Styles:     counts[partStyles],
		Materials:  counts[partMaterials],
		Bytes:      size,
	}, nil
}

// decodeCoatingSwatches decodes every "cmsw" tag in the index.
func decodeCoatingSwatches(idx *TagIndex) (map[int32]*CoatingSwatchLayout, error) {
	ids := idx.IDs("cmsw")
	out := make(map[int32]*CoatingSwatchLayout, len(ids))
	for _, id := range ids {
		root, err := rootOf(idx, id)
		if err != nil {
			return nil, fmt.Errorf("ekurport: cmsw %d: %w", id, err)
		}
		lay, err := ReadCoatingSwatch(root)
		if err != nil {
			return nil, fmt.Errorf("ekurport: cmsw %d: %w", id, err)
		}
		out[id] = lay
	}
	return out, nil
}

// decodeMaterialSwatches decodes every "mwsw" tag in the index.
func decodeMaterialSwatches(idx *TagIndex) (map[int32]*MaterialSwatchLayout, error) {
	ids := idx.IDs("mwsw")
	out := make(map[int32]*MaterialSwatchLayout, len(ids))
	for _, id := range ids {
		root, err := rootOf(idx, id)
		if err != nil {
			return nil, fmt.Errorf("ekurport: mwsw %d: %w", id, err)
		}
		lay, err := ReadMaterialSwatch(root)
		if err != nil {
			return nil, fmt.Errorf("ekurport: mwsw %d: %w", id, err)
		}
		out[id] = lay
	}
	return out, nil
}

// decodePalettes decodes every "mwpl" tag in the index.
func decodePalettes(idx *TagIndex) (map[int32]*MaterialPaletteLayout, error) {
	ids := idx.IDs("mwpl")
	out := make(map[int32]*MaterialPaletteLayout, len(ids))
	for _, id := range ids {
		root, err := rootOf(idx, id)
		if err != nil {
			return nil, fmt.Errorf("ekurport: mwpl %d: %w", id, err)
		}
		lay, err := ReadMaterialPalette(root)
		if err != nil {
			return nil, fmt.Errorf("ekurport: mwpl %d: %w", id, err)
		}
		out[id] = lay
	}
	return out, nil
}

// rootOf extracts id, parses it, and returns the main struct.
func rootOf(idx *TagIndex, id int32) (Struct, error) {
	raw, err := idx.Extract(id)
	if err != nil {
		return Struct{}, err
	}
	tag, err := ParseTag(raw)
	if err != nil {
		return Struct{}, err
	}
	return tag.Root()
}

// idName is a tag id's file-name stem: the id as a signed decimal.
func idName(id int32) string { return strconv.FormatInt(int64(id), 10) }

// oneFile marshals v compactly and names the single file a job writes.
func oneFile(rel string, v any) ([]exportFile, error) {
	data, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	return []exportFile{{rel: rel, data: data}}, nil
}

// packedFile is one file of the archive, compressed.
type packedFile struct {
	header *zip.FileHeader
	data   []byte
}

// deflaters are the workers' compressors: a new one per file would cost more than the file. The
// fastest level is the one whose reset between two small files is free.
var deflaters = sync.Pool{New: func() any {
	d, _ := flate.NewWriter(nil, flate.BestSpeed) // fails on an unknown level only
	return d
}}

// pack compresses one file.
func pack(f exportFile) (packedFile, error) {
	d := deflaters.Get().(*flate.Writer)
	defer deflaters.Put(d)
	var out bytes.Buffer
	d.Reset(&out)
	_, err := d.Write(f.data)
	if err = errors.Join(err, d.Close()); err != nil {
		return packedFile{}, fmt.Errorf("ekurport: compress %s: %w", f.rel, err)
	}
	return packedFile{data: out.Bytes(), header: &zip.FileHeader{Name: f.rel, Method: zip.Deflate, CRC32: crc32.ChecksumIEEE(f.data),
		CompressedSize64: uint64(out.Len()), UncompressedSize64: uint64(len(f.data))}}, nil
}

// writeArchive makes every job's files on the build's workers, then writes them into the new zip file
// path (one that exists is refused) in the jobs' order: the same game gives the same bytes. It returns
// each part's file count and the bytes before compression.
func writeArchive(ctx context.Context, path string, jobs []writeJob) (counts [numParts]int, size int64, err error) {
	packed := make([][]packedFile, len(jobs))
	err = parallel.Run(ctx, parallel.Sequence(len(jobs)), parallel.WorkersFor(ctx), nil, func(_ context.Context, i int) error {
		files, err := jobs[i].files()
		if err != nil {
			return err
		}
		packed[i] = make([]packedFile, len(files))
		for k, f := range files {
			if packed[i][k], err = pack(f); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return counts, 0, err
	}
	out, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		return counts, 0, err
	}
	z := zip.NewWriter(out)
	for i, files := range packed {
		for _, f := range files {
			w, err := z.CreateRaw(f.header)
			if err == nil {
				_, err = w.Write(f.data)
			}
			if err != nil {
				return counts, 0, errors.Join(err, out.Close())
			}
			counts[jobs[i].part]++
			size += int64(f.header.UncompressedSize64)
		}
	}
	return counts, size, errors.Join(z.Close(), out.Close())
}
