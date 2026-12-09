// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useReplay3dAspectLock — whether the 3D view locks its canvas to a 16:9 box (letterboxed in a
 * wide container, pillarboxed in a tall one). Persisted like the other display settings
 * (`usePersistedFlag`) and shared by key: the drawer's toggle and the view read the same flag.
 * On by default (Jordan, 0.2.1): the view keeps the game's 16:9 frame in any window shape. A
 * stored choice wins, so a user who turned it off keeps it off.
 */
import { usePersistedFlag } from './useReplaySettings'

/** The 16:9 lock key, shared by the drawer's toggle and the 3D view. */
export const ASPECT_LOCK_169_KEY = 'replay-3d-aspect-169'

export function useReplay3dAspectLock(): [boolean, () => void] {
  return usePersistedFlag(ASPECT_LOCK_169_KEY, true)
}
