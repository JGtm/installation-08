// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weaponicons

// ping_navpoint.go — THE PING MARKER, read from its navpoint tag.
//
// A ping draws a diamond at the pinged spot with its distance (census of the install's 60 `nvpt`
// tags, 2026-11-27):
//
//   - `nvpt` ded60b90, the ping: four images of the sprite `bitm` 146f04a7 (a fill at alpha
//     0.2, a small diamond in navpoint_black, the outline, and the "!" glyph, all in the navpoint
//     color named "enemy"), the off-screen arrow, and a text group 65 UI units above holding the
//     distance (Normative Pro Italic, size 38) and the name. Its state group of eight states named
//     "1" to "8" plays the image animations that swap the glyph for the stack count (the sprite's
//     frames 5 to 12 are "2" to "9+"); those animations are not decoded, so the glyph stays "!".
//   - Jordan's shot 23 shows it on enemy pings in the enemy team's color with a white "!"; his
//     note on it says a ping without an enemy shows the same diamond in white. INFERRED: the
//     "enemy" color is bound per ping. The only other diamond navpoint, `nvpt` d5c06552 (`bitm`
//     0fd2faee), draws in an orange (#ff8b03) with a countdown: not a ping, left out.
//
// Each element's z-order is its word +0x0c (the enemy's fill 0, small diamond 1, outline 2,
// glyph 5), its size +0x10/+0x14 in a 2160-unit screen, its color name +0x18, its alpha +0x1c,
// its scale +0x34, its bitmap +0x44 and its frame +0x58 — the fields the pad navpoint's reader
// (navpoint_hex.go) checks on the hex badge.

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sort"

	"github.com/llampwall/infinite-theater-3d/internal/announcer"
)

const (
	pingEnemyNavpoint = 0xded60b90
	pingEnemySprite   = 0x146f04a7

	pingFontItalic      = 0x6d7f8947 // "normative_pro_italic"
	navpointBlack       = 0x11db60a7 // "navpoint_black"
	pingDistanceElement = 0x8b5e436e // the distance number, as on the pad navpoint
	navpointWhite       = 0x5512b7ab // "navpoint_white"
)

// PingLayer is one image of a ping's diamond.
type PingLayer struct {
	NavpointSprite
	// Role names the image: "fill", "inner", "outline", "thin" or "glyph".
	Role string `json:"role"`
	// Z is the element's draw order (higher on top).
	Z     int     `json:"z"`
	Alpha float32 `json:"alpha"`
	Scale float32 `json:"scale"`
	// Color is the navpoint color the element names at +0x18: "enemy", "black", or "" (white).
	Color string `json:"color,omitempty"`
	// Color2 is the second color name, at +0x20 ("white", or the table's hex id of an unnamed one).
	// Jordan's shot 23 shows the enemy ping's "!", the one element whose Color2 is navpoint_white,
	// drawn white: INFERRED, the second color when set is the one drawn.
	Color2 string `json:"color2,omitempty"`
}

// PingNavpoint is one ping marker.
type PingNavpoint struct {
	Layers []PingLayer    `json:"layers"`
	Arrow  NavpointSprite `json:"arrow"`
	// ArrowOffset is the arrow element's word +0x5c (60 UI units): INFERRED to be its distance from
	// the marker's center along its direction.
	ArrowOffset float32 `json:"arrowOffset"`
	// DistanceOffsetY is the distance's group offset from the diamond's center (UI units,
	// negative up), DistanceSize its font size and DistanceFont its face.
	DistanceOffsetY float32 `json:"distanceOffsetY"`
	DistanceSize    uint32  `json:"distanceSize"`
	DistanceFont    string  `json:"distanceFont"`
}

// PingNavpoints are the ping marker and the navpoint colors it names.
type PingNavpoints struct {
	Enemy  PingNavpoint      `json:"enemy"`
	Colors map[string]string `json:"colors"`
}

// pingElementSpec is an element a ping navpoint must carry, with the frame it must show.
type pingElementSpec struct {
	name  uint32
	role  string
	frame int
}

// pingSpec is what each ping navpoint is checked against: its sprite, its images, its arrow, and
// the group and element of its distance number.
type pingSpec struct {
	tag, sprite uint32
	images      []pingElementSpec
	arrow       uint32
	numberGroup int
	numberFont  uint32
	fontFace    string
	filePrefix  string
}

var pingSpecs = map[string]pingSpec{
	"enemy": {
		tag: pingEnemyNavpoint, sprite: pingEnemySprite,
		images: []pingElementSpec{{0x40892f58, "fill", 1}, {0x7965fe31, "inner", 2}, {0x33dc8b34, "outline", 3}, {0x4fae6000, "glyph", 4}},
		arrow:  0xdaf20cc5, numberGroup: 2, numberFont: pingFontItalic, fontFace: "Normative Pro Italic", filePrefix: "PingEnemy",
	},
}

// pingFileStems lists the image stems the ping build writes, for the HUD route's allow-list.
func pingFileStems() []string {
	var out []string
	for _, s := range pingSpecs {
		for _, e := range s.images {
			out = append(out, s.filePrefix+"-"+e.role)
		}
		out = append(out, s.filePrefix+"-arrow")
	}
	sort.Strings(out)
	return out
}

// ReadPingNavpoint reads one ping navpoint's images, arrow and distance number from its tag,
// checking each element's identity, bitmap and frame.
func ReadPingNavpoint(tag []byte, spec pingSpec) (PingNavpoint, error) {
	var p PingNavpoint
	w, err := openWeapTag(tag)
	if err != nil {
		return p, err
	}
	root, err := w.rootBlock()
	if err != nil {
		return p, err
	}
	u := func(i int) uint32 { return binary.LittleEndian.Uint32(tag[i:]) }
	f := func(i int) float32 { return math.Float32frombits(u(i)) }
	enemy := announcer.StringID("enemy")
	groups := w.childBlock(root, 0x44)
	ga, gs := w.blockAbs(groups)
	if ga < 0 || gs%navGroupSize != 0 || gs/navGroupSize <= spec.numberGroup {
		return p, fmt.Errorf("ping navpoint %08x: unexpected groups", spec.tag)
	}
	found := map[string]bool{}
	for g := 0; g*navGroupSize < gs; g++ {
		ia, is := w.blockAbs(w.childBlock(groups, g*navGroupSize+navGroupImages))
		for _, e := range spec.images {
			x, ok := navElement(tag, ia, is, navElementSize, e.name)
			if ia < 0 || !ok {
				continue
			}
			if u(x+0x44) != spec.sprite || int(int32(u(x+0x58))) != e.frame {
				return p, fmt.Errorf("ping navpoint %08x: element %08x shows %08x frame %d", spec.tag, e.name, u(x+0x44), int32(u(x+0x58)))
			}
			l := PingLayer{
				NavpointSprite: NavpointSprite{Frame: e.frame, Width: f(x + 0x10), Height: f(x + 0x14)},
				Role:           e.role, Z: int(int32(u(x + 0x0c))), Alpha: f(x + 0x1c), Scale: f(x + 0x34),
			}
			switch c2 := u(x + 0x20); c2 {
			case 0, 0xffffffff, 0xbcbcbcbc:
			case navpointWhite:
				l.Color2 = "white"
			default:
				l.Color2 = fmt.Sprintf("%08x", c2)
			}
			switch u(x + 0x18) {
			case enemy:
				l.Color = "enemy"
			case navpointBlack:
				l.Color = "black"
			}
			p.Layers = append(p.Layers, l)
			found[e.role] = true
		}
		ra, rs := w.blockAbs(w.childBlock(groups, g*navGroupSize+navGroupRotated))
		if x, ok := navElement(tag, ra, rs, navRotatedSize, spec.arrow); ra >= 0 && ok && u(x+0x44) == navpointArrowBmp {
			p.Arrow = NavpointSprite{Frame: int(int32(u(x + 0x58))), Width: f(x + 0x10), Height: f(x + 0x14)}
			p.ArrowOffset = f(x + 0x5c)
			found["arrow"] = true
		}
	}
	if len(found) != len(spec.images)+1 {
		return p, fmt.Errorf("ping navpoint %08x: %d of %d elements found", spec.tag, len(found), len(spec.images)+1)
	}
	sort.SliceStable(p.Layers, func(i, j int) bool { return p.Layers[i].Z < p.Layers[j].Z })
	// The distance is element 8b5e436e of the number group (the location ping's group also holds
	// a countdown, 2bd5a6c9 in Industry Demi).
	ba, bs := w.blockAbs(w.childBlock(groups, spec.numberGroup*navGroupSize+0x44))
	na, ok := navElement(tag, ba, bs, navElementSize, pingDistanceElement)
	if ba < 0 || !ok || u(na+navTextFontOffset) != spec.numberFont {
		return p, fmt.Errorf("ping navpoint %08x: unexpected distance number", spec.tag)
	}
	p.DistanceOffsetY = f(ga + spec.numberGroup*navGroupSize + 0x10)
	p.DistanceSize = u(na + 0x44)
	p.DistanceFont = spec.fontFace
	return p, nil
}

// buildPingNavpoints reads the ping navpoint, writes each image frame as a PNG in the HUD set
// and ping-navpoint.json beside them. It returns the files written and their bytes.
func buildPingNavpoints(ix *tagIndex, out string) (int, int, error) {
	var all PingNavpoints
	files, bytes := 0, 0
	for _, kind := range []string{"enemy"} {
		spec := pingSpecs[kind]
		ref, ok := pickRef(ix.byID[spec.tag])
		if !ok {
			return 0, 0, fmt.Errorf("ping navpoint %08x not found", spec.tag)
		}
		tag, err := ix.extract(ref)
		if err != nil {
			return 0, 0, err
		}
		p, err := ReadPingNavpoint(tag, spec)
		if err != nil {
			return 0, 0, err
		}
		write := func(bitmap uint32, s *NavpointSprite, file string) error {
			r, ok := pickRef(ix.byID[bitmap])
			if !ok {
				return fmt.Errorf("ping bitmap %08x not found", bitmap)
			}
			m, err := ix.open(r.Module)
			if err != nil {
				return err
			}
			fe, ok := ix.byEntry[r.Module][r.Entry]
			if !ok {
				return fmt.Errorf("ping bitmap %08x: entry %d out of range", bitmap, r.Entry)
			}
			src, err := decodeBitmapLayer(m, fe, s.Frame)
			if err != nil {
				return fmt.Errorf("ping bitmap %08x frame %d: %w", bitmap, s.Frame, err)
			}
			s.File = file
			n, by, err := writeHudFile(out, file, fitDown(src, 128))
			files += n
			bytes += by
			return err
		}
		for i := range p.Layers {
			if err := write(spec.sprite, &p.Layers[i].NavpointSprite, spec.filePrefix+"-"+p.Layers[i].Role+".png"); err != nil {
				return 0, 0, err
			}
		}
		if err := write(navpointArrowBmp, &p.Arrow, spec.filePrefix+"-arrow.png"); err != nil {
			return 0, 0, err
		}
		all.Enemy = p
	}
	// The navpoint colors the markers name, from the navpoint color table (`cure` fa443766);
	// absent names stay absent and the view uses its own team colors.
	all.Colors = map[string]string{}
	if ref, ok := pickRef(ix.byID[navpointColorTable]); ok {
		if tag, err := ix.extract(ref); err == nil {
			if cs, err := readCureColors(tag); err == nil {
				names := map[string]uint32{"enemy": announcer.StringID("enemy"), "black": navpointBlack, "white": navpointWhite}
				for _, p := range []PingNavpoint{all.Enemy} {
					for _, l := range p.Layers {
						var id uint32
						if _, err := fmt.Sscanf(l.Color2, "%08x", &id); err == nil && len(l.Color2) == 8 {
							names[l.Color2] = id
						}
					}
				}
				for name, id := range names {
					if v, ok := cs[id]; ok {
						all.Colors[name] = v
					}
				}
			}
		}
	}
	raw, err := json.Marshal(all)
	if err != nil {
		return 0, 0, err
	}
	if err := os.WriteFile(filepath.Join(out, "ping-navpoint.json"), append(raw, '\n'), 0o600); err != nil {
		return 0, 0, err
	}
	return files + 1, bytes + len(raw) + 1, nil
}
