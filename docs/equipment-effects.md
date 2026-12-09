# Equipment effects: what the game plays at each use, and what the viewer draws

Inventory, 2026-12-04 (branch `feat/equipment-use-effects`, from 4002b225). Jordan:
"i want the equipment effects on. period." Game facts are the Library's (P:\software\infinite-library)
or read with its `libtool` this session; nothing here is tuned by eye.

## Sources

- Library `docs/research/equipment-use-chain.md` (SOLVED 2026-12-01, `docs/SOLVED.md` "Equipment
  use: the Bench's clip, and the held/mounted prop's own glow"): each equipment's held/mounted
  gadget (`sofa` +0x44 attached objects, `bloc`/`scen`) and the gadget's own idle effect, with the
  `sofa` record's variant (+0x8c) selecting between attachments that share one gadget.
- Library `docs/research/translocator.md`, I08 `internal/weapons/translocator_effects.go`: the
  translocator's ability block (active effect 86f92e61, anchor bloc 8d85ecff, tether, ready).
- Read this session with `libtool tag <carried eqip>` over every carried and pickup `eqip` in
  `internal/refdata/data/equipment_energy.json`: the carried `eqip`'s **`abilities[0]/activate
  effect`** (abilities record +0x2d4, Z-15 name) and `looping effect` (+0x2f0). The Library has no
  write-up of these yet (`know "activate effect"` finds none); `libtool effect <id>` decodes each.
  CONFIRMED (tag field read): Active Camo `aceaf8f2` -> `b6c254ee`; Overshield `fd8a47af` ->
  `65376388`; Translocator `10bea582`/`a1344fc2` -> `df4e420d`; Repulsor `1e79ebda` -> `79e2aacd`
  (plus its knockback block: biped `3c38cb9c`, default `2eccfc0c`, projectile `486afbb1`, rocket
  jump `8bfd854f`, vehicle `928b27b8`); Threat Sensor `4d01d90f`/`5f5f6fef` -> `242a1fb1`; Shroud
  Screen `4eebcb18` -> `a664df3d`; Threat Seeker `2f3f467b` -> `05e6f71b`; Repair Field `5c8e2316`
  -> `64726bff`; Drop Wall `06f0fb76`/`37c87a13`/`c12e5469` looping `4fe3516b`. The Thruster has no
  carried `eqip`: its `sofa 97621f35` grants `saev 5d78e0ac`, whose effect is `244caacd`.
- Markers, `libtool markers`: `837cc441` (no name in the dictionary) is ONE marker on `b_l_hand` on
  both the Spartan (`mode 3db5318c`, node 73) and the first-person arms (`mode 00003a73`, node 37).
  `4223c819` is on the first-person arms only (node 6). `c510bc96` is `fx_root`.
- The film: every equipment use is in the document as `abilities[].uses` (frame per activation,
  family through `abilityLabels`; `equipmentUse3d_logic.ts` already plays each one's first-person
  clip from it), thruster pushes as `abilityImpulses` (schema 38), repulsor pushes as `knockbacks`
  (schema 94), the translocator's lives in `translocatorLives`. Every item below has its trigger in
  the film; none is blocked on the decoder.

## Per effect

Kinds: P particles (count = the system's max count), L cheap light, F lens flare, B beam/contrail
generator, S screen effect (`sefc`), D decal (`drdf`), C camo-shader part (`cmoe`).

| Equipment | Effect | Trigger | Attaches at | Kind (from `libtool effect`) | Viewer today |
|---|---|---|---|---|---|
| Active Camo | `b6c254ee` activate | each use (`abilities.uses`) | `837cc441`, holder's left hand (fp and 3p), then `fx_root` | P: one blue sprite (tint 0.144 0.153 0.831, intensity 15) per view at the hand, 0.4 s in, 1.5 s; one mesh particle at fx_root 1.1 s in; S `181d0646`, D x3, C `fa9b5489` | MISSING: no reader for the carried `eqip`'s activate effect |
| Active Camo | `f3ab4625` gadget idle (variant `734ac9f4` camo) | while the gadget is drawn | gadget `bloc d2939254` marker `b3f6c033` | L blue (0.095 0.44 0.93) + beam trail | PARTLY (`gadget_effects.go`, `weaponIdleEffects3d.drawGadgets`): exported without its variant (`ReadObjectEffects` skips the variant names), so the amber Overshield glow `0e2ec46b` draws on the same gadget too |
| Overshield | `65376388` activate | each use | `837cc441` left hand (3p, 0.65 s in, 1.1 s), `fx_root` (fp, 1.4 s in, 0.2 s) | P x3 (sprite, sprite, mesh); S `5ff5d1bd`, D x3 | MISSING: same reader gap |
| Overshield | `0e2ec46b` gadget idle (variant `8f36d97b` over_charge) | while drawn | gadget `bloc d2939254` | L amber (0.91 0.62 0.09) + beam trail | PARTLY: same variant gap (the blue camo glow draws with it) |
| Overshield | body flood (shield overcharge) | while overshielded | biped | shell | DRAWN (`fix/overshield-flood`, in broadcast) |
| Translocator | `86f92e61` active, carrier shell, screen | activation to teleport | `fx_root`, `fx_leg` x4 | P, shell overlay, S | DRAWN (`translocatorShell3d.ts`, `translocatorScreen3d.ts`, `gameShotEffects3d.drawTranslocatorActive`) |
| Translocator | anchor, tether, ready, initiate, complete | per role | anchor `bloc 8d85ecff`, owner | P, L, B | DRAWN (`translocator_effects.go` roles) |
| Translocator | `75c1dbbf` gadget idle | while drawn, `1 - active_camouflage` | gadget `scen 6ca1d4c1` `fx_root`, on `b_l_forearm_fixup` | L blue (0 0.159 1) + F x5 | PARTLY: the light draws through `drawLights`; lens flares have no idle path (`IdleEffect` has no flares) |
| Translocator | `df4e420d` activate | each use | not read | not in the base modules (`libtool effect df4e420d` reads nothing) | MISSING, source module unknown: next step `libtool where df4e420d` |
| Repulsor | `79e2aacd` activate | each use | `d50de22b` (not a Spartan or arms marker: INFERRED the gadget `scen 547e170b`'s), `4223c819` (fp arms), `01f64024` (gadget marker, as `7dddc2bb`) | P x4, S x2, D, one `proj` part | MISSING: same reader gap, plus two locations on the gadget model, not the body |
| Repulsor | `3c38cb9c` biped hit, `2eccfc0c`/`486afbb1`/`928b27b8`/`8bfd854f` | each pushed object (`knockbacks`) by kind | pushed object's `fx_root` | P (3c38cb9c: one system, 0.1 s) | MISSING: the view draws only an analysis arrow (`knockbackFx.ts`) |
| Repulsor | `7dddc2bb` gadget idle | while drawn | gadget `scen 547e170b` `01f64024` | P one sprite (2 s loop), beam, L, F | DRAWN except the flare (`drawGadgets`; pools made at load) |
| Thruster | `244caacd` evade (saev `5d78e0ac`) | each push (`abilityImpulses`) | holder | B contrail generator `9841a91c` (shader `c521017d`), S `e2e212d8`, D; its particle `f8948819`'s shader `1593864b` not laid out | Drawn: the contrail (`drawThrusterEvade`, schema 93); the estimated cone `thruster3d.ts` is removed |
| Thruster | `857c9529` gadget idle | while drawn | gadget `scen 7e372005` | L + F | PARTLY: light only (no idle flare path); the Thruster's carried placement is `INFERRED_HELD` |
| Threat Sensor | `242a1fb1` activate; `dba6860d` gadget idle | use; while drawn | not read; gadget `scen c533613f` | not in base modules; L | MISSING; idle light DRAWN |
| Shroud Screen | `a664df3d` activate; `e401f773` gadget idle; deployed shroud | use; drawn; deployed | not read; `scen 349257e3`; world | not in base modules; L + F; shell | MISSING; idle light DRAWN; deployed DRAWN (`shroud3d.ts`) |
| Threat Seeker | `05e6f71b` activate | use | not read | not in base modules | MISSING |
| Grappleshot | none on the gadget (`scen 1240bd6e` has no idle attachment, Library CONFIRMED); rope | fire | `l_lower_arm` | rope | DRAWN (`grapple3d.ts`) |
| Drop Wall | looping `4fe3516b`; deployed wall | deployed | world | shell | wall DRAWN (`dropWall3d.ts`); looping effect MISSING |
| Repair Field | `64726bff` activate | use | not read | not read | MISSING (not in ranked) |

Lights: every dynamic light the viewer draws for a player goes through `FlashLights` (`flash3d.ts`,
four point lights compiled into the map's programs; `drawLights` uses it). `clusteredLights.ts` is a
static world grid baked into the light atlas at load and cannot carry a moving light, so an
equipment light uses `FlashLights`, the existing dynamic path.

## Gaps grouped by the mechanism that closes them

Ordered by how many of Jordan's named items (camo hand light, overshield hand light, translocator
forearm, repulsor, thruster trails) each closes.

1. **The carried `eqip`'s activate effect, played on the holder at each use** (`abilities.uses`),
   systems at their body markers (`837cc441` the left hand, `fx_root`), in third person on the body
   and in first person on the arms. Closes: camo hand light, overshield hand light, repulsor's
   activation (its body/arms locations; the two gadget locations need mechanism 3), and every
   other equipment whose activate effect is in the base modules. 3 of 5 named items.
2. **The gadget's idle effect drawn in its own variant** (read the attachment variant names for
   gadget objects, take the `sofa` record's variant +0x8c per family). Closes: camo and overshield
   gadget glow (each shows only its own color). 2 of 5, the same two as 1.
3. **Effect locations on the gadget model** (`d50de22b`, `01f64024`: play the activate effect's
   systems at the drawn gadget's markers). Closes the rest of the repulsor's activation. 1 of 5.
4. **Lens flares on idle/gadget effects** (`IdleEffect` carries no flares). Closes the
   translocator forearm flare, the repulsor, thruster and shroud gadget flares. 2 of 5.
5. **The thruster's contrail generator** (`efge 9841a91c`, shader `c521017d`): a new generator
   kind, replacing the estimated cone. 1 of 5.
6. **The repulsor's per-target push effects** (`knockbacks` -> the knockback block's biped,
   vehicle, projectile effects at the pushed object). 1 of 5.
7. **Activate effects outside the base modules** (translocator `df4e420d`, sensor `242a1fb1`,
   shroud `a664df3d`, seeker `05e6f71b`): find the module (`libtool where`), then mechanism 1 reads
   them unchanged.

## Built (Part 2): mechanisms 1 and 2, behind one gate

- Gate: `web/.../scene3d/equipmentFx3d.ts` `EQUIPMENT_USE_EFFECTS` (true). Off, neither path reads
  its table, makes a pool or draws (`Equipment3dLayer.prepareEffects`/`update`,
  `WeaponIdleEffects3dLayer.prepareEffects`/`draw`). A drawer switch replaces the constant.
- Mechanism 1: Go `internal/weapons/equipment_activate.go` exports `shot_effects.equipmentActivate`
  (family -> effect + body marker per location; 837cc441 joins `body_markers`), schema 91. The view
  plays it once per `carriedEquipment[].uses` frame (`Equipment3dLayer.paintEquipmentActivate`,
  `GameShotEffects.drawEquipmentActivate`, the shield break's body-effect path), pools made at load
  for the used families only.
- Mechanism 2: gadget effects carry their variant names (`ReadObjectEffectsWithVariants`, a marked
  third_party change), `held_equipment.<family>.variant` is the sofa's, and `drawGadgets` and the
  load's pool pass use it.

Cost per use, from the data (`libtool effect`; particles are simulated on the CPU in the existing
`simulateOnce` path and written to instanced pools, no new program):

| Equipment | What draws | Particles live | Lights | Length |
|---|---|---|---|---|
| Active Camo activate `b6c254ee` | blue sprite and blue cheap light `d9bec0d8` at the left hand (one sprite per view), then a mesh particle at fx_root | 1 + 1 | 1 (FlashLights, at 837cc441 since schema 95) | 0.4 s in, to 2.6 s |
| Overshield activate `65376388` | first person (camera mode 1): one sprite at the left hand; third person (mode 2): a burst at fx_root | fp 1; 3p up to about 70 (50 at start + 100/s for 0.2 s, 0.2 to 0.5 s life) + 1 mesh | 0 | fp 0.65 to 1.75 s; 3p 1.4 to 2.1 s |
| Camo / Overshield gadget glow (`f3ab4625` / `0e2ec46b`) | its own color only, while the gadget is drawn | beam trail | 1 (FlashLights) | loop |
| Repulsor activate `79e2aacd` | first person: a mesh at the device's `d50de22b` (2 instances) and two sprites at the arms' `4223c819`; third person: a sprite at the device's `01f64024` (schema 92) | fp 2 + 2 (one each, INFERRED from max count 1, not read); 3p 1 | 0 | 0.5 s fp, 0.2 s 3p |
| Repulsor push `3c38cb9c` (knockback biped effect) | one world-space particle at the pushed player's fx_root, at each `knockbacks` entry | 1 | 0 | 0.1 s |

Camera modes (`weaponIdleEffects3dModel.ts`): 1 is first person only, 2 third person only. Camo's
`b6c254ee` has one sprite in each. The film's push message (`EquipmentObjectKnockedBack`, 105)
carries the effect word the game played (3c38cb9c in the decoder's fixture); the document publishes
pushes of players only, paired with `EquipmentKnockbackPlayer` (104), so vehicle, projectile and
rocket-jump push effects have no trigger in the document.

| Thruster push `244caacd` (saev `5d78e0ac`) | the contrail efge `9841a91c` (shader `c521017d`, the grenades' contrail path) from the back marker `d1b1ddf0` (60 instances on b_spine3, one per chest permutation; the one of the chest piece the carrier wears, `wornInstances` with `ActionContext.armorOf`, else the first, logged once per player), laid behind the carrier as he moves; replaces the estimated cone (schema 93) | one contrail ribbon, simulated on the CPU each frame by the existing `Contrails` play (as a grenade's) | 0 | the effect's length (`effectSeconds`) |

The screen effects, decals and the camo-shader part of the activate effects are not drawn (no reader
for those parts in this path).

Timing (schema 95; infinite-library `equipment-activate-effects.md`, CONFIRMED there): the exe
starts the activate effect and the activation animation in one call (0x1407e7080), so the view
starts the effect at the use frame, the frame the activation clip starts at (both read
`carriedEquipment[].uses`). The hand-then-chest sequence is the effect's own event timeline. Before
schema 102 only the lights honored it (`start`); every particle system started at the use, so the
camo's hand sprite played 0 to 1.5 s (game: 0.4 to 1.9 s) and the Overshield's chest burst at the use
(game: 1.4 s in). Since schema 102 each system carries its event's start (`eventStart`, the same
`eventStarts` the lights take: the delay minimum, after the earlier events for a sequential level
of detail) and the once play starts it then (`simulateOnce`, `oneShotSeconds`). Each system is also
drawn at its camera offset (`cameraOffset`, system +0x40): the particle vertex programs move the
particle's center along the camera-to-particle line by cameraOffset x sizeScale, a negative value
toward the camera (e49f1516/9b1c511e vertex 8b9fc04d lines 875-899, 96db07b6 vertex 8807794a lines
971-996; `particleDraw3d` VERTEX `uCameraOffset`), which lifts the camo's first-person hand sprite
(-0.1) out of the closed hand. Each light plays
at its own location (the hand light at 837cc441, not fx_root). The ability's deactivation stops the
effect unless its secondary flag 26 is set (`livesAfterDeactivation`; camo and overshield set it,
the Repulsor does not, so its 0.5 s first-person systems end at its 0.2 s duration).

Translocator `df4e420d`, Threat Sensor `242a1fb1`, Shroud Screen `a664df3d` and Threat Seeker
`05e6f71b` are in `any\globals\globals-rtx-new.module` (`libtool where`), not missing: each carries
only a damage response part (`drdf`) and a start sound (`snd!`), nothing drawn (`libtool tag`). The
reader skips them for that reason; there is no visual activate effect to add for these four.

First person (schema 96): the exe runs its own marker search after the third-person pass
(0x1407f3870; infinite-library equipment-activate-effects.md s8): the hands model (hlmt 0000001f,
mode 00003a73), the first-person weapon model, then the first-person copies of equipment devices.
Each activate effect exports its markers on the arms' model (`armsMarkers`: 837cc441 on b_l_hand,
fx_root c510bc96 on b_pedestal, fx_camera 4223c819 on node 6), and `Equipment3dLayer
.firstPersonFrames` tries the shown rig's bones, then the shown weapon's `effectMarkers`, then the
drawn first-person gadget; with none, the rig bone of the body marker's name stands in for the
third-person pass.

Gadget lens flares (schema 94): `gadget_effects[].flares` (Go `IdleFlare`: the lens part read
through the Library's effect parts for its location and camera mode, the flare by `padFlare`).
`WeaponIdleEffects3dLayer` keeps one `LevelLensFlares3d` in its moving mode: at load
(`prepareGadgetFlares`) one hidden sprite per reflection for every player, carried family and flare
the film's `abilities` show; each frame `drawFlares` writes the drawn gadget marker's world position
(`place`), and `update` weighs and occlusion-tests them as the map's placed flares (same sprite
program, same staggered casts; a moved source is retested). Unplaced sources draw nothing. Cost:
sprites = players x their families' flare reflections, hidden when not placed; per frame one
`place` per drawn flare plus the map flares' own weighing (row `WeaponIdleEffects gadgetLensFlares`).

Moving lights: every equipment light goes through `FlashLights` (`flash3d.ts`, `flashPoolSize()`, 4
slots). Each frame the layers request lights (`add`) and the strongest requests take the slots;
the rest are not lit that frame (the existing rule for muzzle flashes, not nearest-to-camera).
