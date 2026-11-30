// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapexport

import "github.com/JGtm/halo-infinite-map-images/himap"

// OptionsMonde are the options of the world mesh collection: the options of the brick's
// cooking (the deploy root, the map module, the anchors), which the collection shares, and the
// settings only the export reads. The embedded himap.OptionsCuisson keeps its fields promoted:
// opts.RacineDeploy, opts.CheminModule and opts.Ancres read as before.
type OptionsMonde struct {
	himap.OptionsCuisson
	// CadreMaillage bounds the collection of the world mesh (CollecteMaillageMonde) to the
	// instances whose world box touches this rectangle (minX, minY, maxX, maxY); a retained
	// instance is kept whole. Zero = no bounding. It has no effect on the background cooking,
	// which has its own frame.
	CadreMaillage [4]float64
	// AccepteSansStructure lets CollecteMaillageMonde return a mesh with no structure and no
	// terrain triangle instead of failing. A Forge map on the blank canvas (fo11_blank, Empyrean)
	// has its whole world in the variant layer: its canvas mesh only carries the sky and the light.
	AccepteSansStructure bool
	// CheminModuleCarte is the `pc` .module of the map itself when its geometry lives in another
	// one (Live Fire: a shared module): its scenario (`levl`) places the objects outside the
	// sbsp, and it and its `any` twin carry their tags (CollecteMaillageMonde). Empty =
	// CheminModule.
	CheminModuleCarte string
	// TextureCaps are the read sizes of the textures of the build (textures_monde.go). Zero = the
	// standard sizes.
	TextureCaps TextureCaps
	// TexturesALaDemande makes the collection read each layer texture once to check it, then drop
	// its pixels: the writer decodes it again when its image is written, so a build holds a few
	// decoded textures instead of all of them. The game index then stays open until the mesh's
	// Ferme: the caller closes it once the GLB is written. False keeps every texture decoded.
	TexturesALaDemande bool
}

// moduleScenario returns the module whose `levl` places the objects of the scenario: the map's.
func (o OptionsMonde) moduleScenario() string {
	if o.CheminModuleCarte != "" {
		return o.CheminModuleCarte
	}
	return o.CheminModule
}

// modulesCarteDeportee returns, for a map whose geometry lives in another module (Live Fire),
// the module of the map and its `any` twin: they carry the tags of the objects its scenario
// places and their materials. Put last, they take precedence over nothing the geometry finds
// already. Nothing for a map that carries its own geometry.
func (o OptionsMonde) modulesCarteDeportee() []string {
	if o.CheminModuleCarte == "" || o.CheminModuleCarte == o.CheminModule {
		return nil
	}
	out := []string{o.CheminModuleCarte}
	if j, ok := himap.JumeauAny(o.RacineDeploy, o.CheminModuleCarte); ok {
		out = append(out, j)
	}
	return out
}
