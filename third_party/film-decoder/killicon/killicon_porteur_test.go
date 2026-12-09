package killicon

// killicon_porteur_test.go — LOCAL-CHANGE (Installation 08, 2026-12-01): what the multi-chassis
// guard and the coverage table of killicon_test.go exempt for the PORTEUR rules, kept apart because
// killicon_test.go sits at its frozen size cap (internal/depottest).
//
// THE GUARD (TestUnEffetPartageParPlusieursChassisNObtientAucuneIcone). A line that declares ONE
// carrier only (`vehi` without `+N`) AND that a PORTEUR rule names is settled by its carrier, as the
// PORTEUR doctrine wants (PORTEUR comes before BANQUE). The case: the Falcon grenade launcher
// (`vehi 1a043c29`), whose three lines also cite the bank `tur_un_gausscannon` — the flyby sounds
// of its projectile `daf31772` are the heavy machine gun's (Library coverage-effe.md, prjf table),
// not a second vehicle.
//
// THE COVERAGE (TestCouvertureParClasse). VEHICULE 50 -> 53 with an icon: the rule
// `PORTEUR 1a043c29` names its three tags `246b03de`, `674a7d69` and `a859230a` (26 deaths with no
// icon on the 54 films stored by I08). ARME 115/106 -> 117/108: the Scrap Cannon's two damage tags
// `4785ef5e` and `8cf1b446` (proj 107f91c3, fired by six weap all named Scrap Cannon) take the name,
// and the rule `NOM Scrap Cannon` serves killfeed-14, the sprite the weapons' UI display info names
// (`gatling_mortar`). MELEE 14/14 -> 16/16: the Spartan's boarding and eviction melee damage
// (`00002805`, `00002b4f`, bipd 058c3b04 +0x920 / +0x958), whose damage type name is `melee`
// (efd2250b), as for the arsenal's melee.

// tranchePar1Porteur says whether a label's detail declares a single carrier that a PORTEUR rule
// names.
func tranchePar1Porteur(detail string) bool {
	p, ok := uniquePorteur(detail)
	if !ok {
		return false
	}
	for _, r := range Rules() {
		if r.Genre == GenrePorteur && r.Key == p {
			return true
		}
	}
	return false
}
