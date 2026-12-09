// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * aspectLockLogic.ts — THE 16:9 LOCK BOX of the 3D view, a pure function of its container.
 *
 * The viewer can letterbox (a wide container) or pillarbox (a tall one) the canvas to exactly
 * 16:9: the renderer size and the camera's aspect follow the box, the bars outside it stay
 * black, and the HUD overlays stay inside it. Off, the view fills its container as before.
 */

/** The box in CSS px from its container's top left. */
export interface Box169 {
  x: number
  y: number
  width: number
  height: number
}

/**
 * sixteenByNineBox gives the 16:9 box centered in a container of `containerWidth` x
 * `containerHeight` CSS px: the box touches two sides (the wider dimension carries the bars)
 * and the bars are the leftover. A container without a positive size gives a degenerate box
 * at the origin.
 */
export function sixteenByNineBox(containerWidth: number, containerHeight: number): Box169 {
  if (!(containerWidth > 0) || !(containerHeight > 0)) return { x: 0, y: 0, width: 0, height: 0 }
  if (containerWidth / containerHeight >= 16 / 9) {
    // Wide container: the box takes the full height, the bars are left and right.
    const height = containerHeight
    const width = height * (16 / 9)
    return { x: (containerWidth - width) / 2, y: 0, width, height }
  }
  // Tall container: the box takes the full width, the bars are top and bottom.
  const width = containerWidth
  const height = width * (9 / 16)
  return { x: 0, y: (containerHeight - height) / 2, width, height }
}
