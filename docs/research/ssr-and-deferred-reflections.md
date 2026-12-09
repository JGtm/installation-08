# Screen-space reflections are off in the shipped data; the cube map pass is what draws

2026-12-01, branch `onyx/nit-ssr`. Read this before building SSR into the viewer.

## Short answer

Halo Infinite has a screen-space reflection trace (compute `d3647347`, resolve `c8b517bc`), but on
the multiplayer maps checked its own data turns it off. What draws the reflections on Recharge's
elevator floor is the deferred cube map pass (compute `28297e68`): box-parallax-corrected
Cubemap Volumes, blended per pixel. An SSR pass in the viewer would cost frame time and draw
nothing the game draws.

## Where the SSR values come from (CONFIRMED)

They come from the level's camera settings tag, not from a runtime-only value. The `cfxs` root's
"deferred_reflections_settings" block (Z-15 `cfxs.xml`) starts at +0x170:

| cfxs offset | field |
|---|---|
| +0x170 | block flags u16 (bit 0 use default, bit 4 fixed, bit 5 enabled) |
| +0x174 | deferred reflection flags u32 (bit 0 Enabled, bit 1 Include Transparents) |
| +0x178 | Intensity |
| +0x17C | Intensity First Person |
| +0x180 | Fade to Cubemap |
| +0x184 | Border Fade Size |
| +0x188 | Ray Steps (scalable setting) |
| +0x1B4 | Mip Blur Distance Scale |
| +0x1B8 | Depth thickness |
| +0x1BC | SSR Near Fade Distance |
| +0x1C0 | SSR Far Fade Distance |
| +0x1C4 | SSR Roughness Threshold |
| +0x1C8 / +0x1CC | SSR Tonemap Strength / Clamp |
| +0x1D0 | Resolution (scalable setting) |
| +0x1FC | SSR Enabled (Type, then one True flag per quality and player count) |

The libtool `tag` alignment for this block is off by one field. The table gives the real offsets.
The values fit the field types on four tags.

How the game reads it (`HaloInfinite.exe`, SHA-256 `5da518ec...`, libtool `exe func`):

- The pass `0x1404d137c` is called at `0x141f65639` with `r8 = [view + 0x14d8] + 0x69c`, the
  frame's camera settings at the block's +0x174. That pointer passes through `0x1404d16e0`.
- `0x1404d1b84` builds `cbPrepareScreenSpaceReflectionsConstants` (80 bytes) from it: @48
  `m_ssrFarFadeDistance` <- +0x4c, @52 `m_ssrRoughnessThreshold` <- +0x50, @56
  `m_deferredReflectionIntensityFirstPerson` <- +0x8, @60 `m_deferredReflectionIntensity` <- +0x4.
- `0x140690a18` builds `cbDeferredReflectionShaderConstants` (112 bytes) from it: @52
  intensity <- +0x4, @56 intensity first person <- +0x8, @64 `m_fadeToCubemap` <- +0xc, @68
  `m_mipBlurDistanceScale` <- 1.0 x +0x40, @72 `m_nearFadeDistance` <- +0x48, @76
  `m_farFadeDistance` <- +0x4c.
- Relative to +0x174 these are exactly the tag offsets above. 0x69c = 0x20 + 0x508 + 0x174, which
  fits a copy of the 0x508-byte `cfxs` root.

## The values

| cfxs | map | block flags | Intensity | Intensity FP | Fade to Cubemap | SSR far fade | SSR roughness threshold | SSR Enabled (all qualities) |
|---|---|---|---|---|---|---|---|---|
| 0000005d | globals default | 0x30 | 1 | 0 | 0.5 | 0 | 0.5 | False |
| 1a6b8b19 | Recharge | 0x11 (use default) | 1 | 0 | 0.5 | 0 | 0.5 | False |
| d3792499 | Streets | 0x30 | 1 | 0 | 0.5 | 0 | 0.5 | False |
| 8529952c | Live Fire | 0x11 (use default) | 1 | 0 | 0.5 | 0 | 0.5 | False |

Near fade is 0, Border Fade 0.1 and Depth thickness 0.05 on all four. Mip Blur is 0.5 on the
default and 1 on the three levels.

## Why far fade 0 means no SSR (CONFIRMED, `c8b517bc` lines 819-856)

The resolve traces a pixel only when every one of these holds:

- `(flags & 3) == 0`, so never a first-person pixel;
- normal.z > -0.5 (Halo is Z up);
- n.v != 0;
- roughness <= `m_ssrRoughnessThreshold`;
- `sat(3.5 (1 - sat(2.8 n.v^2))) x sat(dot(v, r) + 0.5) > 0`;
- the distance from the camera to the point `<= m_ssrFarFadeDistance`.

With the far fade at 0, no pixel passes. SSR Enabled is also False at every quality. OPEN: the
"Type: Default" of the scalable settings, and whether the engine substitutes its own defaults for
a block flagged "use default". No writer of the runtime block other than a copy was found
(`exe disp 0x6e8 -store` finds no field store), so the tag values are what the GPU gets.

## What the cube map pass does with the same block (CONFIRMED, `28297e68`)

- result = radiance x specular occlusion x pvExposure x Fresnel x Intensity (L2414-L2427).
- When bit 1 of the pixel's 4-bit G-buffer flags is set, the result is multiplied again by
  Intensity First Person (L2443-L2451). The bit is the first-person one by the field's name
  (INFERRED). With Intensity First Person 0, **the first-person rig gets no cube map reflection
  at all** on these maps.
- Fresnel = F0 + (max(1 - r, F0) - F0) (1 - n.v)^5; cube mip = roughness x 10; local volumes
  `max(r x 10, 0.05)` (Library docs/SOLVED.md "Deferred reflection pass").

## What onyx does with it

- Exported: `scenes[0].extras.levelupCameraFX.reflections`
  (`third_party/map-images/himap/camera_fx_reflections.go`).
- The viewer's cube map reflection follows `28297e68`: see `docs/light-atmosphere-ledger.md`
  "Reflections".
- No SSR pass. Revisit only if a map's resolved block has a far fade above 0 and SSR Enabled set.
