// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package grammar

// LOCAL-CHANGE (infinite-theater-3d, nit-shots): the fire channel reads the fire records AFTER the
// head of the message list, and keeps a truncated head record.

import (
	"encoding/hex"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar/lecture"
)

// paquetListe0d4244de is a real delta packet of 0d4244de (chunk TS 5879926027): its view A holds a
// `PlayerGameEventSmall` (82) at the head, then an `action_weapon_fire` (36) whose message starts at
// bit 88, which the single read of view A crossed in full. Before the change, that shot was never
// read: 178 such records on 0d4244de, 1 729 on ec3a25f8.
const paquetListe0d4244de = "e900000025ef4008000000a4c5a8400a2d59b889a8592cf3eec44c19a0f0d0063445fb41fbb4828e80e10820080a81ed0802511125001155640be2e3fdef02442c8cf2106001160c77bfa4491142400155902f164fff1c0fb02367c71cb5e0022488b52800aacbc05fb4dfbad8240190e80c3acfbbe4480dca00852fb4d2eca16df2fc019a016d1977109d44203afbe0816bef8207bf3e082e833820fbe9a000"

func TestCanalDesTirsLitLeTirApresLaTete(t *testing.T) {
	pay, err := hex.DecodeString(paquetListe0d4244de)
	if err != nil {
		t.Fatal(err)
	}
	p := &lecture.Paquet{Chunk: 3, Index: 7, TS: 5879926027, Payload: pay}
	p.VueA.Genres = []uint8{82, TypeTirArme}
	p.VueA.Etat = lecture.VueTerminee
	p.VueA.PremierPresume = 2
	p.VueA.Tirs = []uint32{88}
	c := &canalDesTirs{}
	c.Tete(p)
	if len(c.out) != 1 {
		t.Fatalf("events = %+v, want the one fire record after the head", c.out)
	}
	e := c.out[0]
	want := FireEvent{Chunk: 3, PacketIndex: 7, TimestampUS: 5879926027, FilmIndex: 5, HasShooter: true,
		FireNumber: 64, Unit: UnitRef{Present: true, Slot: 557, Gen: 1, Probe: true},
		WeaponID: 0x6ACDC44D42C9679F, Rank: 1}
	if e != want {
		t.Errorf("event = %+v\nwant    %+v", e, want)
	}
}

// TestCanalDesTirsGardeLaTeteTronquee: a fire record at the head whose header runs past the payload
// is kept, flagged, with its instant (it was dropped).
func TestCanalDesTirsGardeLaTeteTronquee(t *testing.T) {
	// config 1, continuation 1, genre 36 (7 bits, LSB first), then nothing: the header overflows.
	pay := []byte{0x93, 0x00}
	p := &lecture.Paquet{Chunk: 1, Index: 2, TS: 42, Payload: pay}
	p.VueA.Genres = []uint8{TypeTirArme}
	c := &canalDesTirs{}
	c.Tete(p)
	if len(c.out) != 1 || !c.out[0].Truncated || c.out[0].TimestampUS != 42 || c.out[0].HasShooter {
		t.Fatalf("events = %+v, want one truncated record at 42 without a shooter", c.out)
	}
}
