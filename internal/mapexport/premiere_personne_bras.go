// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapexport

// OuvreBrasPremierePersonne ouvre le modele des bras pour lire ses pieces et son squelette.
func (a *Arsenal) OuvreBrasPremierePersonne() (*Armurerie, error) {
	sources, err := a.SourcesBras()
	if err != nil {
		return nil, err
	}
	return a.OuvreArmurerie(sources.Mode)
}
