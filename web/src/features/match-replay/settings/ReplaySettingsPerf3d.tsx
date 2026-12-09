// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * ReplaySettingsPerf3d — the "Performance" section of the drawer: one switch per frame-rate knob
 * that was only a console knob, costliest first (`PERF_DRAWER_ORDER`), all on by default.
 *
 * Shown only once a 3D map is loaded, like the other 3D sections. Settings live in
 * `useReplay3dPerf`; the 3D view reads them on its own (`currentPerfToggles`).
 */
import { useReplay3DExport } from '../export/replay3dExportStore'
import type { ReplayLocale } from '../i18n/i18n'
import { SCENE3D_TEXT } from '../i18n/scene3dText'
import { PERF_DRAWER_ORDER } from '../scene3d/perfToggles3d'
import { InfoMark, SettingsToggle } from './SettingsControls'
import { useReplay3dPerf } from './useReplay3dPerf'

export function Perf3dSection({ locale }: { locale: ReplayLocale }) {
  const t = SCENE3D_TEXT[locale]
  const loaded = useReplay3DExport() !== null
  const { perf, toggle } = useReplay3dPerf()
  if (!loaded) return null
  return (
    <section className="space-y-1">
      <h3 className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
        {t.perfTitle}
        <InfoMark text={t.perfTitleHint} />
      </h3>
      <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
        {PERF_DRAWER_ORDER.map((key) => (
          <SettingsToggle key={key} label={t.perf[key].label} pressed={perf[key]} onToggle={toggle[key]} hint={t.perf[key].hint} />
        ))}
      </div>
    </section>
  )
}
