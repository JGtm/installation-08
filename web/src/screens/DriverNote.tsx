// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * DriverNote.tsx — one short, plainly visible line under the match loading bar (Jordan, 2026-12-04:
 * "make it bigger and easier to see. and less text"), shown only when the machine's NVIDIA
 * driver is older than 621.47 (Jordan, 2026-12-04: "just do the softer loading screen line for
 * now. only if the user has an older version."). Older drivers ran the shader work after ready on
 * one core and froze for seconds after the match showed (docs/DRIVERS.md). Nothing shows when the
 * driver is current, not NVIDIA, or unknown. A PC whose only graphics are the processor's says so
 * on the same line: a match drew 3 pictures a second on one (cmd/infinite-theater-3d/gpu_adapter.go).
 */
import { useHostDriver } from '../lib/hostSystem'

export const DRIVER_NOTE = 'Update your NVIDIA driver to 621.47 or newer'

/** DriverNoteLine: the line itself, for a known answer. */
export function DriverNoteLine({ old, version }: { old: boolean | null; version?: string }) {
  if (old !== true) return null
  return (
    <p className="bc-driver-note" data-testid="driver-note" title={version ? `This PC: NVIDIA ${version}` : undefined}>
      {DRIVER_NOTE}
    </p>
  )
}

/** Under this many GB of its own, the graphics are the processor's. */
const CARD_MIN_GB = 1

/** The line for a PC without a graphics card of its own, null with one or when unknown. */
export function weakGraphicsText(videoMemoryGB: number | null | undefined): string | null {
  if (videoMemoryGB == null || videoMemoryGB >= CARD_MIN_GB) return null
  return 'No graphics card in this PC: 3D will be slow'
}

/** DriverNote: the line, from the host's answer. */
export function DriverNote() {
  const driver = useHostDriver()
  const weak = weakGraphicsText(driver?.videoMemoryGB)
  if (weak) return <p className="bc-driver-note" data-testid="graphics-note">{weak}</p>
  return <DriverNoteLine old={driver?.nvidiaDriverOld ?? null} version={driver?.nvidiaDriver} />
}
