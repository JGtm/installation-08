package grammar

// poussees_objets_test.go — LOCAL-CHANGE (infinite-theater-3d, 2026-12-04): a 105 with no 104 of the
// same reference 0 after it in its list is an object push and is kept; a player's 105 is not.

import (
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar/lecture"
)

func TestPousseeDObjet(t *testing.T) {
	refs := lecture.PousseeRef0 | lecture.PousseeRef1 | lecture.PousseeMotLu
	vehicule := lecture.MessageDePoussee{Genre: GenreObjetRepousse, Ref: [2]uint16{400, 3}, Gen: [2]uint8{1, 0}, Mot: 0x928b27b8, Drapeaux: refs}
	joueur105 := lecture.MessageDePoussee{Genre: GenreObjetRepousse, Ref: [2]uint16{7, 3}, Drapeaux: refs}
	joueur104 := lecture.MessageDePoussee{Genre: GenrePousseeDuJoueur, Ref: [2]uint16{7, 0}, Drapeaux: lecture.PousseeRef0}
	liste := []lecture.MessageDePoussee{vehicule, joueur105, joueur104}

	o, ok := pousseeDObjet(liste[1:], vehicule)
	if !ok || o.Object.Slot != 912 || o.Object.Gen != 1 || !o.HasAuthor || o.Author.Slot != 515 || !o.HasEffect || o.Effect != 0x928b27b8 {
		t.Fatalf("vehicle push %+v ok=%v", o, ok)
	}
	if _, ok := pousseeDObjet(liste[2:], joueur105); ok {
		t.Error("a player's 105 (its 104 follows) is published as an object push")
	}
	// A 105 that names no object still registers.
	if o, ok := pousseeDObjet(nil, lecture.MessageDePoussee{Genre: GenreObjetRepousse}); !ok || o.Object.Slot != 0 || o.HasAuthor || o.HasEffect {
		t.Errorf("bare 105 %+v ok=%v", o, ok)
	}
}
