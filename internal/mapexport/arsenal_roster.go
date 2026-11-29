// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// Package mapexport — arsenal_roster.go : le roster d'armes des modules installes,
// pour la bibliotheque de modeles d'armes de la vision 3D.
//
// La bibliotheque d'armes de l'application a besoin du jeu complet des armes d'une installation, pas d'une seule arme nommee. Le jeu ne publie pas
// de liste d'armes : chaque arme est un tag du groupe `weap`, present dans les modules
// `globals` et `common` que l'index d'une carte installee couvre (`GeometrySearchPathMonde`).
// L'identifiant d'arme du film EST le GlobalID du tag `weap`. La methode ci-dessous rend
// l'ensemble de ces GlobalID, dedoublonnes et tries.
//
// Le chemin `a.geo` (index de geometrie) est non exporte ; seules les methodes d'`Arsenal`
// peuvent le consulter, d'ou ce petit fichier dans ce paquet.
package mapexport

import (
	"context"
	"fmt"
	"slices"
)

// RosterArmes rend le GlobalID de chaque arme (`weap`) des modules installes, dedoublonne et
// trie. Le roster n'est pas valide par modele lisible : l'appelant decide quelles armes
// construire et rapporte les echecs. Une liste vide est une erreur (aucune arme installee).
func (a *Arsenal) RosterArmes(ctx context.Context) ([]uint32, error) {
	ids := a.geo.EntreesDuGroupe(GroupeArme)
	if len(ids) == 0 {
		return nil, fmt.Errorf("%w: no %q tag in the installed modules", ErrSansModele, GroupeArme)
	}
	slices.Sort(ids)
	return ids, nil
}
