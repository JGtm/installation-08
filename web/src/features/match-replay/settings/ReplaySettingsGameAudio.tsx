// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * ReplaySettingsGameAudio — the game's own Audio settings, in the sound part of the drawer:
 * Dynamic Range and the volume sliders, with the game's names, ranges (0 to 10) and defaults
 * (`gameAudioSettings.ts`, from the mix manifest). They drive the live mix and the export over the
 * game's bus graph. Menu music is left out (nothing in a replay plays it). The app's own output
 * volume stays on the transport bar.
 */
import { useEffect, useState } from 'react'

import type { GameAudioSettings } from '../sound/gameAudioSettings'
import { SettingsChoice } from './SettingsControls'

/** The game's menu texts for Dynamic Range. */
const DYNAMIC_RANGE_HELP =
  'Dynamic: loud sounds are loud, and quiet sounds are quiet. Compressed: all sounds are mixed evenly so that everything can be heard at lower volumes.'

/** The notice shown when Compressed Mode cannot actually run the compressor (soundDebugHook.ts). */
const COMPRESSOR_PASSTHROUGH_NOTICE = 'The compressor could not load; the mix is playing uncompressed.'

const POLL_MS = 1000

/** Polls `window.__it3dSound` for whether either master bus's compressor is stuck in passthrough
 *  (addModule failed or unavailable). No hook present (not yet wired, or a test): never true. */
function usePassthrough(): boolean {
  const [passthrough, setPassthrough] = useState(false)
  useEffect(() => {
    const read = () => {
      const hook = typeof window !== 'undefined' ? window.__it3dSound : undefined
      setPassthrough(hook?.own.compressor === 'passthrough' || hook?.world.compressor === 'passthrough')
    }
    read()
    const id = setInterval(read, POLL_MS)
    return () => clearInterval(id)
  }, [])
  return passthrough
}

const SLIDERS: readonly { key: Exclude<keyof GameAudioSettings, 'dynamicRange'>; label: string }[] = [
  { key: 'master', label: 'Master' },
  { key: 'music', label: 'Music' },
  { key: 'dialog', label: 'Dialog' },
  { key: 'sfx', label: 'Sound effects' },
  { key: 'hitDetection', label: 'Hit detection' },
  { key: 'ambience', label: 'Ambience' },
]

export function GameAudioSection({ settings, onChange }: { settings: GameAudioSettings; onChange: (next: GameAudioSettings) => void }) {
  const passthrough = usePassthrough()
  return (
    <section className="space-y-1">
      <h3 className="text-xs font-medium text-muted-foreground">Game audio</h3>
      {settings.dynamicRange === 1 && passthrough && (
        <p className="text-xs text-muted-foreground">{COMPRESSOR_PASSTHROUGH_NOTICE}</p>
      )}
      <SettingsChoice
        label="Dynamic range"
        value={settings.dynamicRange === 1 ? 'compressed' : 'dynamic'}
        options={[
          { id: 'dynamic', label: 'Dynamic' },
          { id: 'compressed', label: 'Compressed' },
        ]}
        onChange={(v) => onChange({ ...settings, dynamicRange: v === 'compressed' ? 1 : 0 })}
        hint={DYNAMIC_RANGE_HELP}
      />
      <p className="text-xs text-muted-foreground">{DYNAMIC_RANGE_HELP}</p>
      <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
        {SLIDERS.map(({ key, label }) => (
          <label key={key} className="col-span-2 flex items-center gap-2 text-xs text-muted-foreground">
            <span className="shrink-0">{label}</span>
            <input
              type="range"
              min={0}
              max={10}
              step={1}
              value={settings[key]}
              onChange={(e) => onChange({ ...settings, [key]: Number(e.currentTarget.value) })}
              aria-label={label}
              className="h-3 min-w-0 flex-1 cursor-pointer appearance-none rounded-full bg-muted accent-primary"
            />
            <span className="w-7 shrink-0 text-right font-mono tabular-nums text-foreground">{settings[key]}</span>
          </label>
        ))}
      </div>
    </section>
  )
}
