import type { Elements } from 'claude-code'

import type { BandPlan, PlanState, StepStatus } from '../types'
import { CLAY, CRAB_CSS, crab, FONT, fitText, noise, textWidth, xml } from './draw'

// The progress bar above the prompt: savvy-progress's bar (johnnyvizz/claude-kit, MIT; see LICENSE) fed by the overview's
// plan, with plan-progress's "needs input" and "error" states (zycck/claude-mods, MIT). Everything here is pure:
// a plan in, an SVG string or a row of elements out, so another mod can copy it whole.

// The bar's own greens, ambers and reds (the same hues as the subagents pane, kept here so each mod stands alone).
export const RUN = '#f0b27a'
export const GOOD = '#9fd8b0'
export const BAD = '#ec9a97'

// ---------- States ----------

/** The bar's colour in each plan state: savvy's violet and green, plan-progress's amber and red. */
export const STATE_COLOR: Record<PlanState, string> = {
  running: '#8f8cf4',
  needs_input: '#AD6400',
  error: '#C5353E',
  done: '#5fbf8f',
}

/** How one step reads in a list: a glyph and its colour. */
export const STEP_LOOK: Record<StepStatus, { glyph: string; color: string }> = {
  pending: { glyph: '○', color: '#9a9a96' },
  in_progress: { glyph: '●', color: STATE_COLOR.running },
  completed: { glyph: '✓', color: '#3B9C5F' },
  failed: { glyph: '✗', color: STATE_COLOR.error },
}

/** The numbers the bar draws, worked out from a plan. */
export type BandView = {
  title: string
  total: number
  done: number
  /** Steps in progress: savvy's faint layer ahead of the fill. */
  running: number
  state: PlanState
}

export const bandView = (p: BandPlan): BandView => ({
  title: p.title,
  total: p.steps.length,
  done: p.steps.filter(st => st.status === 'completed').length,
  running: p.steps.filter(st => st.status === 'in_progress').length,
  state: p.state,
})

/** The pill's words: "Tasks 1/3", "Needs input", "Error 1/3", "Done". */
export function bandLabel(v: BandView): string {
  if (v.state === 'done') return 'Done'
  if (v.state === 'needs_input') return 'Needs input'
  return `${v.state === 'error' ? 'Error' : 'Tasks'} ${v.done}/${v.total}`
}

export const bandRatio = (v: BandView): number => (v.state === 'done' ? 1 : v.total ? v.done / v.total : 0)

export const bandPercent = (v: BandView): string => `${Math.round(bandRatio(v) * 100)}%`

/** The line under the bar: the step at work, what waits on the person, or the step that failed. */
export function bandLine(p: BandPlan): string {
  const failed = p.steps.find(st => st.status === 'failed')
  const now = p.steps.find(st => st.status === 'in_progress')
  const nextUp = p.steps.find(st => st.status === 'pending')
  if (p.state === 'done') return 'All steps done'
  if (p.state === 'error') return `Failed: ${p.note || failed?.text || 'a step'}`
  if (p.state === 'needs_input') return `Needs your input${p.note ? `: ${p.note}` : now ? ` · ${now.text}` : ''}`
  return now ? `Now: ${now.text}` : nextUp ? `Next: ${nextUp.text}` : ''
}

// ---------- Desktop: one SVG row ----------

// The whole row is one SVG: the desktop wraps sibling elements onto new lines, so title, bar, percent and the
// crab live in one drawing; only the crew count and the dismiss are Buttons beside it.
export const BAND_H = 22
const BAR_H = 16
const CRAB_W = 26
const CELL = 3
// Right of the bar: the percent and its gaps, then the crab.
const RIGHT = 46
const pillWidth = (label: string) => Math.round(18 + label.length * 6.6)

/**
 * Where each part sits in a row `W` pixels wide. The title takes what it needs, up to 40% of the row, and is
 * left out when the row is too narrow for it and a bar the pill fits in; the bar takes the rest.
 */
export function bandLayout(title: string, label: string, W: number) {
  const pillW = pillWidth(label)
  const minBar = Math.max(60, pillW + 8)
  const slot = Math.min(W * 0.4, W - 16 - 12 - minBar - RIGHT - CRAB_W)
  // Under about eight letters a cut title says nothing: the alt text still names the plan.
  const shown = slot >= 64 ? fitText(title, 13, slot) : ''
  const barX = shown ? Math.round(16 + textWidth(shown, 13) + 12) : 16
  const barW = Math.max(pillW, W - barX - RIGHT - CRAB_W)
  return { title: shown, barX, barW, pillW, percentX: W - CRAB_W - 6 }
}

// The twinkle's four dot groups: cycle seconds while running, how far ahead each starts, cycle seconds when done.
const TWINKLE = [[2.2, 0, 3.2], [2.8, 0.7, 3.8], [1.9, 1.3, 4.4], [3.3, 0.4, 3.5]] as const

// The desktop makes this drawing anew on each redraw of the rows above the prompt (about once a second), and a new
// drawing starts its CSS animation over: the dots all snapped back to bright. A negative delay taken from the clock
// starts each group where it would be by now.
const twinkle = (now: number, isDone: boolean) =>
  TWINKLE.map(([run, ahead, done], i) => {
    const period = isDone ? done : run
    return `.t${i}{animation:tw ${period}s ease-in-out -${((now / 1000 + ahead) % period).toFixed(3)}s infinite}`
  }).join('')

// The two streams: how wide the repeating tile is, how long a pixel is, how many, and the seconds to move one tile.
const FLOW = [
  { tile: 60, w: 2, density: 0.45, secs: 2, seed: 1 },
  { tile: 96, w: 6, density: 0.07, secs: 1.2, seed: 5 },
] as const

const tile = (i: number, color: string) => {
  const f = FLOW[i]!
  const rects: string[] = []
  for (let c = 0; c < f.tile / CELL; c++) {
    for (let r = 0; r < Math.floor(BAR_H / CELL); r++) {
      if (noise(c + f.seed, r) < f.density) rects.push(`<rect x="${c * CELL + 1}" y="${r * CELL + 1}" width="${Math.min(f.w, f.tile - c * CELL - 1)}" height="2"/>`)
    }
  }
  return `<pattern id="p${i}" patternUnits="userSpaceOnUse" width="${f.tile}" height="${BAR_H}" fill="${color}">${rects.join('')}</pattern>`
}

// Phased by the clock like the twinkle, so a redraw carries on where the stream was.
const streams = (now: number) =>
  FLOW.map((f, i) => `.f${i}{animation:f${i} ${f.secs}s linear -${((now / 1000) % f.secs).toFixed(3)}s infinite}@keyframes f${i}{to{transform:translateX(${f.tile}px)}}`).join('')

export function bandSvg(v: BandView, W: number, isWorking: boolean, now = 0): string {
  const label = bandLabel(v)
  const { title, barX: BAR_X, barW: BAR_W, pillW, percentX } = bandLayout(v.title, label, W)
  const isDone = v.state === 'done'
  const color = STATE_COLOR[v.state]
  const ratio = bandRatio(v)
  const y0 = (BAND_H - BAR_H) / 2
  const fillW = Math.round(BAR_W * ratio)
  const runW = v.total ? Math.round((BAR_W * Math.min(v.total, v.done + v.running)) / v.total) : 0
  const dots: string[] = []

  // Left of the pill: two layers of pixels stream into it, faint at the start and bright at the head, with
  // sparkles that stay put and twinkle on top. Each layer is one repeating tile, moved by exactly its own width.
  const rows = Math.floor(BAR_H / CELL)
  const cols = Math.floor(fillW / CELL)
  for (let c = 0; c < cols; c += 2) {
    const r = Math.floor(noise(c, 11) * rows)
    if (noise(c, 23) < 0.2 + 0.6 * (c / Math.max(1, cols))) dots.push(`<rect class="t${Math.floor(noise(r, c) * 4)}" x="${c * CELL + 1}" y="${r * CELL + 1}" width="2" height="2"/>`)
  }
  // Steps in progress: a faint second layer.
  const faint: string[] = []
  for (let c = cols; c < Math.floor(runW / CELL); c++) {
    for (let r = 0; r < rows; r++) {
      if (noise(c + 7, r + 3) < 0.2) faint.push(`<rect class="t${Math.floor(noise(r + 5, c) * 4)}" x="${c * CELL + 1}" y="${r * CELL + 1}" width="1.7" height="1.7"/>`)
    }
  }

  const flow = FLOW.map((f, i) => `<rect class="f${i}" x="${-f.tile}" width="${fillW + f.tile}" height="${BAR_H}" fill="url(#p${i})"/>`).join('')

  const ticks: string[] = []
  for (let i = 1; i < v.total; i++) {
    const x = Math.round((BAR_W * i) / v.total)
    if (x > fillW + 4) ticks.push(`<rect x="${x}" y="${BAR_H / 2 - 4}" width="1.5" height="8" rx="0.75"/>`)
  }

  const pillX = Math.max(0, Math.min(BAR_W - pillW, fillW - pillW))
  const percent = bandPercent(v)

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${BAND_H}" viewBox="0 0 ${W} ${BAND_H}">
<style>
.t{fill:#1f1f1f}.m{fill:#8a8a8a}.k{fill:#e4e4e2}.tk{fill:#b4b4b0}.spark{fill:#4b47c9}
@media (prefers-color-scheme: dark){.t{fill:#ececec}.m{fill:#9a9a9a}.k{fill:#2c2c2c}.tk{fill:#5a5a5a}.spark{fill:#e6e5ff}}
/* Pixels twinkle in four out-of-phase groups; a finished bar settles to a slow glow. */
${twinkle(now, isDone)}
${isWorking ? streams(now) : ''}
@keyframes tw{0%,100%{opacity:1}50%{opacity:${isDone ? 0.8 : 0.3}}}
@media (prefers-reduced-motion: reduce){.t0,.t1,.t2,.t3,.f0,.f1{animation:none}}
</style>
<defs><clipPath id="c"><rect x="0" y="0" width="${BAR_W}" height="${BAR_H}" rx="${BAR_H / 2}"/></clipPath>
${FLOW.map((f, i) => tile(i, color)).join('')}
<linearGradient id="g"><stop offset="0" stop-color="#fff" stop-opacity="0.2"/><stop offset="1" stop-color="#fff"/></linearGradient>
<mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="${Math.max(1, fillW)}" height="${BAR_H}"><rect width="${Math.max(1, fillW)}" height="${BAR_H}" fill="url(#g)"/></mask></defs>
<circle cx="5" cy="${BAND_H / 2}" r="4" fill="${color}"/>
${title ? `<text class="t" x="16" y="${BAND_H / 2 + 4.5}" font-family="${FONT}" font-size="13" font-weight="500">${xml(title)}</text>` : ''}
<g transform="translate(${BAR_X},${y0})">
<rect class="k" width="${BAR_W}" height="${BAR_H}" rx="${BAR_H / 2}"/>
<g clip-path="url(#c)">
<g mask="url(#m)">${flow}</g>
<g class="spark">${dots.join('')}</g>
<g fill="${color}" opacity="0.7">${faint.join('')}</g>
<g class="tk">${ticks.join('')}</g>
</g>
<rect x="${pillX}" width="${pillW}" height="${BAR_H}" rx="${BAR_H / 2}" fill="${color}"/>
<text x="${pillX + pillW / 2}" y="${BAR_H / 2 + 4}" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="600" fill="#ffffff">${xml(label)}</text>
</g>
<text class="m" x="${percentX}" y="${BAND_H / 2 + 4.5}" text-anchor="end" font-family="${FONT}" font-size="12.5" font-variant-numeric="tabular-nums">${percent}</text>
${CRAB_CSS}${crab(W - CRAB_W + 1, 0, 'other', false, isWorking, 0.8)}
</svg>`
}

// ---------- Terminal: the same row in text ----------

export const bandBar = (v: BandView, width: number): string => {
  const filled = Math.round(width * bandRatio(v))
  return '━'.repeat(filled) + '─'.repeat(Math.max(0, width - filled))
}

const MIN_BAR = 6
const MIN_TITLE = 4

/**
 * Columns the terminal row gives its title and its bar, and which of the crab and the percent it keeps, so the
 * row fits `cols` with gaps of 2 and a column spare. A narrow row lets go of the crab, then the percent, then
 * shrinks the title; the label, the crew count and the ✕ always stay.
 */
export function bandColumns(title: string, label: string, percent: string, crew: string, cols: number) {
  let hasCrab = true
  let hasPercent = true
  // The label, the percent, the crab, the crew count and the ✕, with a gap of 2 before each part shown.
  const fixed = () => {
    const parts = [label.length, hasPercent ? percent.length : -1, hasCrab ? 1 : -1, crew ? crew.length : -1, 1].filter(n => n >= 0)
    // Title and bar come first: every part after them adds its own gap.
    return parts.reduce((s, n) => s + n + 2, 0) + 2 + 1
  }
  const wanted = Math.max(8, Math.min(30, title.length + 2, Math.floor(cols / 3)))
  if (cols - fixed() - wanted < MIN_BAR) hasCrab = false
  if (cols - fixed() - wanted < MIN_BAR) hasPercent = false
  const titleW = Math.max(MIN_TITLE, Math.min(wanted, cols - fixed() - MIN_BAR))
  const barW = Math.max(MIN_BAR, Math.min(40, cols - fixed() - titleW))
  return { titleW, barW, hasCrab, hasPercent }
}

// ---------- The row as elements ----------

/** Buttons the row carries, made by the caller: the crew count (or null) and the dismiss. */
export type BandButtons = { crew: unknown; crewLabel: string; dismiss: unknown }

export function drawBandDesktop(els: Elements['desktop'], p: BandPlan, cols: number, isWorking: boolean, buttons: BandButtons, now: number) {
  const { Box, Svg } = els
  const v = bandView(p)
  // About 8 CSS px per reported column; the rest is the crew count, the dismiss and their gaps.
  const width = Math.max(180, Math.min(1600, (cols || 100) * 8 - 96))
  return (
    <Box key="plan-row" flexDirection="row" alignItems="center" gap={1}>
      <Svg key="plan-svg" source={bandSvg(v, width, isWorking, now)} alt={`${p.title}: ${bandLabel(v)}, ${bandPercent(v)}`} width={width} height={BAND_H} />
      {buttons.crew as never}
      {buttons.dismiss as never}
    </Box>
  )
}

// The terminal's pastels: orange while it works, green when done, amber when it waits on you, red on an error.
export const TERM_COLOR: Record<PlanState, string> = { running: RUN, done: GOOD, needs_input: '#e8c27a', error: BAD }

const STEP_BLOCK: Record<StepStatus, { ch: string; color: string | undefined }> = {
  completed: { ch: '█', color: GOOD },
  in_progress: { ch: '▓', color: RUN },
  failed: { ch: '█', color: BAD },
  pending: { ch: '░', color: undefined },
}

/**
 * The full-width bar as runs of one block character each: one segment per step, a column between them, so
 * every step can be told apart and the one at work stands out. With more steps than the width can show as
 * segments, the same blocks run on without gaps, a cell per share of the steps.
 */
export function bandSegments(steps: readonly { status: StepStatus }[], width: number): { text: string; color: string | undefined; dim: boolean }[] {
  const n = steps.length
  if (!n || width < 1) return []
  const gaps = width >= n * 2 - 1 + (n - 1) ? 1 : 0
  const avail = width - gaps * (n - 1)
  const out: { text: string; color: string | undefined; dim: boolean }[] = []
  for (const [i, st] of steps.entries()) {
    const w = Math.floor(((i + 1) * avail) / n) - Math.floor((i * avail) / n)
    if (w < 1) continue
    if (i > 0 && gaps) out.push({ text: ' ', color: undefined, dim: false })
    const b = STEP_BLOCK[st.status]
    out.push({ text: b.ch.repeat(w), color: b.color, dim: st.status === 'pending' })
  }
  return out
}

export function drawBandTerminal(els: Elements['terminal'], p: BandPlan, cols: number, buttons: BandButtons) {
  const { Box, Text } = els
  const v = bandView(p)
  const label = bandLabel(v)
  const percent = bandPercent(v)
  const color = TERM_COLOR[v.state]
  const { hasCrab, hasPercent } = bandColumns(p.title, label, percent, buttons.crew ? buttons.crewLabel : '', cols)
  return (
    <Box key="plan-row" flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between" gap={2}>
        <Box flexShrink={1}>
          <Text color={color}>● </Text>
          <Text bold wrap="truncate-end">
            {p.title}
          </Text>
        </Box>
        <Box flexDirection="row" gap={2} flexShrink={0}>
          <Text bold color={color}>
            {label}
          </Text>
          {hasPercent ? <Text dimColor>{percent}</Text> : null}
          {hasCrab ? <Text color={CLAY}>▣</Text> : null}
          {buttons.crew as never}
          {buttons.dismiss as never}
        </Box>
      </Box>
      <Text wrap="truncate-end">
        {bandSegments(p.steps, Math.max(8, cols - 1)).map((r, i) => (
          <Text key={`s${i}`} color={r.color} dimColor={r.dim}>
            {r.text}
          </Text>
        ))}
      </Text>
    </Box>
  )
}
