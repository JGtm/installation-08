// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, helpers of The Library's weapon.go (weapRootSize) the ported readers need (infinite-library 85a64c2).
package library

// The string table header constants tagsynth_test.go builds against (stringtables.go).
const (
	stringTableMagic     = "ucsh"
	stringTableOffHeader = 0x38
)

// weapRootSize is a weapon tag's root size in this build (weapon.go).
const weapRootSize = 4504
