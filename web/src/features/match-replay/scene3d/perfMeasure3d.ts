// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * perfMeasure3d.ts — whether this frame's GPU timers (`gpuTimer3d`, `passGpuTimer3d`) are worth
 * running: the playback meter is shown, or the lead's console tools ask for it directly
 * (`window.__it3dPerfOn`). Without either, the timer queries cost nothing — not a single
 * `beginQuery`/`endQuery`/`getQueryParameter` call — because the render loop never starts one.
 *
 * One module-level flag the meter component sets on mount and on every show/hide
 * (`setPerfMeterShown`); the render loop reads it once per frame with `perfMeasurementWanted`.
 * Deliberately not React state: a per-frame read must not trigger a re-render.
 */

declare global {
  interface Window {
    /** Set by the lead's console tools to force the GPU timers on without showing the meter. */
    __it3dPerfOn?: boolean
  }
}

let meterShown = false

/** setPerfMeterShown: the meter component (`ReplayCadence3d`) calls this whenever its shown state changes. */
export function setPerfMeterShown(shown: boolean): void {
  meterShown = shown
}

/** perfMeasurementWanted: true when the frame's GPU timers should run. */
export function perfMeasurementWanted(): boolean {
  return meterShown || (typeof window !== 'undefined' && window.__it3dPerfOn === true)
}
