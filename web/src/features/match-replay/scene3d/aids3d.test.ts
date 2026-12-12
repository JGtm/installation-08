// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { AIDS3D_DEFAULT, resolveExportAids, type Aids3d } from './aids3d'

const STORED: Aids3d = {
  shotLines: true,
  deathMarkers: true,
  projectilePaths: false,
  blastRadius: true,
  grappleLines: false,
  knockbackArrows: false,
  placementShapes: true,
  allNameTags: true,
}

describe('resolveExportAids — what an export draws for its own clean and script options', () => {
  it('a clean export with no script aids draws no aid at all', () => {
    expect(resolveExportAids(STORED, true, null)).toEqual(AIDS3D_DEFAULT)
  })

  it('a clean export with script aids draws exactly what the script names, nothing else', () => {
    const scriptAids: Partial<Aids3d> = { blastRadius: true, shotLines: false }
    expect(resolveExportAids(STORED, true, scriptAids)).toEqual({
      ...AIDS3D_DEFAULT,
      blastRadius: true,
    })
  })

  it('a not-clean export draws the stored aids unchanged', () => {
    expect(resolveExportAids(STORED, false, null)).toBe(STORED)
  })
})
