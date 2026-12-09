// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * ReplayKillPopup3d — the personal feed for the first-person 3D HUD, left of and above the reticle
 * where its CUI screen anchors it (cusc c3e4d873, `medalfeedandscorecombofeeddc`; the values and
 * their sources are in `medalFeed.ts`): the running score on top (the feed's `totalscore`, the
 * film's own points: `comboScoreAt`), then one item per medal from the kill (label, then the
 * icon's 105-unit box right of it) and the "Killed <name>" line, every item right-aligned on the
 * list's edge, 400 canvas units left of the center. Opacity comes from the logic (`readKillPopups`,
 * `readComboScore`): the feed is a pure function of the frame, it replays correctly when scrubbing
 * backward.
 *
 * The "Killed" line has no box: "Killed" is white (the text widget sets no tint), the name takes
 * the victim's team color (INFERRED: the game colors it inside the bound text, which the CUI does
 * not show), and behind it the screen's additive band (`KILL_BAND_LINEAR`) wipes across and out
 * over the item's first quarter of life (`killBandAt`).
 *
 * Opacity goes on each drawn leaf, never on a container: an opacity group would isolate the
 * band's additive blend from the scene under it. `hudAlpha` is the HUD Opacity setting's
 * (`hudOpacity`), which the game binds to this screen's root.
 *
 * Texts take the game's styles (`GAME_TEXT`): the score Industry Medium 64, the rows Industry
 * Medium 36 (the feed item's text widget, cusc 89e6074b), sized on the view's height.
 */
import { teamTokenCssVar } from '@/features/match-view/teamSeriesColor'
import { displayPlayerName } from '@/lib/players/displayName'
import { KILL_POPUP_SECONDS, type ComboScore, type KillPopup } from '../model/hud3d_logic'
import { KILL_BAND_LINEAR, MEDAL_FEED, killBandAt } from '../model/medalFeed'
import { REPLAY_TEXT, type ReplayLocale } from '../i18n/i18n'
import { canvasCqh as u, GAME_TEXT, gameTextCss } from './hudFonts'
import { cuiInk } from './hudColors'
import { medalLabel } from './MedalBadges'

/** The list's `prop_max_item_count` (c3e4d873 `#112a4deb`). */
const MAX_ITEMS = 5

type Item =
  | { kind: 'medal'; key: string; label: string; imageUrl?: string | null; alpha: number }
  | { kind: 'killed'; key: string; name: string; victimAlly: boolean | null; alpha: number; life: number }

export function ReplayKillPopup3d({ popups, combo = null, locale, hudAlpha = 1 }: { popups: readonly KillPopup[]; combo?: ComboScore | null; locale: ReplayLocale; hudAlpha?: number }) {
  if (popups.length === 0 && !combo) return null
  const t = REPLAY_TEXT[locale]
  // The line's words around the name, so the name alone takes the team color.
  const [before, after = ''] = t.killPopupVictimFmt('\u0000').split('\u0000')
  const lifeMs = KILL_POPUP_SECONDS * 1000
  const items: Item[] = popups.flatMap(({ kill, opacity, ageMs, victimAlly }, i) => [
    // The game stacks the most recent medal on top: the feed's order reversed.
    ...[...kill.medals].reverse().map((m, j): Item => ({ kind: 'medal', key: `${kill.replayMs}-${i}-m${j}-${m.name}`, label: medalLabel(m), imageUrl: m.imageUrl, alpha: opacity * hudAlpha })),
    ...(kill.victimGamertag
      ? [{ kind: 'killed', key: `${kill.replayMs}-${i}-k`, name: displayPlayerName(kill.victimGamertag, kill.victimXuid), victimAlly, alpha: opacity * hudAlpha, life: ageMs / lifeMs } satisfies Item]
      : []),
  ]).slice(0, MAX_ITEMS)
  const rowText = { ...gameTextCss(GAME_TEXT.medalRow), textShadow: `${u(3)} ${u(3)} 0 rgba(0, 0, 0, ${MEDAL_FEED.shadowAlpha})` }
  const bandInk = cuiInk(KILL_BAND_LINEAR)
  return (
    <div
      aria-hidden="true"
      data-hud-medal-feed
      style={{ position: 'absolute', top: `calc(50% - ${u(MEDAL_FEED.aboveCenter)})`, right: `calc(50% + ${u(MEDAL_FEED.rightOfCenter)})`, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', color: '#fff', lineHeight: 1, whiteSpace: 'nowrap' }}
    >
      {/* The game writes the number alone (Jordan's capture, snipe triple 0:14: "100" over
          "Killed <name>"), white, its right edge 103 units inside the list's. */}
      {combo && (
        <div style={{ height: u(MEDAL_FEED.scoreRowHeight), display: 'flex', alignItems: 'flex-end', paddingRight: u(MEDAL_FEED.scoreInsetRight) }}>
          <span data-hud-combo-score style={{ lineHeight: u(MEDAL_FEED.scoreLeading), opacity: combo.opacity * hudAlpha, fontVariantNumeric: 'tabular-nums', ...gameTextCss(GAME_TEXT.comboScore) }}>{combo.total}</span>
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: u(MEDAL_FEED.gutter) }}>
        {items.map((item) => {
          const band = item.kind === 'killed' ? killBandAt(item.life) : null
          return (
            <div key={item.key} data-hud-medal-item={item.kind} style={{ height: u(MEDAL_FEED.itemHeight), marginBottom: u(MEDAL_FEED.itemMarginBottom), display: 'flex', alignItems: 'center' }}>
              <span style={{ position: 'relative', padding: `${u(MEDAL_FEED.text.top)} ${u(MEDAL_FEED.text.right)} ${u(MEDAL_FEED.text.bottom)} ${u(MEDAL_FEED.text.left)}` }}>
                {band && (
                  <span
                    data-hud-kill-band
                    style={{ position: 'absolute', inset: 0, background: bandInk, transform: `scaleX(${band.scaleX})`, transformOrigin: `${band.pivotX * 100}% 50%`, opacity: band.opacity * item.alpha, mixBlendMode: 'plus-lighter' }}
                  />
                )}
                <span style={{ position: 'relative', display: 'block', lineHeight: u(MEDAL_FEED.text.leading), opacity: item.alpha, ...rowText }}>
                  {item.kind === 'medal'
                    ? item.label
                    : <>{before}<span style={{ color: teamTokenCssVar(item.victimAlly) }}>{item.name}</span>{after}</>}
                </span>
              </span>
              {/* The icon's box keeps its room on the "Killed" line too (it does not collapse). */}
              <span style={{ flex: 'none', width: u(MEDAL_FEED.iconBox), height: u(MEDAL_FEED.iconBox), marginLeft: u(MEDAL_FEED.iconGap), display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: u(GAME_TEXT.medalRow.size) }}>
                {item.kind === 'medal' && item.imageUrl && <img src={item.imageUrl} alt="" style={{ width: '1.8em', height: '1.8em', objectFit: 'contain', opacity: item.alpha }} />}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
