package grammar

// vue_a_charge_activation.go — LOCAL-CHANGE (infinite-theater-3d, 2026-12-05): the payload of genre 30
// `biped_equipment_activation`, ported from its reader 0x142f16ad8 (descriptor 0x144724d80) as the
// Library read it (the Library's film-format research). Without it `chargeDuGenre`
// returned nil and the rest of the tick's view-A list was dropped (`lireLaVueA`).

// activationModeAvecLancer is the 2-bit enum value (+0x14) whose payload carries the +0x20 flag.
const activationModeAvecLancer = 3

// chargeActivationDEquipement ports 0x142f16ad8, in its order: a gated R(32) handle (+0x00, INFERRED
// the object or equipment), the R(32) variant StringId (+0x08), the R(2) enum (+0x14), R(14) quantized
// [0, 1] (+0x10), R(1) (+0x16) and when it is clear R(3) (+0x17), R(4) (+0x0C), R(4) (+0x15); only for
// enum 3, R(1) (+0x20, a target present) and when set the target ([lireCibleDActivation]); last, R(1)
// and when set a 12-byte value at 16-bit precision (+0x38, INFERRED a position, read as three R(16)).
func chargeActivationDEquipement(br *Lecteur) bool {
	if br.ReadBit() {
		br.Skip(32) // +0x00, the handle
	}
	br.Skip(32)            // +0x08, the variant name StringId
	mode := br.ReadBits(2) // +0x14
	br.Skip(14)            // +0x10
	if !br.ReadBit() {     // +0x16
		br.Skip(3) // +0x17
	}
	br.Skip(4 + 4)                                        // +0x0C, +0x15
	if mode == activationModeAvecLancer && br.ReadBit() { // +0x20
		lireCibleDActivation(br)
	}
	if br.ReadBit() {
		br.Skip(3 * 16) // +0x38
	}
	return true
}

// lireCibleDActivation reads the enum 3 target behind the +0x20 bit (cold path 0x14234fdf6; the
// Library's film-format research, CONFIRMED there): the 2-bit kind of 0x1407f0278 and its handle as
// [consume140c9e990] reads it (kind 1: a category-1 handle, probe bit then 13 or 9 bits then 2
// generation bits, then R(1)[R(6)] into +0x1C; kind 2: a category-2 handle, 8 bits plus 2 generation
// bits; films pass the handle flag as 1, 0x14080aad1), then the vector at +0x2C as [consume140c9e738]
// with record state 1 (R(1) zero vector, else a 20-bit cube-face direction and a 14-bit log magnitude
// in 0.01..10). At most 60 bits after the +0x20 bit. INFERRED: a targeted ability sticking to an object
// at a node and offset.
func lireCibleDActivation(br *Lecteur) {
	consume140c9e990(br)
	consume140c9e738(br, true)
}
