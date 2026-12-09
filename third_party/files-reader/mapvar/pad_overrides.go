package mapvar

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from infinite-library 8c3831b.

// pad_overrides.go — root[11], LA CARTE DE SURCHARGES DE PROPRIÉTÉS INDEXÉES (socles.go et
// mapvar.go la nommaient déjà sans l'exploiter). CONFIRMÉ le 2026-11-22 (branche
// feat/pad-respawn-2) contre trois dossiers de match réels (`replay.json.gz` +
// `map.mvar` du MÊME match, Vacancy/Empyrean/Solitude) et le guide Steam d'Okom
// « Halo Infinite: Spawn times for Weapons, Powerups, Equipment & Vehicles on every map »
// (màj avril 2024, table « 343 Default » par carte) :
//
//	root[11] : BT_MAP, une entrée PAR OBJET SURCHARGÉ, clé = index de l'objet dans
//	           Variant.Objects (le même index que root[3]) — PAS tous les objets, seulement ceux
//	           dont une propriété Forge diffère de son défaut.
//	valeur   : struct à quatre sous-cartes possibles (0 à 3), chacune BT_MAP<StringID, valeur> ;
//	           seules celles qui diffèrent du défaut sont présentes.
//	  [0] des booléens (3-4 par objet vus, toujours les mêmes clés ensemble, true ou false en
//	      bloc) — candidats EFFECTS/ADVANCED du panneau Forge (Preview as Hologram, Rotate Item,
//	      Exclude Gravity Hammer, Navpoint) — PAS NOMMÉS, INFÉRÉ seulement par la famille Forge.
//	  [1] SPAWN PROPERTIES — CONFIRMÉ : une seule clé vue, 0x6705C753, dont la valeur FLOTTANTE
//	      est le Spawn Time du panneau Forge, en secondes. Vérifié contre la table d'Okom pour
//	      Empyrean : le socle qui porte le Sniper (poids-mort replay 0x0A1992BC, deux instances)
//	      vaut 180 (3:00 dans le guide) ; le socle Overshield (`powerup_overshield`) vaut 150
//	      (2:30) ; des râteliers d'arme de base surchargés valent 30 (respawn rapide, cohérent).
//	      Une seconde clé, 0xE7BEF359, cohabite parfois (valeur flottante 1 vue) — candidat
//	      Initial Spawn Delay, PAS CONFIRMÉ.
//	  [2] STATIC/RANDOM ITEM SELECTION — PAS RÉSOLU. 3 à 6 clés selon l'objet (plus de clés
//	      quand [1] est présent qu'en 343 Default pur) ; AUCUNE valeur brute observée n'égale
//	      l'identifiant d'arme (`weap` GlobalID, high-32 de l'identifiant d'arme du film,
//	      document_ground_weapons.go de infinite-theater-3d) d'AUCUN des 10 socles de référence
//	      mesurés sur les trois matchs. Soit l'arme s'y lit par un hash de StringID que cette
//	      passe n'a pas les tables pour résoudre, soit elle n'y est pas du tout et vient d'une
//	      table de défauts « 343 Default » côté données du jeu (weap/multiplayer-globals, non
//	      localisée cette passe — voir docs/SOLVED.md).
//
// CE QUI EST FAUX, ET C'EST LA CORRECTION DE CETTE PASSE : le lot précédent (commit
// a07253b/e07c871) lisait root[11] comme une CARTE VIDE sur les 8 fichiers `.mvar` cachés sous
// `%LOCALAPPDATA%\The Library\variants\`, et en concluait que le mécanisme n'était exploité par
// AUCUNE carte classée réelle. C'était vrai de CES fichiers (une capture indépendante, pas liée à
// un match), FAUX en général : le `map.mvar` qui accompagne un VRAI match (sous
// `%LOCALAPPDATA%\infinite-theater-3d\data\matches\<id>\`) porte des dizaines à centaines
// d'entrées (68 à 154 sur les trois matchs mesurés), et au moins deux pistes de vérité terrain
// (Sniper 180s, Overshield 150s) s'y confirment au chiffre près.
//
// CE QUE CE FICHIER EXPOSE : seulement la clause CONFIRMÉE (Spawn Time). Les clés [0] et [2] ne
// sont PAS décodées : publier une interprétation non vérifiée des 3-6 clés de [2] serait
// fabriquer une donnée, pas la lire.

// keySpawnTimeS est la clé StringID (à l'intérieur de root[11][idx]/1) dont la valeur flottante
// est le Spawn Time Forge, en secondes. CONFIRMÉ par recoupement externe (voir en-tête).
const keySpawnTimeS uint32 = 0x6705C753

// keyGrenadeItemS est la clé StringID (à l'intérieur de root[11][idx]/2) dont la valeur entière
// est le StringID de l'item grenade du pad de recharge. CONFIRMÉ le 2026-11-24 sur Recharge
// contre l'observation de terrain de Jordan (film de jeu) : les quatre pads portent
// 0x1d97FF3E (Sneaky et Whirlpool, FRAG) et 0x02602F9D (Elevator et Hydro, PLASMA), et ces deux
// StringIDs sont les items « Frag Grenade » et « Plasma Grenade » nommés en ASCII dans les tags
// fosp du jeu (probes 8/9 de cette passe).
const keyGrenadeItemS uint32 = 0x78476209

// rootFieldPropertyOverrides est le champ racine de la carte de surcharges indexées.
const rootFieldPropertyOverrides uint16 = 11

// PadSpawnTimeOverrides lit root[11] et rend, pour chaque objet dont le Spawn Time Forge est
// surchargé ("Spawn Properties: Custom" dans le panneau), sa valeur en secondes, indexée par
// Object.Index (le même index que Variant.Objects). nil quand le document n'a pas de surcharge, ou
// qu'aucune ne porte cette clé.
//
// UN OBJET ABSENT DE LA CARTE RENDUE N'A PAS "ZÉRO SECONDE" : il est resté sur le défaut "343
// Default" de son arme, dont la valeur n'est pas lue par ce paquet (voir l'en-tête).
func PadSpawnTimeOverrides(root Value) map[int]float64 {
	overrides, ok := root.Field(rootFieldPropertyOverrides)
	if !ok || len(overrides.Pairs) == 0 {
		return nil
	}
	out := map[int]float64{}
	for _, pair := range overrides.Pairs {
		settings, ok := pair.Val.Field(1)
		if !ok {
			continue
		}
		for _, setting := range settings.Pairs {
			if uint32(setting.Key.Uint) != keySpawnTimeS {
				continue
			}
			// LOCAL-CHANGE (infinite-theater-3d, onyx): this package's decoder reads a real match's
			// setting value as the float itself (BT_MAP<uint32, float>, measured on Empyrean
			// 212df516's map.mvar: 154 entries), not as a struct {0: float}; both are accepted.
			if setting.Val.Type == btFloat || setting.Val.Type == btDouble {
				out[int(pair.Key.Uint)] = setting.Val.Float
			} else if v, ok := setting.Val.Field(0); ok {
				out[int(pair.Key.Uint)] = v.Float
			}
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// PadGrenadeItemOverrides lit root[11] et rend, pour chaque pad de recharge dont l'item grenade
// est surchargé, le StringID de cet item, indexé par Object.Index (le même index que
// Variant.Objects). nil quand le document n'a pas de surcharge, ou qu'aucune ne porte cette clé.
//
// Le StringID est l'identité de l'ITEM (Frag Grenade, Plasma Grenade) telle que le jeu la
// référence dans ses tables — ce paquet ne la résout en aucun rang : la table de types grenade
// vit du côté du consommateur (voir himap).
func PadGrenadeItemOverrides(root Value) map[int]uint32 {
	overrides, ok := root.Field(rootFieldPropertyOverrides)
	if !ok || len(overrides.Pairs) == 0 {
		return nil
	}
	out := map[int]uint32{}
	for _, pair := range overrides.Pairs {
		selection, ok := pair.Val.Field(2)
		if !ok {
			continue
		}
		for _, setting := range selection.Pairs {
			if uint32(setting.Key.Uint) != keyGrenadeItemS {
				continue
			}
			if setting.Val.Type >= btUint8 && setting.Val.Type <= btUint64 {
				out[int(pair.Key.Uint)] = uint32(setting.Val.Uint)
			}
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}
