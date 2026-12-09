// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package build

// bots.go — the bots the film declares (BOT_METADATA, packet type 12), handed to the replay
// assembly. Without them the assembly could only name a bot through the API scoreboard
// (Participants, `bid(N.0)`), so a film with no match stats (an imported film) published its bots'
// lives without identity and their bodies never reached the roster: on the match 016cf7ba
// (Live Fire, 2 humans and 8 bots) 517 lives on player indexes 2 to 9 stayed unnamed.

import (
	"github.com/JGtm/halo-infinite-film-decoder/decfilm"
	"github.com/JGtm/halo-infinite-film-decoder/replay"
)

// botsOf projects the kill decode's bot roster onto the replay assembly's bot identities:
// the declared slot, the name with the decoder's bot suffix, the bot id the film wrote, the
// declaration intervals and the team the declaration writes. Nil without a kill decode.
func botsOf(ks *decfilm.Result) []replay.BotIdentity {
	if ks == nil || len(ks.Roster.Bots) == 0 {
		return nil
	}
	out := make([]replay.BotIdentity, 0, len(ks.Roster.Bots))
	for _, b := range ks.Roster.Bots {
		id := replay.BotIdentity{
			FilmIndex: b.Slot,
			Name:      b.Name + decfilm.BotSuffix,
			BotID:     b.BotID,
			BotIDLu:   true,
		}
		for _, d := range b.Declarations {
			id.Declarations = append(id.Declarations, [2]uint64{d.FromUS, d.ToUS})
		}
		if b.Team != nil {
			t := *b.Team
			id.Team = &t
		}
		out = append(out, id)
	}
	return out
}
