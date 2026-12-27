// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// deployed_models.go — the models of the equipment a player throws and leaves in the world, read
// from the thrown `proj` object as a barrel projectile's (libraryBuild.deployedPasses): the Threat Sensor
// (`proj 149cabec` -> hlmt aea7f3df -> `mode f01a41d3`) and the Threat Seeker (its own equipment,
// eqip 2f3f467b: `proj 452c58b1` -> hlmt d9359448 -> `mode ec4d0507`). Each is written under its
// ProjectileKey and published in Index.DeployedModels by the placement family the film names
// (replay_labels.json: `sensor`, `threat_seeker`), which the view draws in place of a puck.
package weapons

// deployedProjectiles: per placement family, the thrown device's `proj` tag (docs/TODO.md, "Threat
// Sensor and Threat Seeker": the chains read with libtool tree).
var deployedProjectiles = []struct {
	family string
	proj   uint32
}{
	{"sensor", 0x149cabec},
	{"threat_seeker", 0x452c58b1},
}
