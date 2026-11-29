// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapexport

import "github.com/JGtm/halo-infinite-map-images/himap"

// Layout numbers of the tag format (record sizes, field offsets), as measured on the game files
// and read by github.com/JGtm/halo-infinite-map-images/himap (AGPL-3.0, JGtm), which keeps them
// unexported: the brick publishes the tag readers, not the numbers they read with. They are
// facts about the files; a reader that walks a tag itself sets them here.

// Tag header tables: the size of one entry of each, and the section a data block lives in.
const (
	depEntrySize    = 0x18
	blockEntrySize  = 0x10
	structEntrySize = 0x20
	// sectionRessource is the section of the data blocks that hold resource data (the third:
	// header, tag data, resource data).
	sectionRessource = 2
)

// A tag reference: the GlobalID sits 8 bytes into the field, the fourCC of its group 0xc bytes
// after the GlobalID. A TagBlock field holds its element count at +16, after a 16-byte pointer.
const (
	refOffGlobalID      = 8
	refOffGroupe        = 0xc
	tagBlockCountOffset = 16
)

// Render model (`mode`) root fields and the records of a `rtgo` or `mode` mesh.
const (
	modeOffRegions       = 40
	modeOffNodes         = 64
	modeOffSections      = 192
	modeOffBoundingBoxes = 232

	sectionStride      = 60   // one mesh of the Sections block
	vertexDescStride   = 80   // one vertex buffer descriptor
	lodOffVertexBuffer = 0x64 // the vertex buffer slots of a LOD render data record

	// vertexUsagePosition and vertexStridePosition identify the buffer of the POSITIONS: its
	// usage and its stride of 8 bytes (four u16, the fourth null).
	vertexUsagePosition  = 10
	vertexStridePosition = 8
)

// A `bitm` tag: the Bitmaps block at the root, and the fields of one bitmap record.
const (
	bitmOffBitmaps  = 0xD4
	bitmapStride    = 40
	bitmapOffLarg   = 0x00
	bitmapOffHaut   = 0x02
	bitmapOffFormat = 0x08
)

// groupesSautForge lists the groups of a Forge object definition whose `food` carries no direct
// `rtgo` reference, in the order of their frequency measured on Vagabond (963 objects through
// `bloc`, 173 through `scen`, 9 through `mach`).
var groupesSautForge = []string{himap.GroupeBloc, "scen", "mach"}
