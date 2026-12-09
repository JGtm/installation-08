// Package himap — terrain_hauteurs.go: the terrain heightmap the volumetric fog measures height from.
//
// LOCAL-CHANGE (infinite-theater-3d, onyx): new file. The game binds the scenario's first `rtrn`
// as cbTerrainConstants (cbuffer key 0x78) for the fog injection; the injection samples its
// height tiles bilinearly and takes `th = position.z + size.z x r`, r the tile's 16-bit value
// (infinite-library docs/research/breaker-volumetric.md "Terrain under the fog (2026-11-30)",
// 262d576b_compute.txt:673-811). This file assembles the same tiles collecteTerrains reads for the
// terrain mesh into one grid, in the orientation assembleTerrain uses (row Resolution - y of a tile
// is world row y), and publishes it in the fog's extras (`terrainFog.heights`).
//
// The grid covers only the tiles the mesh collection read (the map frame), not the terrain's
// whole footprint; the viewer treats a point outside it as outside the terrain (the shader's
// `high`), as the game does for a cell with no resident node.

package himap

import (
	"encoding/base64"
	"encoding/binary"
)

// hauteursTerrainCote: the longest side of the published grid, in samples; a finer level is
// published every k-th sample (a whole stride, so every published sample is one of the tile's).
const hauteursTerrainCote = 512

// HauteursTerrain: a terrain's height grid. Sample (i, j) sits at world (Origine[0] + i x Pas[0],
// Origine[1] + j x Pas[1]); its height is Base + Amplitude x Valeurs[j x Largeur + i] / 65535.
type HauteursTerrain struct {
	ID               uint32
	Origine, Pas     [2]float64
	Largeur, Hauteur int
	Base, Amplitude  float64
	Valeurs          []uint16
}

// hauteursTerrain assembles the tiles of one terrain range into its grid; nil when there is none.
func hauteursTerrain(id uint32, s sourceTerrain, p plageTerrain, tuiles []tuileTerrain) *HauteursTerrain {
	r := s.resolution
	if r < 1 || len(tuiles) == 0 || p.x1 < p.x0 || p.y1 < p.y0 {
		return nil
	}
	n := r + 1
	w, h := (p.x1-p.x0+1)*r+1, (p.y1-p.y0+1)*r+1
	plein := make([]uint16, w*h)
	for _, t := range tuiles {
		if len(t.Hauteurs) != n*n*2 {
			return nil
		}
		for y := 0; y < n; y++ {
			for x := 0; x < n; x++ {
				gx, gy := (t.X-p.x0)*r+x, (t.Y-p.y0)*r+y
				if gx < 0 || gy < 0 || gx >= w || gy >= h {
					continue
				}
				plein[gy*w+gx] = u16(t.Hauteurs, 2*((r-y)*n+x))
			}
		}
	}
	pas := 1
	for (max(w, h)-1)/pas+1 > hauteursTerrainCote {
		pas++
	}
	lw, lh := (w-1)/pas+1, (h-1)/pas+1
	out := &HauteursTerrain{
		ID:      id,
		Origine: [2]float64{p.origine[0] + float64(p.x0*r)*p.pas[0], p.origine[1] + float64(p.y0*r)*p.pas[1]},
		Pas:     [2]float64{p.pas[0] * float64(pas), p.pas[1] * float64(pas)},
		Largeur: lw, Hauteur: lh, Base: s.position[2], Amplitude: s.taille[2],
		Valeurs: make([]uint16, lw*lh),
	}
	for j := 0; j < lh; j++ {
		for i := 0; i < lw; i++ {
			out.Valeurs[j*lw+i] = plein[j*pas*w+i*pas]
		}
	}
	return out
}

// extrasHauteursTerrain renders the grid for the fog's extras: the values as base64 little-endian
// u16, row-major from the origin.
func extrasHauteursTerrain(t *HauteursTerrain) map[string]any {
	if t == nil {
		return nil
	}
	raw := make([]byte, 2*len(t.Valeurs))
	for i, v := range t.Valeurs {
		binary.LittleEndian.PutUint16(raw[2*i:], v)
	}
	return map[string]any{
		"terrain": t.ID, "origin": t.Origine[:], "step": t.Pas[:], "width": t.Largeur, "height": t.Hauteur,
		"base": t.Base, "amplitude": t.Amplitude, "values": base64.StdEncoding.EncodeToString(raw),
	}
}
