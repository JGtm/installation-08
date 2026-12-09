// LOCAL-CHANGE (infinite-theater-3d): log and error strings translated to English.
package replay

// document_knockbacks.go — LES POUSSÉES D'ÉQUIPEMENT (le répulseur), datées et attribuées par la
// liste d'événements du film (schéma 94).
//
// CE QUE C'EST. Le film écrit une poussée comme une PAIRE de messages de la vue A
// (grammar/vue_a_poussees.go) : `EquipmentObjectKnockedBack` (105) nomme l'objet poussé et l'unité
// qui pousse, puis `EquipmentKnockbackPlayer` (104), à sa suite dans la même liste, nomme le joueur
// poussé et porte l'impulsion qui lui est appliquée. Ce calque publie la paire sur l'axe de frames :
// QUI est poussé, PAR QUI, QUAND, et la vitesse imposée. Un 104 sans son 105 n'est pas publié
// (`coverage.knockbacks.unpaired`).
//
// CE QUE ÇA NE DONNE PAS. Un usage du répulseur qui ne pousse aucun joueur (dans le vide, ou sur
// un objet seul) n'écrit pas de 104 : il n'est pas ici. Une liste dont la lecture s'arrête avant
// ses messages de poussée ne les rend pas non plus.

import (
	"context"
	"fmt"
	"log/slog"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// Knockback est UNE poussée, sur l'axe de frames du document.
type Knockback struct {
	// T est l'index de frame du paquet qui écrit la paire, sur le même axe que Point.T. La piste
	// du joueur poussé accélère dans les trois frames qui suivent.
	T int `json:"t"`
	// Slot désigne la Track du joueur poussé.
	Slot uint32 `json:"slot"`
	// By désigne la Track de l'unité qui pousse ; absent quand le 105 ne la nomme pas ou que sa
	// piste n'est pas publiée (`coverage.knockbacks.withoutAuthor`).
	By *uint32 `json:"by,omitempty"`
	// VX/VY/VZ est la vitesse imposée au joueur poussé, en m/s, mêmes axes que Point.X/Y/Z. Présents
	// sur toute poussée publiée : un 104 sans impulsion n'est pas publié (`withoutImpulse`).
	VX *float32 `json:"vx,omitempty"`
	VY *float32 `json:"vy,omitempty"`
	VZ *float32 `json:"vz,omitempty"`
}

// KnockbackCoverage dit ce que le calque a lu et ce qu'il a écarté.
type KnockbackCoverage struct {
	// Read104 et Read105 : messages des deux genres lus dans les vues A du film.
	Read104 int `json:"read104"`
	Read105 int `json:"read105"`
	// Paired : les 104 précédés de leur 105 — les poussées lues ; Unpaired : les autres.
	Paired   int `json:"paired"`
	Unpaired int `json:"unpaired"`
	// Published : les poussées publiées dans le document.
	Published int `json:"published"`
	// BeforeOrigin : poussées antérieures à la première frame — écartées.
	BeforeOrigin int `json:"beforeOrigin"`
	// NoIdentity : poussées dont le joueur poussé n'a pas de piste publiée — écartées.
	NoIdentity int `json:"noIdentity"`
	// WithoutImpulse : poussées dont le 104 ne porte pas d'impulsion — écartées.
	WithoutImpulse int `json:"withoutImpulse"`
	// WithoutAuthor : poussées publiées sans `by` (auteur non nommé, ou sans piste publiée).
	WithoutAuthor int `json:"withoutAuthor"`
	// Objects: the object pushes published (`objectKnockbacks`, every 105 without its 104);
	// ObjectsBeforeOrigin: those before the first frame, not published. LOCAL-CHANGE
	// (infinite-theater-3d, schema 146).
	Objects             int `json:"objects"`
	ObjectsBeforeOrigin int `json:"objectsBeforeOrigin"`
}

// ObjectKnockback is ONE push of an object that is not a player (a vehicle, a grenade, a
// projectile): the film's `EquipmentObjectKnockedBack` (105) with no `EquipmentKnockbackPlayer` (104)
// after it. LOCAL-CHANGE (infinite-theater-3d, schema 146): these were read and dropped.
type ObjectKnockback struct {
	// T: the frame of the packet that writes it, the Knockback.T axis.
	T int `json:"t"`
	// Object / Gen: the pushed object's handle (reference 0 plus the 512 base; INFERRED the handle
	// space of VehicleTrack.Slot/Gen and Track.Slot) and its generation; 0 when the message names none.
	Object uint32 `json:"object"`
	Gen    uint32 `json:"gen"`
	// By: the Track of the pushing unit; absent when the message does not name it or its track is not published.
	By *uint32 `json:"by,omitempty"`
	// Effect: the effect the game played on the object (the message's R(32) word, 8 hex digits); absent when unread.
	Effect string `json:"effect,omitempty"`
}

// buildObjectKnockbacks puts the object pushes on the frame axis, counting them in cov; nothing
// before the origin (counted). LOCAL-CHANGE (infinite-theater-3d).
func buildObjectKnockbacks(evts []grammar.ObjectKnockback, tracks []Track, origin, step uint64, cov *KnockbackCoverage) []ObjectKnockback {
	if len(evts) == 0 || step == 0 {
		return nil
	}
	published := publishedSlots(tracks)
	var out []ObjectKnockback
	for _, e := range evts {
		if e.TimestampUS < origin {
			cov.ObjectsBeforeOrigin++
			continue
		}
		k := ObjectKnockback{T: int((e.TimestampUS - origin) / step), Object: e.Object.Slot, Gen: e.Object.Gen}
		if e.HasAuthor && published[e.Author.Slot] {
			by := e.Author.Slot
			k.By = &by
		}
		if e.HasEffect {
			k.Effect = fmt.Sprintf("%08x", e.Effect)
		}
		out = append(out, k)
		cov.Objects++
	}
	return out
}

// L IDENTITE DE LA COUVERTURE : read104 = published + unpaired + noIdentity + withoutImpulse +
// beforeOrigin. withoutAuthor est une PARTIE de published.

// buildKnockbacks projette les poussées lues sur l'axe de frames : rien avant l'origine, rien dont
// le joueur poussé n'a pas de piste publiée, rien sans impulsion.
func buildKnockbacks(evts []types.Knockback, st types.KnockbackStats, tracks []Track, origin, step uint64,
) ([]Knockback, KnockbackCoverage) {
	cov := KnockbackCoverage{Read104: st.Read104, Read105: st.Read105, Paired: st.Paired, Unpaired: st.Unpaired}
	if len(evts) == 0 || step == 0 {
		return nil, cov
	}
	published := publishedSlots(tracks)
	var out []Knockback
	for _, e := range evts {
		if e.TimestampUS < origin {
			cov.BeforeOrigin++
			continue
		}
		if !published[e.Pushed.Slot] {
			cov.NoIdentity++
			continue
		}
		if !e.HasImpulse {
			cov.WithoutImpulse++
			continue
		}
		k := Knockback{T: int((e.TimestampUS - origin) / step), Slot: e.Pushed.Slot}
		if e.HasAuthor && published[e.Author.Slot] {
			by := e.Author.Slot
			k.By = &by
		} else {
			cov.WithoutAuthor++
		}
		k.VX, k.VY, k.VZ = coordPtr(e.Impulse[0]), coordPtr(e.Impulse[1]), coordPtr(e.Impulse[2])
		out = append(out, k)
		cov.Published++
	}
	return out, cov
}

// logKnockbackCoverage sort la couverture du calque.
func logKnockbackCoverage(ctx context.Context, cov KnockbackCoverage) {
	slog.InfoContext(ctx, "replay: equipment knockbacks",
		"read104", cov.Read104, "read105", cov.Read105, "paired", cov.Paired, "unpaired", cov.Unpaired,
		"published", cov.Published, "beforeOrigin", cov.BeforeOrigin, "noIdentity", cov.NoIdentity,
		"withoutImpulse", cov.WithoutImpulse, "withoutAuthor", cov.WithoutAuthor,
		"objects", cov.Objects, "objectsBeforeOrigin", cov.ObjectsBeforeOrigin)
}
