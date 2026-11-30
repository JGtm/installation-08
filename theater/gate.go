// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package theater

import (
	"context"

	"github.com/llampwall/infinite-theater-3d/internal/mapmesh"
)

// BuildGate is the exclusion a host lends the package so that several processes can share one
// Config.DataDir. The package holds it around every build that writes into the folder and tries
// it, without waiting, before every removal; it never decides how the exclusion is kept (a file
// lock, a service, a map in a test) and adds no timeout or path of its own.
//
// A key names the unit being built or removed. It is an opaque string, stable across versions
// of this package, that may hold characters a file name cannot (a colon), so a host that keeps
// its gate in files encodes it first. The keys are:
//
//   - a map's key, as MapUsage.MapKey gives it, for its mesh; with the suffix ".high" for the
//     high-quality build, which is a separate unit;
//   - "variant:" and a match id (also with ".high") for the match's map object layer. A layer
//     build holds "variant-textures" as well, the depot of images the layers share, which a
//     removal also tries before it deletes images;
//   - "recode:" and a match id for the re-decode of the match's replay into its folder, which a
//     removal of the match also tries;
//   - "weapons", "first-person" and "spartan-pieces" for the three libraries (also the unit a
//     stale library's setting aside takes), and "weapon-icons", "hud-icons", "ranks",
//     "backdrop" and "announcer" for the others;
//   - "ekur" for the armor coatings export.
//
// A build takes its own key first and "variant-textures" second, so two builds cannot wait on
// each other.
//
// Once a build holds its keys the package checks again whether its output is already there and
// current, and when it is (another process built it while this one waited) it adopts it and
// builds nothing. A removal that cannot take a key it needs returns ErrBuilding at once, with
// nothing removed. A step that only sets a stale library aside is skipped when its key is held.
//
// With no gate (Config.BuildGate nil) builds and removals run as they do in a process that owns
// the folder alone: the build queue serialises them inside the process and nothing guards
// against another one.
type BuildGate interface {
	// Acquire waits until key is free and takes it. It returns ctx's error when ctx ends first,
	// or the gate's own error; the build then fails with it. release is called exactly once,
	// when the work under key is over, and may be called from another goroutine.
	Acquire(ctx context.Context, key string) (release func(), err error)
	// TryAcquire takes key when it is free right now and never waits. ok is false when another
	// holder, in this process or another, has it.
	TryAcquire(key string) (release func(), ok bool)
}

// BuildFormat is the version of the map and map object layer files this build of the package
// writes, stored in each file's header. A map or layer is current only when its header carries
// exactly this number, older or newer: a file in another format reads StateOutdated and is
// rebuilt in place. A change of it therefore means that every built map and layer of a data
// folder is rebuilt by the next process to ask, and that a process of a version with another
// number rebuilds what this one built, in turn. A host that shares a folder between processes
// compares the numbers before the second one starts building.
const BuildFormat = mapmesh.BuildFormat

// VariantRevision is the version of how a map object layer (a Forge variant's objects) is
// built, stored in the layer's header beside BuildFormat and compared by equality too. A change
// of it rebuilds the layers only; maps are untouched. Two versions of the package with
// different numbers rebuild each other's layers like different BuildFormat values do.
const VariantRevision = mapmesh.VariantRevision
