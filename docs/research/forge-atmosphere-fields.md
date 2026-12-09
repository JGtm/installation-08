# Solitude Forge atmosphere fields

Solitude - Ranked, match `9531540e-87d2-415e-83fe-fb3e1f1b4d23`, was read from its
`map.mvar` with the same `mapvar.DecodeRoot` used by `mapvar.Parse`. The field numbers below
are under `root[1][39]`. The displayed values are from Jordan's Forge Light & Atmosphere
captures in `infinite-library/docs/reference/forge-solitude/`. The field names and palette
interpretation are cross-checked against `infinite-library/docs/research/forge-sky-atmosphere.md`.
A matching value in one map supports the stated scale for that sample, but does not prove a
transformation for all possible inputs.

| Field | Forge property | Stored | Displayed | Display / stored |
|---|---|---:|---:|---:|
| 0 | Sunlight intensity | 8 | 8 | 1 |
| 1, 18 | Sunlight color override | 74, 2 | light blue | lighting palette index, selector |
| 2.0, 2.1 | Sun yaw, pitch | 35, 30 | 35, 30 | 1 |
| 3 | Light bounce intensity | 1 | 1 | 1 |
| 4 | Bounce tint override | absent | unset | n/a |
| 5 | Sky light intensity | 5 | 5 | 1 |
| 6 | Sky light tint override | absent | unset | n/a |
| 7 | Directional sky overrides | six entries 254 | unset | sentinel, not a scale |
| 9.0, 9.1 | Wind yaw, pitch | absent, 90 | 0, 90 | 0 omitted; pitch 1 |
| 10 | Wind speed | 1 | 1 | 1 |
| 13 | Volumetric enabled | true | on | n/a |
| 14 | Volumetric density | 0.002 | 0.00 | indeterminate, displayed to two decimals |
| 15 | Volumetric color | absent | unset | n/a |
| 16 | Volumetric near range | 1 | 10 | 10 |
| 17 | Volumetric far range | 60 | 600 | 10 |
| 23 | Sky intensity | 1 | 1 | 1 |
| 24 | Sun intensity (sky rendering) | 1 | 1 | 1 |
| 25, 26 | Sky tint | 66, 2 | light cyan | lighting palette index, selector |
| 27 | Sky tint intensity | 1 | 1 | 1 |
| 28, 29 | Sun tint | 82, 2 | periwinkle | lighting palette index, selector |
| 30 | Sun tint intensity | 10 | 10 | 1 |
| 31 | Fog offset | 0.5 | 0.5 | 1 |
| 32 | Fog near falloff | 6 | 6 | 1 |
| 33 | Fog intensity | 1 | 1 | 1 |
| 34 | Fog depth scale | 1500 | 1500 | 1 |
| 35 | Fog falloff up | 1 | 1 | 1 |
| 36 | Fog falloff down | approximately 0.7 | 0.7 | 1 |
| 37 | Sky fog intensity | 4 | 4 | 1 |
| 38 | Inscattering | approximately 0.4 | 0.4 | 1 |
| 39, 40 | Fake inscattering tint | 107, 2 | pink | lighting palette index, selector |

The density shown as 0.00 does not establish that its stored value is zero: 0.002 rounds to
0.00 at the displayed precision if the UI uses the stored value directly. The UI conversion
and actual fog equation are not established by this capture. In particular, depth scale is
stored as 1500 in this variant, not 150. A single sample with value 1 cannot establish whether
an implicit transformation exists.
