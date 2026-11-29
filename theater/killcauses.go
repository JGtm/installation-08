// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package theater

import (
	"github.com/JGtm/halo-infinite-film-decoder/decfilm"
	"github.com/JGtm/halo-infinite-film-decoder/replay"

	"github.com/llampwall/infinite-theater-3d/internal/build"
)

// KillCause is the cause of one kill, as the replay document's killCauses key lists it: the
// instant on the kill feed's clock, the killer's and the victim's xuid, the nature of the fatal
// damage source and its damage modifier.
type KillCause = build.KillCause

// KillCauses builds the document's killCauses key from the film's killsource decode (the result
// of decfilm.Decode the host already runs for the kill details) and the published replay
// document, so a host adds the key to its own copy of the document without a second decode. The
// gamertag of a kill line resolves to an xuid through the document's roster, and only a killer
// who has a published track gets a cause. It returns nil, and the key stays absent, when the
// decode is nil or does not publish a line-by-line reading. Marshalled under the root key
// "killCauses", the result has the JSON shape the standalone app stores.
func KillCauses(res *decfilm.Result, doc replay.ReplayDocument) []KillCause {
	return build.KillCausesOfDocument(res, doc)
}
