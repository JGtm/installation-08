// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/** ReplayHud3d.pings.test.tsx: the host's solo and hide lists apply to the feed's ping lines. */
import { render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { playerFilterOf } from '../scene3d/playerVisibility3d'
import { resetObserverStateForTests } from '../settings/observerColors'
import { testReplayDoc } from '../test/testDoc'
import { ReplayHud3d } from './ReplayHud3d'
import type { ReplayHudFeed3d } from './ReplayHudFeed3d'

type FeedProps = Parameters<typeof ReplayHudFeed3d>[0]
const shown = vi.hoisted(() => ({ last: null as unknown }))
// Here only what the feed is given is read.
vi.mock('./ReplayHudFeed3d', () => ({ ReplayHudFeed3d: (props: unknown) => { shown.last = props; return null } }))
// No frame loop: the HUD is read at its first frame.
vi.mock('@/lib/frameClock', () => ({ requestFrame: () => 0, cancelFrame: () => {} }))

afterEach(() => resetObserverStateForTests())

const doc = {
  ...testReplayDoc({
    roster: [
      { filmIndex: 0, xuid: 'A', name: 'Alpha', team: 0 },
      { filmIndex: 1, xuid: 'B', name: 'Bravo', team: 0 },
    ],
  }),
  pings: [0, 1].map((pinger) => ({ event: true, t: 0, pinger, enemy: true, text: 0xfa73402f })),
} as unknown as ReturnType<typeof testReplayDoc>

/** The players whose ping lines the feed is given, under the host's lists. */
function pingersShown(lists: Parameters<typeof playerFilterOf>[0]): (string | null)[] {
  render(<ReplayHud3d doc={doc} xuid="A" frameRef={{ current: 0 }} locale="en" kills={[]} playWindow={null} timeLimitMs={null} hud="spectator" players={playerFilterOf(lists)} />)
  return (shown.last as FeedProps).pings!.map((p) => p.ping.xuid)
}

it.each([
  { list: 'no list', lists: {}, left: ['A', 'B'] },
  { list: 'a hidden player', lists: { hidden: ['B'] }, left: ['A'] },
  { list: 'a solo', lists: { solo: ['B'] }, left: ['B'] },
])('$list: the lines of $left', ({ lists, left }) => {
  expect(pingersShown(lists)).toEqual(left)
})
