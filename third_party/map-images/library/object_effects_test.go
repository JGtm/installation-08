// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, tests ReadObjectEffects on a synthetic tag.
package library

import (
	"reflect"
	"testing"
)

// TestReadObjectEffects reads the shared object effect fields on the same synthetic root the
// vehicle reader tests: the attachments and functions read, Firing left nil, a short root refused.
func TestReadObjectEffects(t *testing.T) {
	w, err := ReadObjectEffects(0xd2939254, synthVehicleEffects())
	if err != nil {
		t.Fatal(err)
	}
	if len(w.Attachments) != 1 || !reflect.DeepEqual(w.Attachments[0], EffectAttachment{Effect: 0x2b7a9c10, Marker: 0x19b2f001, PrimaryScale: HashName("fx_engine")}) {
		t.Errorf("attachments %+v", w.Attachments)
	}
	if w.Attachments[0].Variants != nil {
		t.Errorf("an object attachment reads no variant names: %+v", w.Attachments[0].Variants)
	}
	if len(w.Functions) != 2 {
		t.Fatalf("functions %+v", w.Functions)
	}
	if w.Firing != nil {
		t.Errorf("Firing %+v, want nil (no barrels)", w.Firing)
	}
	short := synthTag([][]byte{make([]byte, 100)})
	if _, err := ReadObjectEffects(0x1, short); err == nil {
		t.Error("a root too short to hold the object base read")
	}
}
