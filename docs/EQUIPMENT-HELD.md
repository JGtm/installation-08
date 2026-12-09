# Held equipment: what the game draws, and where

The viewer plays every equipment's use animation (`scene3d/equipmentUse3d_logic.ts`) but draws no
equipment model on the player, in first or third person. This file records what the installed
game says about the held equipment, decoded on 2026-11-29 with read-only probes over the
`globals` and `common` modules (scratch tests, not committed). Tag ids are GlobalIDs; marker and
ability names are the murmur3 StringIDs, matched exactly.

## The tags

An equipment's ability tag (`sofa`) references two `eqip` objects (`equipement_energie.go`): the
pickup and the carried object. Measured:

- **The carried `eqip` has no model** (no `hlmt` dependency, for every pair). The film's carried
  object is invisible; it is not what the game draws on the player.
- **The `sofa` root names the ability** at `+0x10` (`ability_knockback`, `quantum_translocator`,
  `active_camo`, `powerup_overshield`, `ability_location_sensor`, `threat_seeker`,
  `repair_field`, `ability_deployable_wall`; several others are unnamed by the dictionary).
- **The `sofa` depends on the gadget object** (`scen` or `bloc`), whose `hlmt` names a `mode`
  and a `jmad`; the `sofa` depends on that `mode` and `jmad` directly too. The `mode` is the
  pickup's model (same marker set and nodes as the pickup `eqip`'s `mode`), with a weapon-like
  skeleton: `b_pedestal`, the weapon root `#1a2b72c5`, `b_pedestal_aim_yaw`, `b_pedestal_aim_pitch`.

| Ability (`sofa`) | Gadget object | `mode` | `jmad` |
|---|---|---|---|
| ability_knockback `6845f2b3` | scen `547e170b` | `2fc9dc10` | `480403ba` |
| quantum_translocator `8f1be870`, `f7f8bb42` | scen `6ca1d4c1` | `7a8925a1` | `2ec1ad99` |
| active_camo `2bfccb4a` | bloc `d2939254` | `470f257b` | `6030cc79` |
| powerup_overshield `06e8fb6c` | bloc `d2939254` | `470f257b` | `6030cc79` |
| ability_location_sensor `7f6671b2` | scen `c533613f` | `ff3b95c6` | `dd136913` |
| threat_seeker `3b0ba8b6` | scen `ed2e0b78` | `45ed8f08` | `932a662c` |
| ability_deployable_wall `73d35b6d`, `6b4bce63` | bloc `b62c3d09` | (via hlmt) `2821c4e2` | none |

## The markers

**Use marker, in the `sofa`**: a StringID in a sub-block a few words after its `jmad` reference
(offsets `+0x47c` to `+0x50c` in the decompressed tag):

- `left_grip`: active_camo, powerup_overshield, ability_location_sensor, threat_seeker and the
  unnamed `0d53f2e8`, `7fb4fd78`, `019ea7fe`, `a0ed8dfc`, `5b864da8`, `eb500815`.
- `knockback_attach`: ability_knockback and quantum_translocator.
- `l_lower_arm`: unnamed `sofa` tags sharing `jmad 4d0f11f6` (not in the match palettes read).
- The grapple's `sagh` tags name `grapple_attach` next to scen `1240bd6e`.

**Carried marker, in the carried `eqip`**: root `+0x8d0` is `equipment` (active_camo,
powerup_overshield, ability_knockback and others) or `backpack` (drop wall, location sensor,
threat seeker and others).

**The Spartan (`mode 3db5318c`)** carries every one of them: `equipment` (on `b_pelvis`),
`backpack` (`b_backpack`), `left_grip` (`b_l_grip`), `left_hand` (`b_l_hand`), `grapple_attach`
(the upper spine bone `#92717a60`), `fx_back_lower` (`b_spine1`), and `knockback_attach` and
`quantum_attach` with 28 instances each on `b_l_forearm_fixup`, one per left forearm armor
permutation.

**The first-person arms (`mode 00003a73`)** carry `left_grip` (`b_l_grip`), `left_hand` (the unnamed
bone `#8fd72683` under `b_l_hand`), and `knockback_attach` (33 instances) and `quantum_attach`
(32) on `b_l_forearm_fixup`.

## Reading (inferred, to confirm on screen)

While carried, the gadget model hangs on the body at the carried object's marker (`equipment`
on the hip, `backpack`); on use it sits at the ability's marker (`left_grip` in the left hand,
`knockback_attach` on the forearm) and plays its own `jmad`. Reference images agree: the camo
module on the hip (`references/web/equipment/active-camo/spartan-carrying-camo-module-deadlock.jpg`),
the drop wall on the rear hip (`drop-wall/held-hip.png`), a repulsor-shaped module on a belt and
on a forearm (`repulsor/repulsor-carried-forearm.jpg`).

## The sofa's attached object (read 2026-12-01)

The `sofa` root's `attached objects` block (`+0x44`, records of `0xac`; Z-15 layout and the
Library's `sofa_attachments.go`) names the attached gadget (`+0x00`), its default parent marker
(`+0x94`, the body marker), its own attach marker (`+0x98`, `0x14ac4d3b` on every gadget read),
a secondary parent marker (`+0x9c`, 0 when it never moves) and a visibility behavior (`+0xa9`, 0 =
always visible; first person `+0xaa`, 0 = default).

| Pickup | `sofa` | Gadget | `mode` | Default parent marker | Secondary |
|---|---|---|---|---|---|
| Grappleshot `273fe0eb` | `ec68a5d8` | scen `1240bd6e` Grapple Shot | `30fbe794` (the pickup's too) | `l_lower_arm` | none |
| Grappleshot `8c77ffe7` | `8a7a9190` | scen `1240bd6e` | `30fbe794` | `l_lower_arm` | none |
| Repulsor `7ca85adc` | `6845f2b3` | scen `547e170b` | `2fc9dc10` | `knockback_attach` | none |
| Thruster `430dda48` | (pickup's sofa) | | | `equipment` | none |

The Grappleshot and the Thruster spend charges, so the energy catalog pairs no carried `eqip` with
their pickups; `readSofaHeld` reads their placement from the sofa instead (index schema 62). The
Spartan carries `l_lower_arm` on `b_l_forearm_fixup`, 28 instances, one per left forearm
permutation (the prosthetic left arm's `16a12dd4` included); so do the first-person arms
(`00003a73`). Its frame is near the bone's own (about 5 cm along it, a few degrees off), unlike
`knockback_attach`, which is turned about 140 degrees: the grapple hung on the Repulsor's marker
(the viewer's former inferred placement) sat off the arm, facing the wrong way.

Not settled: which of the gadget model's own markers the grapple's cable leaves from (`30fbe794`
carries unnamed `0d7bf926`, `7be539ce`, `2b7e319b` on `#a37e8122`, `82dbec1d`, `3b765588`,
`7938f27e`, `c20be2c5`); the viewer's cable still leaves from the left hand.

Settled 2026-12-05 (weapons schema 98): the Repulsor's sofa `6845f2b3` parents scen `547e170b` on
`knockback_attach` (`4573f4c3`) with secondary parent marker 0 and visibility 0 (always)
(CONFIRMED, `libtool tag 6845f2b3 -grep "attached objects"`), so its gadget stays on the left
forearm carried and used alike; the carried `eqip`'s `equipment` (belt, `b_pelvis`) no longer
places it. The energy path now applies the sofa rule (`sofaStaysOn`) whenever the sofa's parent is
the use marker it read and has no secondary. Camo `2bfccb4a` and Overshield `06e8fb6c` keep the
belt: their attached object has secondary `left_grip` (`b9358677`).

Not settled (before 2026-12-01): the thruster's and grapple's carried placement (the thruster is not among the
`sofa` pairs the energy table reads), and which instance of the 28 forearm markers applies (the
player's left forearm armor piece is the likely key).
