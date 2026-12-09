// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useReplayEngineSound — THE React SEAM of the vehicle engines, consumed by
 * `useReplaySound` (which owns the Web Audio player and the beat).
 *
 * Extracted into its own file for the same reason as the other sound sub-hooks:
 * `useReplaySound.ts` is at the size ceiling of the repository, and this wiring has a clear
 * boundary — it knows neither the event track, nor the preferences; only the engine plan
 * (`vehicleEngineSound.ts`) and its player (`vehicleEnginePlayer.ts`).
 *
 * EVERYTHING IS READ IN REFERENCES by stable callbacks: `sync` beats at each animation step
 * and must never recreate the canvas loop (same rule as `tick`).
 */
import { useCallback, useEffect, useMemo, useRef } from 'react'

import { soundUrlOf } from './replayAudioMix'
import type { ReplayAudioPlayer } from './replayAudio'
import { frameToMs } from '../../../lib/replay/replayLogic'
import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import { VehicleEnginePlayer } from './vehicleEnginePlayer'
import {
  engineStemsOf,
  planVehicleEngines,
  VEHICLE_ENGINE_BUS_GAIN,
  type EnginePlan,
} from './vehicleEngineSound'
import { engineStemsNeeded } from './vehicleEngineMix'
import { useVehicleEngineManifest } from './vehicleGunManifest'
import type { SoundListener } from './soundSpatial'

export interface ReplayEngineSound {
  /** The stems to PRELOAD with the track: an engine requested at T0 would sound late. */
  stems: string[]
  /** Creates the engine player on the main player. Idempotent (called at each gesture). */
  attach: (player: ReplayAudioPlayer) => void
  /** Makes the engines follow the replay moment — to call when the track is audible. */
  sync: (ms: number, listener?: SoundListener | null) => void
  /** Turns everything off (pause, cut, muted speed, unmount): short ramp, never a click. */
  stop: () => void
  /** The plan, for the out-of-real-time export (read at call, never at render). */
  plansForExport: () => readonly EnginePlan[]
}

export function useReplayEngineSound(doc: ReplayDocumentReady, on: boolean, followed: string | null = null): ReplayEngineSound {
  // Keyed on the vehicles and the frame length, never on `doc`: a live update that moved no vehicle
  // keeps the plans, and what sounds is not replaced.
  const vehicles = doc.vehicles
  const frameMs = frameToMs(1, doc)
  // Each vehicle's own extracted engine (internal/vehiclesounds.Manifest.VehicleEngines): nothing
  // fetched before the click, same rule as every other manifest read here (`useVehicleGunTrack`,
  // `useVehicleDestructionManifest`) -- `on` gates the request, not just the decode.
  const engines = useVehicleEngineManifest(on)
  const stemsByFamily = useMemo(() => engineStemsOf(engines?.vehicleEngines, engines?.falloffs), [engines])
  const plans = useMemo(() => planVehicleEngines(vehicles, frameMs, stemsByFamily), [vehicles, frameMs, stemsByFamily])
  const stems = useMemo(() => engineStemsNeeded(plans), [plans])

  const engineRef = useRef<VehicleEnginePlayer | null>(null)
  const plansRef = useRef(plans)
  useEffect(() => {
    plansRef.current = plans
    // A document that changes under a living player: the plan is replaced, what was sounding
    // is turned off (setPlans stops everything), and the next playback restarts from the right
    // film.
    engineRef.current?.setPlans(plans)
  }, [plans])

  // The engine player dies WITH the component, like the main player just above.
  useEffect(() => () => {
    engineRef.current?.dispose()
    engineRef.current = null
  }, [])

  // The followed player: the vehicle he drives plays its first-person event on the own bus.
  const followedRef = useRef(followed)
  useEffect(() => {
    followedRef.current = followed
    engineRef.current?.setFollowed(followed)
  }, [followed])

  const attach = useCallback((player: ReplayAudioPlayer) => {
    if (engineRef.current) return
    // Neither bus feeds the zone reverb as a whole: each layer and one-shot take sends at its own
    // exported `reverbDb` into `bus.send`, and one the data leaves dry (no game aux sends) sends
    // nothing, first-person event included (`vehicleEnginePlayer.ts` `EngineAudioPort.send`).
    const bus = player.engineBus(VEHICLE_ENGINE_BUS_GAIN)
    const ownBus = player.engineBus(VEHICLE_ENGINE_BUS_GAIN, false, true)
    const engine = new VehicleEnginePlayer({
      ctx: bus.ctx,
      out: bus.out,
      ownOut: ownBus.out,
      send: bus.send,
      // The main player's cache is indexed by URL; the plan speaks in stems.
      bufferOf: (stem) => bus.bufferOf(soundUrlOf(stem)),
    })
    engine.setPlans(plansRef.current)
    engine.setFollowed(followedRef.current)
    engineRef.current = engine
  }, [])

  const sync = useCallback((ms: number, listener: SoundListener | null = null) => engineRef.current?.sync(ms, listener), [])
  const stop = useCallback(() => engineRef.current?.stopAll(), [])
  const plansForExport = useCallback(() => plansRef.current, [])

  return { stems, attach, sync, stop, plansForExport }
}
