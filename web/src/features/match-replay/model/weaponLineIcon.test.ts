// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { weaponLineIcon } from './weaponFullIcon'

describe('weaponLineIcon', () => {
  it('maps an atlas icon to its aligned HUD set, mirrored', () => {
    expect(weaponLineIcon('/static/weapons-assets/halo_infinite/jeu/contour-07.png')).toEqual({
      url: '/static/weapons-assets/halo_infinite/jeu/hudline-07.png',
      body: '/static/weapons-assets/halo_infinite/jeu/hudbody-07.png',
      fill: '/static/weapons-assets/halo_infinite/jeu/hudfill-07.png',
      mirrored: true,
    })
  })

  it('keeps any other image as is, with no body', () => {
    expect(weaponLineIcon('/weapons/br.png')).toEqual({ url: '/weapons/br.png', mirrored: false })
  })
})
