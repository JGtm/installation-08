// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useReplay3dUiBloom — the game's UI Bloom setting (Gameplay > UI Visual Effects > Bloom,
 * `bloom_enabled`, id 0x62, registrar 0x1410cae9c: max 1, default 1, CONFIRMED), which the viewer
 * applies to the one UI bloom it draws: the shield bar's `uieffectbloom` widget #a9c0a623 (cusc
 * 9299c419, `model/shieldBloom`). Off: the bar draws without its bloom.
 *
 * CONFIRMED (infinite-library docs/research/player-settings.md): the setting is bound as
 * `InterfaceSettings/UiBloomEnabled` (0x140376580), a tweak object with default true (0x14017c230);
 * the exe's `RenderUIBloom` "turns on and off the rendering of the fullscreen UI bloom pass" and the
 * "UI Bloom Pass" is drawn at 0x140b77d34. INFERRED: that the setting is what that pass checks (its
 * runtime reader is not statically referenced) and that the pass is what draws `uieffectbloom`.
 */
import { useCallback, useEffect, useState } from 'react'

import { persistPreference, readStoredFlag, subscribePreference } from './replayPreferences'

export const UI_BLOOM_KEY = 'replay-3d-ui-bloom'
export const UI_BLOOM_DEFAULT = true

/** readUiBloom: the current setting, for readers outside React (the video export). */
export function readUiBloom(): boolean {
  return readStoredFlag(UI_BLOOM_KEY, UI_BLOOM_DEFAULT)
}

export function useReplay3dUiBloom(): [boolean, () => void] {
  const [on, setOn] = useState(readUiBloom)
  useEffect(() => subscribePreference(UI_BLOOM_KEY, (raw) => setOn(raw === 'true')), [])
  const toggle = useCallback(() => {
    setOn((prev) => {
      persistPreference(UI_BLOOM_KEY, String(!prev))
      return !prev
    })
  }, [])
  return [on, toggle]
}
