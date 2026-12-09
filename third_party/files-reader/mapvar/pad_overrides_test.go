package mapvar

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from infinite-library 8c3831b.

// pad_overrides_test.go — verrouille PadSpawnTimeOverrides sur des octets Bond CompactBinary v2
// FABRIQUÉS (pas une fixture : voir mapvar_test.go, "ne pas en dupliquer ni en ajouter" — ce
// paquet ne possède que les trois fixtures existantes, propriétaires 343/Microsoft). Les octets
// encodent exactement la grammaire mesurée dans pad_overrides.go : un document racine dont le
// champ 11 est une BT_MAP<uint16 index d'objet, struct{1: BT_MAP<uint32 clé, struct{0: valeur}>}>.

import (
	"math"
	"testing"
)

// varint encode n en varint non signé (même algorithme que decoder.readVarint, à l'envers).
func varint(n uint64) []byte {
	var out []byte
	for {
		b := byte(n & 0x7F)
		n >>= 7
		if n != 0 {
			out = append(out, b|0x80)
		} else {
			out = append(out, b)
			return out
		}
	}
}

// float32le encode f en IEEE 754 32 bits little-endian.
func float32le(f float32) []byte {
	u := math.Float32bits(f)
	return []byte{byte(u), byte(u >> 8), byte(u >> 16), byte(u >> 24)}
}

// tagByte encode un octet de tag Bond pour un champ d'id <= 5 (readTag : id = tag>>5 par défaut).
func tagByte(id uint16, typ byte) byte {
	if id > 5 {
		panic("tagByte: cette fabrique ne couvre que les id <= 5 (utiliser tagByteExt)")
	}
	return byte(id)<<5 | typ
}

// tagByteExt encode un octet de tag + l'octet d'id pour un champ d'id entre 6 et 255 (extension à
// un octet, readTag cas "6").
func tagByteExt(id uint16, typ byte) []byte {
	if id > 255 {
		panic("tagByteExt: id > 255 non géré par cette fabrique")
	}
	return []byte{6<<5 | typ, byte(id)}
}

// buildInnerValueStruct fabrique {0: float(v)} — la valeur d'une entrée de la carte de réglages.
func buildInnerValueStruct(v float32) []byte {
	body := []byte{tagByte(0, btFloat)}
	body = append(body, float32le(v)...)
	body = append(body, btStop)
	return append(varint(uint64(len(body))), body...)
}

// buildSettingsMap fabrique BT_MAP<uint32, struct{0: float}> à une seule paire (clé, valeur).
func buildSettingsMap(key uint32, val float32) []byte {
	out := []byte{btUint32, btStruct}
	out = append(out, varint(1)...)
	out = append(out, varint(uint64(key))...)
	out = append(out, buildInnerValueStruct(val)...)
	return out
}

// buildOverrideValueStruct fabrique la valeur d'une entrée de root[11] : {1: settingsMap}.
func buildOverrideValueStruct(settingsMap []byte) []byte {
	body := append([]byte{tagByte(1, btMap)}, settingsMap...)
	body = append(body, btStop)
	return append(varint(uint64(len(body))), body...)
}

// buildRootWithOverrides fabrique un document racine dont le SEUL champ est 11 : une BT_MAP
// <uint16 index d'objet, struct override> avec les entrées données.
func buildRootWithOverrides(entries map[uint16][]byte) []byte {
	mapBody := []byte{btUint16, btStruct}
	mapBody = append(mapBody, varint(uint64(len(entries)))...)
	// Ordre d'itération d'une map Go non garanti ; le test n'a qu'une entrée, donc sans effet ici.
	for idx, val := range entries {
		mapBody = append(mapBody, varint(uint64(idx))...)
		mapBody = append(mapBody, val...)
	}
	fieldBytes := append(tagByteExt(rootFieldPropertyOverrides, btMap), mapBody...)
	fieldBytes = append(fieldBytes, btStop)
	return append(varint(uint64(len(fieldBytes))), fieldBytes...)
}

func TestPadSpawnTimeOverrides(t *testing.T) {
	settings := buildSettingsMap(keySpawnTimeS, 180)
	entry := buildOverrideValueStruct(settings)
	buf := buildRootWithOverrides(map[uint16][]byte{5: entry})

	root, err := DecodeRoot(buf)
	if err != nil {
		t.Fatalf("DecodeRoot: %v", err)
	}
	got := PadSpawnTimeOverrides(root)
	if got == nil {
		t.Fatal("PadSpawnTimeOverrides = nil, attendu une entrée")
	}
	if len(got) != 1 || got[5] != 180 {
		t.Errorf("PadSpawnTimeOverrides = %v, attendu {5: 180}", got)
	}
}

// TestPadSpawnTimeOverrides_FloatValue (LOCAL-CHANGE (infinite-theater-3d, onyx)): the setting's
// value as a bare float, BT_MAP<uint32, float>, the shape this decoder reads from a real match.
func TestPadSpawnTimeOverrides_FloatValue(t *testing.T) {
	settings := []byte{btUint32, btFloat}
	settings = append(settings, varint(1)...)
	settings = append(settings, varint(uint64(keySpawnTimeS))...)
	settings = append(settings, float32le(150)...)
	buf := buildRootWithOverrides(map[uint16][]byte{9: buildOverrideValueStruct(settings)})
	root, err := DecodeRoot(buf)
	if err != nil {
		t.Fatalf("DecodeRoot: %v", err)
	}
	if got := PadSpawnTimeOverrides(root); len(got) != 1 || got[9] != 150 {
		t.Errorf("PadSpawnTimeOverrides = %v, want {9: 150}", got)
	}
}

func TestPadSpawnTimeOverrides_WrongKeyIgnored(t *testing.T) {
	// Une carte de réglages dont la SEULE clé n'est PAS keySpawnTimeS : aucune heure publiée,
	// même si la valeur ressemble à une durée plausible — on ne devine pas la clé.
	settings := buildSettingsMap(0xDEADBEEF, 120)
	entry := buildOverrideValueStruct(settings)
	buf := buildRootWithOverrides(map[uint16][]byte{2: entry})

	root, err := DecodeRoot(buf)
	if err != nil {
		t.Fatalf("DecodeRoot: %v", err)
	}
	if got := PadSpawnTimeOverrides(root); got != nil {
		t.Errorf("PadSpawnTimeOverrides = %v, attendu nil (clé inconnue)", got)
	}
}

func TestPadSpawnTimeOverrides_AbsentField(t *testing.T) {
	// Un document sans champ racine 11 du tout (aucune surcharge) : nil, pas une carte vide.
	buf := varint(0)
	root, err := DecodeRoot(buf)
	if err != nil {
		t.Fatalf("DecodeRoot: %v", err)
	}
	if got := PadSpawnTimeOverrides(root); got != nil {
		t.Errorf("PadSpawnTimeOverrides = %v, attendu nil (champ 11 absent)", got)
	}
}

// --- PadGrenadeItemOverrides (LOCAL-CHANGE (infinite-theater-3d, onyx)) ---

// buildGrenadeSelectionMap fabrique la sous-carte [2] : BT_MAP<uint32 clé, uint32 item StringID>
// à une seule paire. La valeur est un scalaire, pas un struct (mesure Recharge 2026-11-24).
func buildGrenadeSelectionMap(item uint32) []byte {
	out := []byte{btUint32, btUint32}
	out = append(out, varint(1)...)
	out = append(out, varint(uint64(keyGrenadeItemS))...)
	out = append(out, varint(uint64(item))...)
	return out
}

// buildGrenadeOverrideValueStruct fabrique la valeur d'une entrée de root[11] dont la SEULE
// sous-carte est [2] : {2: selectionMap}.
func buildGrenadeOverrideValueStruct(selectionMap []byte) []byte {
	body := append([]byte{tagByte(2, btMap)}, selectionMap...)
	body = append(body, btStop)
	return append(varint(uint64(len(body))), body...)
}

// TestPadGrenadeItemOverrides : les deux pads de Recharge, un item chacun, les StringIDs
// confirmés du terrain (frag 0x1D97FF3E, plasma 0x02602F9D).
func TestPadGrenadeItemOverrides(t *testing.T) {
	entries := map[uint16][]byte{
		184: buildGrenadeOverrideValueStruct(buildGrenadeSelectionMap(0x1d97ff3e)),
		190: buildGrenadeOverrideValueStruct(buildGrenadeSelectionMap(0x02602f9d)),
	}
	buf := buildRootWithOverrides(entries)
	root, err := DecodeRoot(buf)
	if err != nil {
		t.Fatalf("DecodeRoot: %v", err)
	}
	got := PadGrenadeItemOverrides(root)
	if len(got) != 2 || got[184] != 0x1d97ff3e || got[190] != 0x02602f9d {
		t.Errorf("PadGrenadeItemOverrides = %v, want {184: 0x1d97ff3e, 190: 0x02602f9d}", got)
	}
}

// TestPadGrenadeItemOverrides_WrongSubmapIgnored : une entrée dont la sous-carte [2] est
// absente (seul [1], un Spawn Time) ne publie aucun item — [1] n'est pas [2].
func TestPadGrenadeItemOverrides_WrongSubmapIgnored(t *testing.T) {
	entry := buildOverrideValueStruct(buildSettingsMap(keySpawnTimeS, 180))
	buf := buildRootWithOverrides(map[uint16][]byte{7: entry})
	root, err := DecodeRoot(buf)
	if err != nil {
		t.Fatalf("DecodeRoot: %v", err)
	}
	if got := PadGrenadeItemOverrides(root); got != nil {
		t.Errorf("PadGrenadeItemOverrides = %v, attendu nil (pas de sous-carte [2])", got)
	}
}
