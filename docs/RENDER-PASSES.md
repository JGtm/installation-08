# Render passes: what the game runs each frame, and onyx's answer to each

Built 2026-12-01 from the game's side, so a pass nobody has decoded still shows up. The game's
half (stage order, pass labels, the function binding each cbuffer, the shader programs, the
settings source, with exe addresses) lives in the Library, where `about`/`know` find it:
**`P:\software\infinite-library\docs\research\frame-passes.md`** (Library main b6b2bbd8). This file
is onyx's status per pass. Per-field look values (sun, sky light, fog, CVW, reflections fields) are
in [light-atmosphere-ledger.md](light-atmosphere-ledger.md); open work is in [TODO.md](TODO.md).

How the list was made: `libtool exe func 0x140757a48` (the render view: 37 stages in order),
`libtool exe strings <label> -xrefs` (each pass label's function), `libtool exe binds` (every
cbuffer/UAV/SRV/sampler with its binder function, a verb added for this, Library 410b503d), and the
cbuffer declarations in the Library's DXC caches. The exe's own table has 209 cbuffer names; every
one is in frame-passes.md section 5.

Status words (onyx side):
- **MATCHED**: ported from the data and seen against the game.
- **PARTIAL**: ported in part; the row says what is missing.
- **STAND-IN**: our own approximation.
- **MISSING**: not drawn.
- **OFF-IN-GAME**: the shipped data disables it; onyx correctly draws nothing.

Game-side marks: CONFIRMED = exe/DXIL/tag evidence cited in frame-passes.md; INFERRED = what would
confirm it is named. Onyx file:line refer to `onyx/pkg` at 9fe7369d unless a branch is named.

## The red list (ranked by how visible it is in a normal match)

| # | Pass | Onyx | Why it shows | Data route to port it |
|---|---|---|---|---|
| 1 | Deferred cube map reflections (`28297e68`) | PARTIAL: map atlas ported (88437edb, merged on pkg, `probeAtlas3d.ts:353-440`); on onyx/nit-light players and bodies draw the same atlas program (per-pixel volumes, the game's Fresnel, their probe as the fill; `Lighting.reflectionAt`, `playerProbe3d`), not seen yet; the rig at Intensity First Person 0 (`lighting.ts:1742`) | Every glossy floor, wall and weapon; the game blends every Cubemap Volume per pixel with box parallax and its own Fresnel | Look at it on pkg (AUDIT-2026-12-01.md row 6). Still missing there: the global cube's `ccApplySkyvis x skyvis^2` and `ccGlobalTint`, the camera-distance transition (runtime manager fields, not traced), the depth-moments visibility (7 maps have depth cubes), the 64-volume cap |
| 2 | Emitter exposure (`pvAltExposure`, emissive families `fa04e237`/`3942d91f`) | STAND-IN (`lighting.ts:90`, glowLevel eye fit) | Every sign, screen and light strip | k is located (Library alt-exposure.md: `pvAltExposure = 2^A`, `A = H + (E - H) w`, k = 1 with no record active). H and w come from records whose blocks at +0xe0/+0xf0 are, INFERRED, the cfxs `self_illum_exposure_settings` and `self_illum_scale` (frame-passes.md section 4, corrected 2026-12-01) |
| 3 | Sun shadows: cascades, PCSS apply (`b441add2`), contact shadows | STAND-IN: one 4096 PCF-soft map (`lighting.ts:1151`, `:1161`; static/dynamic split `shadowSplit3d.ts`) | Every sunlit frame: edge softness and the distance range | Not read by the Library: `exe binds cbPcssApplyConstants` gives the fill `0x140b10658`; cascades `0x140764144`, `0x140a79fc8`. Contact shadows are OFF-IN-GAME (below) |
| 4 | Local light shadows (shadowed spot lights, cached atlas) | MISSING (lamps are shadowless, `clusteredLights.ts`) | Interiors: lamps light through walls and props | Shadowed-spot cbuffers bound in `0x140855518`, `0x1408d61f8`; which `ligh` fields turn a shadow on is not traced |
| 5 | Composite HDR: tone map and grade (`06b11fe7_5dd5e792`, LUT bake `4da4b508`) | PARTIAL (`postFx3d.ts:197`: knee, PQ, LUT, display knee; `gameTonemap3d.ts:23`) | Every frame's contrast and color | Missing: the DWS grade (shape known, values BLOCKED), the hue/sat matrix, the `x0.43` stand-in for step 7 (Library tonemap-port.md) |
| 6 | Deferred local lights (`0149ffc2`, `502318c2`, `78ba01f6`, `9f9792d4`) | PARTIAL (`clusteredLights.ts:7-27`) | Wall lamps and door frames too bright (TODO 15) | Near window INFERRED, far window BLOCKED (three's falloff stands in). Lamps take the game's specular lobe since 161f60f9; on onyx/nit-light the sun and three's point lights take it too on every baked-light material (`clusteredLightShader.ts` `GAME_LOBE_HEAD`, `DIRECT_SPECULAR_STATEMENT`, with the pass's F0 remap; f4a173c7 L3380-L3543), not seen yet; the sun's diffuse is still three's Lambert (the pass's Burley term, (1 - r/3) and (1 - F) not ported), vehicles and coated held weapons take the baked light on nit-light too (uncoated held weapons, flags and thrown grenades do not; AUDIT-2026-12-01.md row 5) |
| 7 | GTAO (`87c73800` family) | STAND-IN: three's GTAO, radius 0.6 u fixed (`postFx3d.ts:301`) | Contact darkening in corners and under props | cfxs `ssao_settings` +0x16c; its field-to-cbuffer map is OPEN (Library SOLVED.md ~6462); fill function from `exe binds cbGroundTruthAO` (`0x1405dbb54`) |
| 8 | DDGI probe diffuse + sky term (`e3685f08`) | PARTIAL: irradiance, sky vis, moments (bakedLight.ts, BuildFormat 91), CVW (09935475) drawn; `BAKED_LIFT 0.3` stand-in where the probe is darker than the view's indirect (`bakedLightShader.ts:215`) | Dark rooms read darker or flatter than the game | The game has no lift: the gap is exposure (#11) plus uncovered regions. Remove the lift once auto exposure is trusted |
| 9 | Crepuscular rays ("PostProcess Crep Rays Passes", `3b0dec86`) | MISSING | Sun shafts on outdoor views | `fogg` crepuscular block (Library reader; on with tint on a6a053d4); `cbLightShaftBuffer` binder not resolved by `exe binds` (bound per draw or through an unresolved key) |
| 10 | TAA ("ApplyTAAPass", `4556a5e2`) | STAND-IN: SMAA (`postFx3d.ts:430`) | Shimmer on thin geometry, foliage | Runtime only; not decoded. Low priority while the look is still moving |
| 11 | Deferred decals (dynamic: impacts, scorches) | MISSING (no impact decals in onyx) | Wall and floor marks after fights (INFERRED that MP shows them) | `cbDeferredDecals` in `0x14067fed8`; programs `24993a9d`, `a040ace6`; decal tags not traced |
| 12 | Distortion ("Generate/Apply Distortion Pass", `27384452`) | MISSING for particles (`particleDraw3d.ts:27`: distortion and reflect particles not drawn) | Plasma, explosions, heat | `cbDisplacementParameters` `0x1409b502c`; needs a scene color copy (water3d has one) |
| 13 | Active camo (`4dac018a_a8648a5b` family) | STAND-IN: opacity fade (`camouflageRig3d.ts`, avatar cloak) | Camo players | `cbActiveCamoShaderConstants` (`camo_LowerThresh`, `camo_UpperThresh`); 53 listings cached, none read |
| 14 | Volumetric clouds (`297e5032`) | MISSING | INFERRED: only on maps with a cloud layer; MP sky objects carry painted cloud cards (`skyDome3d.ts`) | `cbVolumetricClouds*` (`0x1424dc928`); first check whether any MP map enables them |
| 15 | DoF, ADS focus blur (`cbWeaponADSFocusGenerate`, bokeh `2846a3d7`) | STAND-IN: thin lens for camera scripts (`dof3d.ts`, `postFx3d.ts:606`); no ADS blur | First-person scoped views | `0x140be03a4`, `0x140858f34`; `ads_blur_width` runtime |
| 16 | Motion blur, chromatic aberration, lens dirt, sharpening | MISSING | User settings in game (motion blur, CA, sharpening); lens dirt per cfxs +0x210 | Low. Motion blur's program is not identified |
| 17 | Subsurface scattering ("Subsurface Convolve/Apply", transmittance `b39ac65f`) | MISSING | INFERRED: few MP materials | `0x1425c9d08`, `0x142d0e188` |

Not on the red list because onyx already follows the data: bloom, sky object, volumetric haze,
Bruneton haze, depth fog, water, outlines, lens flares, screens, exposure metering (PARTIAL, small).

## The game's frame, pass by pass

Stage order (CONFIRMED, `0x140757a48`): VirtualTexture -> PreRender -> async gobo -> (async: sun
shadow indirect 1, airprobe tile classify, volumetric fog indirect, clouds) -> Early GBuffer ->
velocity -> shadow prep -> GBuffer -> depth downsample -> ComputePrePass / UpdateAS -> SSAO ->
material classification and shadow mask -> shadows -> volumetric fog lights and scatter ->
StaticLighting -> Atmospherics -> Transparents -> Final Transparents -> GenerateOutlines -> post ->
UI -> end of view.

### Pre-render

| Game pass | Programs / settings | Game mark | Onyx | Where |
|---|---|---|---|---|
| Sky atmosphere precompute (Bruneton) | `1caf38f1` +8; dwsg Dynamic Atmosphere | CONFIRMED | MATCHED as tables (seen on haze) | `bruneton3d.ts`, `atmosphere3d.ts` (517c0682) |
| Noise textures | runtime | CONFIRMED | n/a (haze uses a coverage mean, ledger "Noise remap") | light-atmosphere-ledger "Volumetric fog" |
| Dynamic wind | `17bffcfe` +8 | CONFIRMED | MISSING (wind parked, ledger "Wind") | |
| Light / cube map / decal clustering | `0d31ecd2`, `c07b960b`, `6b4b17ee` | CONFIRMED | Lamps: own world grid (`clusteredLights.ts`); cube volumes: grid on nit-ssr 88437edb | |
| DDGI blend | `86059742`; identity copy (probe-fill Round 5) | CONFIRMED | MATCHED (no CPU factor to port) | `bakedLight.ts` |
| GPU particles, generators, cheap particles, tracers | `87d4e118`, `db4e7b09`, `800a0cef`, `e11fafc2` | CONFIRMED | PARTIAL: CPU-simulated; beams and trails ported, heat and sprites drawn, distortion and reflect not | `particleDraw3d.ts`, `beamGenerators3d.ts` (8a1c4a97), `trailGenerators3d.ts` (09effa93) |
| Water ripples, grass interaction displacement | `f9ad6d6c`, `5d4b8d2a` | CONFIRMED | MISSING | |

### Geometry and shadows

| Game pass | Programs / settings | Game mark | Onyx | Where |
|---|---|---|---|---|
| Z prepass, Early G-buffer, G-buffer (5 targets) | `f4a173c7` and material families | CONFIRMED | Forward shading, no G-buffer (by design); material ports per family | `layeredMaterial.ts`, `mapModel.ts` |
| Static decals into the G-buffer | `d898a5bd`, `7c525e14`, `d439e460` | CONFIRMED | PARTIAL: decal batch and stencil decals drawn. Coverage is read from green (`mapModel.ts:99`, which says the texture has no alpha) while Library decal-stencil.md says alpha: the two disagree, `libtool bitmap` on the texture settles it. The AXYS logo tint is a capture-matched EXCEPTION (STAND-IN, `mapModel.ts:84`, EXCEPTIONS.md) | `decalBatch3d.ts` (5670b894), `mapModel.ts:104` |
| Terrain layers | `66a7b3c0` | CONFIRMED | PARTIAL: height blend and world coordinate (nit-ground, BuildFormat 102); macro overlay, normal-angle gate open | TODO nitpick 6 |
| Velocity buffer | `07510ef6`, `1d61c96f` | CONFIRMED | n/a without TAA or motion blur | |
| Sun cascades, PCSS apply | `b441add2`, cascades `1c916e30` +7 | CONFIRMED (passes); settings runtime | STAND-IN | `lighting.ts:1151`, `shadowSplit3d.ts` (6cbd4378) |
| Local light shadow atlas | shadowed-spot cbuffers | CONFIRMED | MISSING | |
| Contact shadows | `53540ff3`; cfxs +0x238, Global Opacity 0 on the default | INFERRED off (fill not read) | OFF-IN-GAME (INFERRED) | |

### Lighting

| Game pass | Programs / settings | Game mark | Onyx | Where |
|---|---|---|---|---|
| GTAO | `87c73800` family; cfxs ssao | CONFIRMED pass, OPEN field map | STAND-IN | `postFx3d.ts:301`, `indirectAo3d.ts` (a328b513) |
| Material classification, shadow mask | `036dcaa0` +3 | CONFIRMED | n/a (forward) | |
| Deferred local lights | `0149ffc2`, `502318c2`, `78ba01f6`, `9f9792d4`, `09667375`, `bdb15341` | CONFIRMED (attenuation, diffuse, `specularScalar`) | PARTIAL | `clusteredLights.ts`, `clusteredLightShader.ts` (9db0dabb) |
| Forward fast lighting (three directional lights for forward materials) | `cbForwardFastLightingParameters`, `0x142d26ba0` | CONFIRMED | not modelled separately | |
| Deferred decals | `24993a9d` +4 | CONFIRMED | MISSING | |
| DDGI probe diffuse, sky term, CVW | `e3685f08`, `768dcd99`; stlm, dwsg | CONFIRMED | PARTIAL (row 8) | `bakedLightShader.ts`, `bakedLight.ts` (09935475); ledger "Light bounce", "CVW" |
| Deferred cube map reflections | `28297e68`; cfxs +0x170, levl +0x650 | CONFIRMED | PARTIAL (map atlas ported, 88437edb merged on pkg; red list 1) | `gameReflections3d.ts`, `probeAtlas3d.ts`; ledger "Reflections" on nit-ssr (0454354e) |
| SSR | `d3647347`, `c8b517bc`; cfxs SSR Far Fade 0, SSR Enabled False | CONFIRMED off | OFF-IN-GAME | onyx/nit-ssr `docs/research/ssr-and-deferred-reflections.md` (1bc705cc) |
| Ray-traced reflections | `259bfb93` +10 | CONFIRMED (PC setting) | n/a (a PC quality option; theater captures on console settings INFERRED) | |
| Subsurface scattering | `b39ac65f` | CONFIRMED | MISSING | |
| Volumetric fog (inject, scatter) | `262d576b`, `7c94a8b3`; fogg/dwsg | CONFIRMED | MATCHED fields, look still judged | `volumetric3d.ts`, `lighting.ts`; ledger "Volumetric fog" |

### Atmospherics

| Game pass | Programs / settings | Game mark | Onyx | Where |
|---|---|---|---|---|
| Fog table and screen-space fog composite | `2006a0c2`, `d538346b` | CONFIRMED | PARTIAL: drawn from data, mapping INFERRED, not seen live | `depthFog3d.ts` (cfa0db34); ledger "Ground fog" |
| Bruneton haze on surfaces | `d538346b` Bruneton term | CONFIRMED | MATCHED (formula), look judged | `atmosphere3d.ts`, `postFx3d.ts:307` |
| Sky (scenario sky object, dwsg Global Cubemap) | `c0146c52`; dwsg +0x1794 | CONFIRMED | PARTIAL: Live Fire's sky object drawn (`skyDome3d.ts`, bed6df96); the sky cube on other maps open (TODO "the sky cube") | ledger "Sky rendering" |
| Volumetric clouds | `297e5032` | CONFIRMED pass | MISSING | |
| Crepuscular rays | `3b0dec86` +2; fogg | CONFIRMED pass | MISSING | ledger "Crepuscular rays" |
| Lens flares | `lens` tags | CONFIRMED (tag level) | PARTIAL: placed flares drawn, exposure on the compressed glow scale | `levelLensFlares3d.ts` (5f024a4a) |

### Transparents and effects

| Game pass | Programs / settings | Game mark | Onyx | Where |
|---|---|---|---|---|
| Water | `0278b76b` +; cbWaterConstants | CONFIRMED (Live Fire canal) | PARTIAL: canal ported (no reflection term, screen refraction); the dark-teal look is a stopgap (TODO) | `water3d.ts:11` (8f9516bc) |
| Opaque / late-opaque effects, transparents | forward families `0092aa50` | CONFIRMED | Drawn as forward materials | |
| Particles, generators, light volumes, tracers (draw) | `4391da18`, `9b1c511e`, `9d637765`, `db4e7b09` | CONFIRMED | PARTIAL (see pre-render row); soft depth fade at `particleDraw3d.ts:1127` | |
| Holograms | `0x142309520` | CONFIRMED pass | STAND-IN: self-lit see-through batch | `glowBatch3d.ts:5` |
| Low-res lighting | | CONFIRMED label | n/a (no low-res path) | |
| Distortion | `27384452`, `4d65a7cd` | CONFIRMED | MISSING for particles; water has its own scene copy | `particleDraw3d.ts:27` |
| Screen effects (`sefc`) | `0faa9bda` +; cbScreenShaderInput | CONFIRMED | PARTIAL: the translocator beacon sefc 0d2f4837 only | `translocatorScreen3d.ts` (TODO nitpick 8) |
| First-person transparents | | CONFIRMED label | drawn with the rig | |
| Active camo | `4dac018a_*` | CONFIRMED programs, unread | STAND-IN | `camouflageRig3d.ts` |
| Screens (shader family `170fd0e8`) | `01f8ba5a` | CONFIRMED | PARTIAL: brightness at the game's strength, picture open (TODO nitpick 13) | `screenFamily3d.ts:3` (f557cda1) |
| Outlines | `b928f0b9` resolve; per-object style `ostd` (players seen by spectators: `glpa 003c79d2` representation [2] -> `ostd 32f668d4`, INFERRED as the theater's) | CONFIRMED | PARTIAL: width, inline, distance thin and fade from `ostd 32f668d4`; not drawn: occlusion fade, HDR composite (intensity 2), zoom flag; body fill is Jordan's (TODO 16) | `outline3d.ts` SPECTATOR_OUTLINE |

### Post-process and display

| Game pass | Programs / settings | Game mark | Onyx | Where |
|---|---|---|---|---|
| Exposure metering | `1fc4da69`; cfxs exposure blocks; meter constants runtime | CONFIRMED GPU, CPU clamp/blend INFERRED | PARTIAL: the game's meter on the lighting-only image, on | `autoExposure3d.ts:6` (a6285ff7) |
| TAA | `4556a5e2` +8 | CONFIRMED pass | STAND-IN (SMAA) | `postFx3d.ts:430` |
| Bloom | `cfff1fba`, `d8d54cf5`; cfxs bloom blocks | CONFIRMED | MATCHED from data (level path); glow fallback when no level bloom | `gameBloom3d.ts` (ae4e09ee), `postFx3d.ts:467` |
| Depth of field, ADS focus | `2846a3d7`, `b895cbdd` | CONFIRMED passes | STAND-IN (camera-script lens) | `dof3d.ts` |
| Motion blur | not identified | user setting | MISSING | |
| Grading LUT bake, composite HDR | `4da4b508`, `06b11fe7_5dd5e792` | CONFIRMED | PARTIAL (red list 5); ACES when a level has no LUT | `postFx3d.ts:197`, `levelGrade3d.ts`, `gameTonemap3d.ts` (46e5cda2) |
| Chromatic aberration | `4eac3eb9` | CONFIRMED pass | MISSING | |
| Lens dirt | cfxs +0x210 | program not located | MISSING | |
| Sharpening (CAS/FSR) | `20e10418` + | CONFIRMED | MISSING (user setting) | |
| UI, HUD, composer, composite to display | `0x14084b314`, `f41d7c88`, `bfe3c3f9` | CONFIRMED | HTML/canvas HUD (see below); onyx's own film look and grade pass are extras with no game pass (`postFx3d.ts:420`, `:576`) | |

## Non-render systems (brief)

### Sound

| Game system (Wwise) | Onyx |
|---|---|
| Weapon fire, reload, switch, impacts, flybys | Drawn: `fireBurstSound.ts`, `reloadSound.ts`, `weaponChangeSound.ts`, `impactSound.ts`, `flybySound.ts` |
| Footsteps, knockback, ability impulses, equipment | Drawn: `footstepSound.ts`, `knockbackSound.ts`, `abilityImpulseSound.ts`, `translocationSound.ts` |
| Vehicles (engine, shots, destruction) | Drawn: `vehicleEngineSound.ts`, `vehicleShotSound.ts`, `vehicleDestructionSound.ts` |
| Shields | Drawn: `shieldSound.ts` |
| Announcer, match flow (countdown, round over, end) | Drawn: `announcerSound.ts`, `countdownSound.ts`, `endMatchSound.ts` |
| Ambience beds and zones, reverb zones | Drawn: `ambienceBed.ts`, `ambienceZones.ts`, `zoneReverb.ts` |
| Spatialization | Drawn: `soundSpatial.ts`; obstruction and occlusion MISSING (no reader) |
| Music | MISSING (intro sting only, `introSound.ts`) |
| Spartan voice (callouts, efforts) | MISSING (INFERRED: no reader) |

### HUD

| Game system | Onyx |
|---|---|
| Weapon and grenade readout, shields, ammo (chud, `cbHudWarp`, `cbHudTessellation`) | PARTIAL: `ReplayHud3d.tsx`, `shieldHud.ts`; font, brightness, aliasing open (TODO 16); the HUD warp and HUD chromatic aberration not drawn |
| Reticle, hit and kill markers (`cusc`) | PARTIAL: reticle ranges (`reticleRanges3d.ts`); hit and kill markers not found (TODO 16) |
| Damage indicator ("HUD damage Pass", `cbChudFlash`) | PARTIAL: damage arcs (`damageArcPaint.ts`) |
| Nav points, nameplates, waypoints (`cbNavPoint*`) | Drawn: `nameTags3d.ts`, `padNavpointMarkers3d.ts` |
| Kill feed, medals, score bar (FUI) | Drawn: `ReplayHudFeed3d.tsx`, `MedalBadges.tsx`; score bar open (TODO 16) |
| Motion tracker | PARTIAL (`ReplayHud3d.tsx`) |
| Scope overlays | Drawn: `ReplayHudScope3d.tsx` |
| Emblems ("Emblem Rendering pass") | Open (TODO 16) |

### Effects systems

| Game system | Onyx |
|---|---|
| Particles (`prt3`, GPU update `87d4e118`) | PARTIAL: CPU-simulated port; distortion and reflect families not drawn |
| Beams (`efge` beam, `db4e7b09`) | PARTIAL: Shock Rifle beams seen by Jordan; translocator tether drawn (8a1c4a97, 751e2a23) |
| Trails / contrails (`efge` trail, `800a0cef`) | PARTIAL: `trailGenerators3d.ts`; grenade flight effects play trail generators (`gameShotEffects3d.ts:872-878,1063`), but only the Spike's first trail is exported (AUDIT-2026-12-01.md row 18) |
| Volume generators (`e11fafc2`) | Open |
| Tracers | Drawn (`shots3d.ts`, Library tracer-draw.md) |
| Effect lights (`effe` light parts) | PARTIAL: as point lights, no shadows |
| Decals: static (map) | PARTIAL (stencil channel, see above) |
| Decals: dynamic (impacts) | MISSING |
| Model dissolve (`34ea5eae`) | PARTIAL (`bodyFx3d.ts`; translocator dissolves not drawn) |
| Cheap particles (rain, weather) | PARTIAL: Recharge rain on nit-rain |
| Screen effects (`sefc`) | PARTIAL (translocator beacon) |
| Wind (dynamic wind field) | MISSING |

## Passes not placed

- **Motion blur and lens dirt**: the exe has the settings (`spec_control_motion_blur`,
  `motion_blur_scale`, `postprocessCameraLensDirt`, cfxs lens dirt) but no cbuffer or label ties
  them to a program. INFERRED: both live inside the composite (`06b11fe7`).
- **Crepuscular rays, particle render cbuffers, active camo, shield**: `exe binds` resolves no
  binder (bound per draw through the material system, or a key the linear propagation cannot
  follow). Their programs are cached; their fills are not traced.
- **Stage membership** of the named passes (which stage runs Water Pass, Lens Flares Pass, ...)
  is INFERRED from the names; the view's stages carry command lists from the view object, not
  direct calls.
