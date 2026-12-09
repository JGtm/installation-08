// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * impactSound.ts — THE IMPACT SOUND OF A GUN PROJECTILE FROM A FOOTWEAPON (rockets...).
 *
 * The table is keyed by the title's weapon_key (`WeaponLabel.key`). VEHICLE weapons do not
 * appear there: their detonation sound is declared by the title registry
 * (`vehicle_weapons.toml`, `impact_sound`) and published on `VehicleWeapon.impactSound` — the client
 * carries no vehicle weapon tag (guardrail `vehicleWeaponRegistry.guard.test.ts`).
 *
 * Only the sounds VALIDATED BY EAR are declared (renders extracted from the game, sound event
 * reconstructed layer by layer); a weapon absent from the table explodes in silence, and borrows
 * NEVER the sound of a grenade explosion (that would be asserting a weapon we do not know). To
 * declare one: add `weapon_key -> stem` below; the file
 * `static/sounds/{slug}/<stem>.ogg` must exist (guardrail `replaySoundAssets.guard.test.ts`), and
 * the playback goes through `grenadeSoundEvents`.
 *
 * Since the sounds come from the player's own install, a stem here is an `internal/eventsounds`
 * entry (`events.json`, layered like the grenade blasts), not a shipped file: when the install did
 * not yield it, the blast is silent. Each entry is the weapon projectile's own "detonation sound"
 * (proj +0x8e4), read with `libtool tag <proj> -grep detonation`:
 *   - hinf_m41_spnkr: projs 267e2ad4 and 368ea9f2 (both "M41 Rocket Launcher") -> snd! a437f53b.
 *   - hinf_fuel_rod_spnkr: proj c99735af -> snd! 355e1385.
 *   - hinf_hydra: projs 003ce73c and e0ac8a6c -> snd! 4b288fde.
 * hinf_cindershot is the one [shot_impact] weapon left out: its weap's barrel named no projectile.
 * Before 2026-12-07 this table was empty and every rocket hit exploded in silence (Jordan heard the
 * rockets as "kinda weak"; the real capture's blasts were missing from ours).
 */
export const IMPACT_SOUND_STEMS: Readonly<Record<string, string>> = {
  hinf_m41_spnkr: 'explosion_rocket',
  hinf_fuel_rod_spnkr: 'explosion_fuel_rod',
  hinf_hydra: 'explosion_hydra',
}

/** The stem of the impact sound of a footweapon, or `undefined` (silence). */
export function impactSoundStem(weaponKey: string): string | undefined {
  return Object.hasOwn(IMPACT_SOUND_STEMS, weaponKey) ? IMPACT_SOUND_STEMS[weaponKey] : undefined
}
