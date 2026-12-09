// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * navMarks3d.ts — THE NAVPOINT MARKERS AS PAINT LISTS, for the video export.
 *
 * The 3D view draws its navpoints (pad markers `padNavpointMarkers3d`, objective waypoints
 * `objectiveNavpoints3d`, ping markers `pingMarkers3d`) as HTML labels over the canvas, which a
 * video frame cannot carry. Each layer also describes every marker it shows as a list of parts
 * (sprites and text lines, in the navpoint's UI units of a 2160-unit screen, offsets from the
 * marker's projected point), built from the same per-frame state that writes its DOM (`update`
 * runs at the exported frame with the export's camera). The export projects the marker's object
 * with the frame's camera and paints the parts (`export/exportNavMarks.ts`).
 */
import type * as THREE from 'three'

import type { LinearRgba } from './padNavpoint3d'

/** One sprite of a marker, centred on (`dx`, `dy`) UI units from the marker's point. */
export interface NavMarkImage {
  kind: 'image'
  /** The image's URL (as the DOM's `url(...)`). */
  url: string
  width: number
  height: number
  dx: number
  dy: number
  /** Radians, clockwise on screen (the CSS `rotate`). */
  rotate?: number
  mirrored?: boolean
  /** A mask filled with this CSS color (the DOM's `mask` + `background`). */
  ink?: string
  /** The sprite's own color times this linear tint (the DOM's `feColorMatrix`, `navpointTintMatrix`). */
  tint?: LinearRgba
  alpha: number
}

/** One text line, centred on (`dx`, `dy`) UI units from the marker's point (`translate(-50%,-50%)`, `line-height:1`). */
export interface NavMarkText {
  kind: 'text'
  text: string
  /** The CSS font without its size, e.g. `italic 700 'Normative Pro', sans-serif`. */
  font: string
  /** The font size, UI units. */
  em: number
  color: string
  dx: number
  dy: number
  alpha: number
}

export type NavMarkPart = NavMarkImage | NavMarkText

/** One shown marker: the label object it rides (positioned by the layer) and its parts. */
export interface NavMark3d {
  obj: THREE.Object3D
  /** The whole marker's scale around its point (a CSS `scale` on the parts' box). */
  scale: number
  /** The whole marker's opacity. */
  opacity: number
  parts: NavMarkPart[]
}

/** A layer that shows navpoint markers as HTML labels. */
export interface NavMarkSource {
  /** Pushes every marker shown at the last `update` into `out`. */
  navMarks(out: NavMark3d[]): void
  /** Every image URL a marker of this layer may paint (preloaded before an export's first frame). */
  navMarkFiles(): string[]
}
