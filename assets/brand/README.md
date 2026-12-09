# Hindsight brand

The logo and app icon. Every file is paths only (no fonts), so it renders the same anywhere.

| File | Use |
| --- | --- |
| `mark.svg` | The mark in colour, transparent ground. |
| `mark-white.svg` | The mark in one colour, white, for dark grounds and single-colour use. |
| `mark-black.svg` | The mark in one colour, black, for light grounds and single-colour use. |
| `wordmark.svg` | The name alone, for dark grounds (the app's top bar). |
| `logo-stacked.svg` | Mark above the wordmark, for dark grounds (the app's home screen). |
| `logo-horizontal-dark.svg` | Mark beside the wordmark, for dark grounds. |
| `logo-horizontal-light.svg` | Mark beside the wordmark, for light grounds. |
| `logo-horizontal-tagline-dark.svg` | Horizontal logo with the tagline "Replay · Analysis · Simulation", for dark grounds (the README). |
| `logo-horizontal-tagline-light.svg` | The same, for light grounds. |
| `logo-horizontal-tagline-white.svg` | The same in one colour, white. |
| `logo-horizontal-tagline-black.svg` | The same in one colour, black. |
| `logo-stacked-tagline.svg` | Stacked logo with the tagline, for dark grounds. |
| `app-icon.svg` | The app icon at 1024: the mark on a rounded dark tile. |

The exe's icon (`assets/icon/hindsight.ico`) holds the designer's pixel-hinted renders at
16, 20, 24, 32, 40, 48, 64 and 128 and a 256 rendered from `app-icon.svg`
(`tools/make-ico.ps1` packs them; `tools/resources.ps1` compiles it into the exe).

Each SVG's mask and gradient ids are unique to its file, so any two can share a page.

## Palette

| Name | Hex |
| --- | --- |
| Ink | `#F1EDE4` |
| Gold | `#D9B95C` |
| Violet | `#8A66B8` |
| Deep violet | `#4A365C` |
| Black | `#0A080D` |

The light-ground logo uses a darker gold, `#B08A2E`, for contrast.

Logo and icon designed with Claude Design.
