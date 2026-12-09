# Depth (atmosphere) fog: the game's per-pixel formula and the tag fields behind it

2026-11-29, branch `onyx/depth-fog`. Question: how the game applies its authored-color depth fog
(the `fogg` sky/ground layers and their `dwsg` "Dynamic Fog" replacements) to a pixel, so onyx can
draw it from the data on every map.

Sources, all read-only: the composite `d538346b` and the table generator `2006a0c2`, DXC listings
`%TEMP%\infinite-library-dxc\fogcensus\d538346b_compute.txt` and `2006a0c2_fogtable_compute.txt`
(SSA line numbers below are those files'); the tag layout and per-map values in the Library's
`docs/research/ground-fog.md`; the Forge field census in its `docs/research/height-fog-table.md`.
A cbuffer register N is byte offset 16N of the reflection listing (`d538346b` lines 41-403).

Marks: **CONFIRMED** cites SSA lines or a decoded value; **INFERRED** names what would confirm it
(for every tag-to-constant row below: a GPU capture of `cbAtmosphereFogShaderConstants` on a native
map, since the CPU fills it).

## 1. The composite (`d538346b`), per pixel

- World position P from the depth copy (`fullscreenDepthCopyTex2dIndex`, reg 156) through
  `pvScreenToWorld` (regs 8-11); view vector V = P - `pvCameraPosition` (reg 7), its direction `dir`
  and length `dist` (SSA 503-571). CONFIRMED.
- The Bruneton atmosphere term (SSA 572-1168: planet radii 6.36e6/6.42e6, the sky transmittance and
  in-scatter tables, `fog_extinction_offset` 90.x, `fog_depth_scale` 90.w, Rayleigh/Mie tints 74-77,
  `fake_inscattering_*` 92-93, `bruneton_falloff_*` 91) is weighted by `bruneton_fog_intensity`
  (86.x): S_b' = w_b S_b, T_b' = 1 + w_b (T_b - 1) (SSA 1177-1190). CONFIRMED. Not drawn by onyx.
- **The height-fog table term runs only when `old_height_fog_intensity` (86.y) > 0** (SSA
  1191-1193). CONFIRMED. With C0..C2 = `FogLUTConstants[0..2]` (regs 122-124):
  - zc = clamp(P.z, C0.z, C0.w); u = sqrt(C0.y |zc - C1.z| / (|dir.z| + 1e-6)); v = (C2.w +
    max(P.z - C0.z, 1e-6)) C2.z; one bilinear-clamp sample of `atmosphere_fog_TableID` (89.x):
    S_tab = rgb², T_tab = a (SSA 1196-1240). CONFIRMED.
  - Geometry (depth > 0): past `fog_falloff_start` (88.x) the fog fades to none at
    `fog_falloff_end` (88.y): f = clamp(d - start, 0, range) / range, S_tab *= 1 - f, T_tab =
    sat(T_tab + f), d the view distance less `fake_inscattering_distance` where it exceeds it
    (SSA 986-1047, 1245-1264). CONFIRMED. Sky pixels (depth 0) fade on (dir.z + 1) / 2 by
    `fog_sky_falloff_*` (88.zw) instead (SSA 1266-1323). CONFIRMED.
  - S = S_b' + w_h S_tab, T = T_b' (1 + w_h (T_tab - 1)), w_h = `old_height_fog_intensity`
    (SSA 1331-1344). CONFIRMED.
- The volumetric composite multiplies T and adds its S (SSA 1354-1421). CONFIRMED.
- **out = hdr x saturate(T) + `pvExposure` (reg 37) x S** (SSA 1430-1449). CONFIRMED: the
  in-scatter is radiance under the scene's exposure, like every light.

Reading of the table indexing, INFERRED (confirm: the CPU values of C0-C2): C1.z is the camera
height (the generator's `viewPositionZ`), C0.x C0.y = 1, so u² C0.x is the ray length L from the
camera to P; v indexes P's height h (the generator's row height h = C0.z + (v C1.x)^C1.y, SSA
438-447). The table is then a function of (L, h) for the current camera height, which onyx
evaluates in closed form per pixel.

## 2. The table (`2006a0c2`), one texel

G0..G3 = `FogLUTGenerateConstants[0..3]` (CB1 regs 8-11), zcam = `viewPositionZ`, L = path
length, h = surface height. zlo = min(zcam, h), zhi = max(zcam, h) + 0.001, span = zhi - zlo
(SSA 451-455). Two layers; all CONFIRMED from SSA 456-560:

| | second layer (G2, G3) | first layer (G0, G1) |
|---|---|---|
| color, extinction | G2.rgb, G2.w | G0.rgb, G0.w |
| height, base, path cap | G3.x, G3.y, G3.z | G1.x, G1.y, G1.z |
| span inside | frac = sat((min(zhi, top₂) - zlo) / span), top₂ = G3.y + G3.x (497-503) | lo₁ = max(zlo, top₂); frac = sat((min(zhi - G1.y, G1.x) - (lo₁ - G1.y)) / span) (466-472) |
| density ramp | r = sat((top₂ - zlo) / G3.x) (504-507) | r = sat((G1.x - (lo₁ - G1.y)) / G1.x) (473-475) |
| path | ℓ₂ = min(max((G1.w + L) frac, 0), G3.z) (508-511) | ℓ₁ = min(max((G1.w + L) frac, 0), G1.z) (476-480) |
| transmittance | T₂ = exp(-G2.w r² ℓ₂) (512-516) | T₁ = exp(-G0.w r² ℓ₁) (481-486) |

Each layer is a half space: full density below its base, a squared ramp to 0 at its top. The first
layer starts at the second's top, and fills the second's zone at full density over ℓ₁₂ = min(path
in zone 2, G1.z - ℓ₁): T₁₂ = exp(-G0.w ℓ₁₂) (517-519). The zone-2 color is the extinction-weighted
mix c₂ = (w₂ G2.rgb + w₁ G0.rgb) / max(w₁ + w₂, 1e-5), w₂ = r₂² G2.w ℓ₂, w₁ = G0.w ℓ₁₂ (520-536).
Stored: rgb = sqrt(G0.rgb (1 - T₁) + c₂ (1 - T₁₂ T₂) T₁), a = T₁₂ T₂ T₁ (537-560).

## 3. Tag fields to shader slots

| Tag field (fogg / dwsg) | Slot | Mark |
|---|---|---|
| sky thickness | G0.w | INFERRED: the first layer sits above the second (its floor is the second's top, SSA 466), so it is the sky; sky comes first in both tags; thickness is the only per-unit extinction field. **Its raw value as G0.w is contradicted by the data (section 5)** |
| sky RGB x color intensity | G0.rgb | INFERRED: the color paired with that extinction; the product is our reading of "color intensity" |
| sky fog height, base height | G1.x, G1.y | INFERRED: the ramp divides by G1.x (a band height), G1.y is subtracted from heights (a base) |
| sky falloff end | G1.z | INFERRED: the one remaining length, a cap on the path inside the layer |
| fogg distance bias (+0x10) | G1.w | INFERRED: added to every path length |
| ground thickness, RGB x intensity | G2.w, G2.rgb | INFERRED, as for the sky |
| ground fog height, base height, falloff end | G3.x, G3.y, G3.z | INFERRED, as for the sky |
| camera-relative (flags bit 1) | base + `viewPositionZ` | INFERRED: the only camera term the generator has |
| enabled (flags bit 0) | layer present | INFERRED: a disabled layer is drawn with no extinction and, for the ground, no room |
| ceiling layer (+0x84) | none | CONFIRMED absent from both programs (two layers only); exported, not drawn |
| ground/sky function blocks | `atmosphereGround/SkyFunction[64]` | CONFIRMED read by no fog program (Library height-fog-table.md census); every sampled dwsg has 0 entries |
| Forge 32 Near Falloff | `fog_falloff_start` 88.x | INFERRED by name (Library); its end is not located, so onyx draws no fade unless set live |
| Forge 33 Intensity | `old_height_fog_intensity` 86.y **or** `bruneton_fog_intensity` 86.x | OPEN. The Library marks it the table weight by its panel label, but every other field of the section (Offset 90.x, Depth Scale 90.w, Falloff Up/Down 91.x/.z, Inscattering 92.x, Fake tint 92.yzw) feeds the Bruneton term by register, so the label does not decide between the two weights. Recharge reads 0 here (Library SOLVED.md "Recharge's panel") |
| Forge 31, 34-40 | Bruneton term fields above | CONFIRMED by register that they act on the Bruneton term only; not drawn (onyx has no atmosphere tables) |

No tag field fits any slot by value: the slots are an unnamed float4 array the CPU fills, so the
whole table is INFERRED; the shape of the math is CONFIRMED.

## 4. What onyx draws

`web/src/features/match-replay/scene3d/depthFog3d.ts` (`heightFogTable`, `depthFogComposite`,
the GLSL `depthFogTable`), grafted into every material the level haze reaches
(`lighting.ts graftLevelFog`, before tone mapping): color x T_depth, then the probe haze, then
+ S_depth, so transmittances multiply and in-scatters add as in the game. Layers come from
`scenes[0].extras.levelupDepthFog` (`himap/brouillard_profondeur.go`): the dwsg-replaced layers by
default, the fogg's own on `source = 'fogg'`, at k = 0.01 x thickness (section 5's closing note).
Weight 1 (INFERRED, section 3), no distance fade. The Recharge numbers below predate that rule.
Not drawn: the Bruneton term, sky pixels (the sky dome is not grafted), and materials without the
graft (they keep three's FogExp2).

Recharge (dwsg c4e7ef16: ground on, thickness 0, base 4, height 100; sky on, camera-relative,
base 4, height 100, thickness 0.1, falloff end 4000, (0.430812, 0.618309, 1) x 0.5), camera
inside the ground's zone, horizontal sight line (test `depthFog3d.test.ts`):

| distance | T | added radiance (rgb) |
|---|---:|---|
| 5 m (1.64 u) | 0.849 | 0.033, 0.047, 0.076 |
| 20 m (6.56 u) | 0.519 | 0.104, 0.149, 0.241 |
| 60 m (19.7 u) | 0.140 | 0.185, 0.266, 0.430 |

The fogg's own layers (ground 1-31 u, thickness 0.03, (0.29, 0.59, 0.75); sky 0.01) at a camera
height of 5 u give T 0.948 / 0.808 / 0.527 at the same distances, in the blue-green ground color.

Live handle `window.__it3dDepthFog`: `enabled`, `probeHaze`, `source` ('dwsg' | 'fogg'), `weight`
(null: decoded), `skyDensity`, `groundDensity`, `colorMultiplier`, `falloffStart`, `falloffEnd`,
`sky` / `ground` (the raw layer, each field writable: `__it3dDepthFog.sky.thickness = 0.05`),
`distanceBias`, `decoded`, `uniforms`, `at(distances?, cameraZ?)`, `reset()`. Every setter writes
uniforms only.

## 5. Why Recharge draws about 3x too dense (2026-11-29, `onyx/depth-fog-ramp`)

**Closed 2026-12-05 (`fix/depth-fog-extinction`): the game's rule replaces the stand-in.** Library
look-fog-sky.md "Depth fog thickness to extinction" (CONFIRMED): k = 0.01 x thickness per u
(exe 0x140557c78, 0 at or below 0.0001, soft to 0.0002); Color Intensity reaches neither the
radiance nor the extinction; a sky falloff end of 0 takes the ground's; the distance bias is added
to the table's path (L = D + bias) on top of the start-plane cut. `depthFog3d.ts` `extinctionOf`,
`tableLayers`; the dwsg-replaced layers are the default source and the depth fog draws on every
map that exports `levelupDepthFog`. The reasoning below (table shape, units) stands; its
"thickness raw as G0.w" was the error, a factor of 100.

Against Jordan's footage of Recharge's Batteries room, the fogg source matches when both
densities are scaled by about 0.3 (`at([5, 20, 40], 5)` 0.942 / 0.787 / 0.619, an extinction of
0.012 per u). That scale is a hand tune and does not ship. This pass looked for the error in the
reasoning. **No error was found in the shader side (the closed form, the table axes, the units).**
The error is in the tag-to-constant mapping of section 3, and the game data shows that no constant
scale can fix it.

- **The closed form is the generator, op for op. CONFIRMED.** Re-read 2006a0c2 SSA 451-560
  against `heightFogTable` / GLSL `depthFogTable`. Each layer's ramp is evaluated once, at zlo
  (first layer SSA 473-475 at lo₁ = max(zlo, top₂); second 504-507 at zlo), squared (482, 507)
  and applied to the whole in-layer path (484, 513-514). The generator does not average or
  integrate density over the heights the ray crosses, so the "ramp at the lowest point" suspect
  is the game's own math. `exp` is `exp2(-1.4427 x)` = e^-x (481, 512). The texel's coordinates:
  x gives L = (x / W)² C0.x (431-434, 448-450); y gives the surface height h = C0.z + (y / H ·
  C1.x)^C1.y (435-447). The camera height comes from `viewPositionZ` (451).
- **The composite indexes the table by (L, h). CONFIRMED,** given the CPU constants. dir is the
  normalized view vector (d538346b 561-565), so `%745` = |dir| = 1 and u² = C0.y (|clamp(P.z,
  C0.z, C0.w) - C1.z| + 1e-6) / (|dir.z| + 1e-6) (1204-1225), which is C0.y L when C1.z is the
  camera height. v = (C2.w + max(P.z - C0.z, 1e-6)) C2.z is linear in P.z (1226-1232). These
  axes are ours when C0.x C0.y = 1, C1.y = 1, C2.z = 1/C1.x and C2.w = 0 (INFERRED: CPU values).
  A linear v cannot invert a C1.y ≠ 1 row curve, so C1.y = 1 is the consistent reading.
- **One real difference, CONFIRMED, of unknown size:** the generator writes texel i at u = i/W,
  with no half-texel offset (431-434). The bilinear sample at u (1233) reads position uW - 0.5,
  so the table returns the path L' = (√(L / C0.x) - 0.5/W)² C0.x, which is shorter than L at
  short range. Its size depends on W and C0.x, both CPU values. It changes with distance, so it
  cannot produce Recharge's uniform ~0.3. Not drawn.
- **Units match. CONFIRMED.** P comes from `pvScreenToWorld` and the camera height from
  `viewPositionZ`, both in world units. The onyx scene is in game units (`replayScene3d.ts`
  header), and `length(vLevelFogPosition)` is in u. No 3.048 enters anywhere. The bias G1.w is
  added to L for both layers (SSA 476-477 and 508), and Recharge's is 0.
- **The weight (suspect 4) does not fit. INFERRED.** T = 1 + w (T_tab - 1) with w ≈ 0.35 gives
  0.94 / 0.81 / 0.72 at 5 / 20 / 40 u, against the footage's 0.94 / 0.79 / 0.62: the shape is
  wrong at range. Recharge's Forge field 33 reads 0 (absent), which would draw no fog at all.
- **Where the error is (INFERRED): "thickness is the extinction per u, passed raw as G0.w /
  G2.w" (section 3).** Drawn that way, the decoded values on other maps are impossible.
  Streets' dwsg sky (thickness 1, camera-relative, base 0, height 5) puts 1 per u at the camera:
  T(10 u) = 4.5e-5, a white-out at 30 m on a ranked map that has no such fog. Aquarius' fogg
  ground is 5 per u below z = 8, and Live Fire's is 1.25 per u through 120 u. Recharge's fogg
  wants about 0.3 of its raw value, and Streets' dwsg would need under 0.01, so a constant
  factor fits neither. The CPU transforms these fields before the generator sees them, or
  activates the fogg and the dwsg layers differently from the field-by-field merge we assume.
- **The executable, tried and not found.** Two `objdump` sweeps of all of `.text` (installed
  `HaloInfinite.exe`, 0x140001000-0x1435faf7d) looked for the CPU fill. The first collected
  stores to cbPerView `FogLUTConstants` (+0x7a0..+0x7cc) and reads of the dwsg masks and flags
  (+0x810, +0x84c, +0x778). The second collected float reads of the dwsg layer fields
  (+0x818..+0x870) and the fogg layer fields, clustered per base register. No cluster is the fog
  fill: the dwsg-offset hits are unrelated structs (for example 0x141b1c9bc, a min/max over
  0x818..0x82c in a LOD loop). The merge is likely generic, a reflection-driven override of
  tag fields, and so has no field offsets in code.

Current numbers, fogg source, camera 5 u, horizontal (ramp (31 - 5)/30, extinction 0.03 x
0.751 + 0.01 = 0.0325 per u): `at([5, 20, 40], 5)` = **0.850 / 0.522 / 0.272**, unchanged. The
0.82 / 0.45 / 0.20 quoted with the hand tune is 0.04 per u, which holds only with the camera at
or below the ground's base (ramp 1). The footage targets 0.012 per u.

## 6. Open

- The table weight on native maps (section 3, Forge 33). Closes with a GPU capture of `cbPerView`
  86.xy on Recharge, or the executable's fill of `old_height_fog_intensity`. Until then the A/B is
  `weight = 0` against footage.
- **The tag-to-G mapping (section 3), now the known cause of the Recharge density error
  (section 5).** Closes with a capture of `cbAtmosphereFogShaderConstants` 8-11 (and cbPerView
  122-124 for W, C0.x and the axes) on Recharge and on Streets: two maps whose authored
  thicknesses differ by 10x but whose fog does not. Until then the stand-in below draws.
- The game's units for thickness: section 5 shows they are not "per game unit, raw".

## 7. The stand-in (2026-11-29, `onyx/fog-standin`): REMOVED 2026-12-05

Deleted with `STAND_IN_DENSITY` and `STAND_IN_CHECKED` once the Library decoded the rule (section
5's closing note). Kept below as history.

The user's call: ship what matches the footage and track it. `depthFog3d.ts` `STAND_IN_DENSITY`
and `STAND_IN_CHECKED`:

- The depth fog draws the **fogg's own layers** (`source: 'fogg'`), not the dwsg replacement. On
  Recharge the fogg ground is blue-green (0.29, 0.59, 0.75), as in the footage; the dwsg
  replacement is blue (0.43, 0.62, 1). Why the dwsg's "replace every field" masks do not show in
  the footage is OPEN (runtime state, or a mask read wrong).
- Each layer's thickness is scaled by **0.12** (`STAND_IN_DENSITY`): matched by the user live on
  Recharge against his footage of Batteries, Elevator and Orange Pipes (0.3 and 0.2 washed out;
  0.12 accepted). At camera height 5 u: transmittance 0.976 / 0.908 / 0.825 at 5 / 20 / 40 u.
- It is **on by default only on maps checked against footage** (`STAND_IN_CHECKED`, by fogg id):
  Recharge `6de4be75`. Every other map's fogg differs (Library ground-fog.md: Aquarius ground
  thickness 5, Live Fire 1.25, Streets 0.40, Forge canvases 0.1), so one factor does not
  transfer: 0.12 would black out Aquarius. On an unchecked map `__it3dDepthFog.enabled = true`
  shows it; a map visit adds its id once its footage matches, or proves the factor wrong.
- Known look issue: the depth fog's color is a constant radiance, while the game's level haze is
  lit by the room (warm by the orange lamps of Orange Pipes); in dark rooms the auto exposure
  lifts it, which washes them out. The room-lit haze plus the sky ambient x Sky Tint term
  (Library recharge-green.md, `onyx/haze-sky`) is the part meant to carry the teal.
- Closes when section 6's capture gives the real tag-to-constant transform; then the stand-in,
  its density and its checked list are removed.
