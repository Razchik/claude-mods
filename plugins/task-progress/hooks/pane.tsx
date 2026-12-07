import type { Elements } from 'claude-code'

import type { AgentRun, PaneView } from '../types'
import { colorOf, costumeOf, CRAB_CSS, CRAB_SCALE, crab, FONT, fitText, textWidth, tierOf, xml } from './draw'
import { fmtCost, fmtTime, fmtTokens, modelName } from './usage'

// The agents pane: savvy-progress's panel (johnnyvizz/claude-kit, MIT; see LICENSE), drawn from task-progress's own
// tracking of every subagent in the chat. Desktop rows are one SVG each over a dotted grid; the terminal gets
// the same rows in text. Pure: runs and the pane's buttons in, elements out.

// ---------- Numbers ----------

export const elapsed = (a: AgentRun, at: number): number => (a.endedAt || Math.max(at, a.startedAt)) - a.startedAt

export function totals(list: readonly AgentRun[], at: number) {
  const cost = list.reduce((s, a) => s + a.costUsd, 0)
  const tokens = list.reduce((s, a) => s + a.tokens, 0)
  const start = Math.min(...list.map(a => a.startedAt))
  const end = Math.max(...list.map(a => a.endedAt || Math.max(at, a.startedAt)))
  return { cost, tokens, time: list.length ? end - start : 0 }
}

type Totals = ReturnType<typeof totals>

// "Opus 5.5 · low" for a run, or just the model when no effort was seen.
const runModel = (a: AgentRun): string => (a.effort ? `${modelName(a.model)} · ${a.effort}` : modelName(a.model))

// A finished run is full; a running one has no step count of its own, so its bar shows the context, grey.
const progressOf = (a: AgentRun): number | null => (a.status === 'done' ? 1 : null)

const ctxOf = (a: AgentRun): number => (a.contextMax ? Math.min(100, Math.round((a.contextTokens / a.contextMax) * 100)) : 0)

/** The step slot: what a running agent is doing now, or how many steps a finished one took. */
export function stepText(a: AgentRun): string {
  if (a.status === 'running') return a.note ? `Step ${a.count} · ${a.note}` : 'Getting started'
  return `${a.count} step${a.count === 1 ? '' : 's'}`
}

const tierLabel = (a: AgentRun): string => {
  const tier = tierOf(a.type, a.model, a.description)
  return tier === 'other' ? a.type : tier
}

// ---------- Desktop drawings: each row is one SVG, as the band above the prompt is ----------

// The pane's backdrop: a dotted grid as tall as the content laid over it; the row SVGs are transparent, so it
// shows through between their marks.
const GRID_STEP = 16
// A Text or Button row on the desktop is about 20px; the grid errs taller.
const LINE_H = 24
// The engine refuses an Svg taller than 4096px, so a long grid is stacked from tiles of at most this height; a
// multiple of GRID_STEP keeps the dots aligned.
const GRID_TILE = 4096
export const AGENT_H = 66
const gridTiles = (H: number) => Array.from({ length: Math.ceil(H / GRID_TILE) }, (_, i) => Math.min(GRID_TILE, H - i * GRID_TILE))
const gridSvg = (W: number, H: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<style>.d{fill:#d9d8d4}@media (prefers-color-scheme: dark){.d{fill:#3a3a38}}</style>
<defs><pattern id="g" width="${GRID_STEP}" height="${GRID_STEP}" patternUnits="userSpaceOnUse"><circle class="d" cx="${GRID_STEP / 2}" cy="${GRID_STEP / 2}" r="1"/></pattern></defs>
<rect width="${W}" height="${H}" fill="url(#g)"/>
</svg>`

const PANE_CSS = `<style>
.t{fill:#1f1f1f}.s{fill:#6b6b68}.m{fill:#9a9a96}.k{fill:#ecebe8}.ln{stroke:#e4e4e1}.tile{fill:#f4f3f0}
@media (prefers-color-scheme: dark){.t{fill:#ececec}.s{fill:#a8a8a4}.m{fill:#7d7d79}.k{fill:#2c2c2b}.ln{stroke:#333331}.tile{fill:#262625}}
.live{animation:p 1.6s ease-in-out infinite}@keyframes p{50%{opacity:.3}}
@media (prefers-reduced-motion: reduce){.live{animation:none}}
</style>`

const statusMark = (x: number, y: number, status: string, color: string): string => {
  if (status === 'running') return `<circle class="live" cx="${x}" cy="${y}" r="3.5" fill="${color}"/>`
  if (status === 'done') return `<path d="M${x - 5} ${y}l3.5 3.5 6.5-7" fill="none" stroke="#3B9C5F" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
  return `<path d="M${x - 4} ${y - 4}l8 8M${x + 4} ${y - 4}l-8 8" stroke="#D0453F" stroke-width="1.8" stroke-linecap="round"/>`
}


const svg = (W: number, H: number, body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${PANE_CSS}${CRAB_CSS}${body}</svg>`

export const HEADER_H = 44

// The pane's own title says "Task Progress": the header is the three totals.
function headerSvg(W: number, t: Totals): string {
  const gap = 6
  const tw = (W - gap * 2) / 3
  const tile = (i: number, k: string, v: string) =>
    `<rect class="tile" x="${i * (tw + gap)}" y="0" width="${tw}" height="40" rx="8"/>
<text class="s" x="${i * (tw + gap) + 9}" y="16" font-family="${FONT}" font-size="11">${k}</text>
<text class="t" x="${i * (tw + gap) + 9}" y="33" font-family="${FONT}" font-size="15" font-weight="600" font-variant-numeric="tabular-nums">${v}</text>`
  return svg(W, HEADER_H, `${tile(0, 'Cost', '≈' + fmtCost(t.cost))}${tile(1, 'Tokens', fmtTokens(t.tokens))}${tile(2, 'Time', fmtTime(t.time))}`)
}

export function agentSvg(W: number, a: AgentRun, at: number): string {
  const tier = tierOf(a.type, a.model, a.description)
  const color = colorOf(tier)
  const ctx = ctxOf(a)
  const textW = W - 42 - 22
  const meta = [runModel(a)]
  if (a.round > 1) meta.push(`round ${a.round}`)
  if (a.status === 'failed') meta.push('error')
  const barW = textW
  const progress = progressOf(a)
  const stats = `ctx ${ctx}% · ${fmtTokens(a.contextTokens)}  ≈${fmtCost(a.costUsd)}  ${fmtTime(elapsed(a, at))}`
  const steps = stepText(a)
  const stepsW = Math.max(0, barW - textWidth(stats, 11) - 12)
  // Without a step count the bar falls back to the context, drawn grey.
  const fillW = Math.round(barW * (progress ?? ctx / 100))
  return svg(
    W,
    AGENT_H,
    `${crab(0, 14, costumeOf(a.type, a.model, a.description), false, a.status === 'running', CRAB_SCALE)}
<text class="t" x="42" y="18" font-family="${FONT}" font-size="13" font-weight="600">${xml(fitText(a.description || a.type, 13, textW))}</text>
<text x="42" y="34" font-family="${FONT}" font-size="11"><tspan fill="${color}">${xml(tierLabel(a))}</tspan><tspan class="s">  ${xml(meta.join('  ·  '))}</tspan></text>
${steps && stepsW > 30 ? `<text class="t" x="42" y="49" font-family="${FONT}" font-size="11" font-variant-numeric="tabular-nums">${xml(fitText(steps, 11, stepsW))}</text>` : ''}
<text class="s" x="${42 + barW}" y="49" text-anchor="end" font-family="${FONT}" font-size="11" font-variant-numeric="tabular-nums">${stats}</text>
<rect class="k" x="42" y="55" width="${barW}" height="4" rx="2"/><rect${progress === null ? ' class="m"' : ''} x="42" y="55" width="${fillW}" height="4" rx="2"${progress === null ? '' : ` fill="${color}"`}/>
${statusMark(W - 8, 16, a.status, color)}
<line class="ln" x1="0" y1="65.5" x2="${W}" y2="65.5"/>`,
  )
}

function compactSvg(W: number, list: readonly AgentRun[], t: Totals): string {
  const icons = [...list.filter(a => a.status === 'running'), ...list.filter(a => a.status !== 'running')].map(a => ({
    k: costumeOf(a.type, a.model, a.description),
    c: colorOf(tierOf(a.type, a.model, a.description)),
    s: a.status,
  }))
  const fit = Math.max(1, Math.floor((W - 150) / 36))
  const shown = icons.slice(0, fit)
  const more = icons.length - shown.length
  const body = shown
    .map((ic, i) => crab(i * 36, 0, ic.k, false, ic.s === 'running', CRAB_SCALE) + (ic.s === 'running' ? `<circle class="live" cx="${i * 36 + 32}" cy="4" r="3" fill="${ic.c}"/>` : ''))
    .join('')
  const x = shown.length * 36 + (more ? 4 : 0)
  return svg(
    W,
    32,
    `${body}${more ? `<text class="s" x="${x}" y="21" font-family="${FONT}" font-size="12">+${more}</text>` : ''}
<text class="s" x="${W}" y="21" text-anchor="end" font-family="${FONT}" font-size="12" font-variant-numeric="tabular-nums">≈${fmtCost(t.cost)} · ${fmtTokens(t.tokens)} · ${fmtTime(t.time)}</text>`,
  )
}

// ---------- Terminal: the same rows in text ----------

const ctxBar = (pct: number, width: number): string => {
  const filled = Math.round((width * pct) / 100)
  return '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled))
}

export const STATUS_GLYPH: Record<string, string> = { running: '●', done: '✓', failed: '✗' }

// ---------- The pane ----------

/** What the pane draws, and the Buttons the caller made for it. */
export type PaneInput = {
  agents: readonly AgentRun[]
  /** Clock time to measure running agents against. */
  at: number
  view: PaneView
  cols: number
  buttons: { compact: unknown; done: unknown; hide: unknown }
}

const split = (list: readonly AgentRun[]) => ({
  running: list.filter(a => a.status === 'running').reverse(),
  finished: list.filter(a => a.status !== 'running').reverse(),
})

const EMPTY = 'No subagents yet. They show up here when Claude starts one.'
const EMPTY_TITLE = 'No subagents yet'
const EMPTY_HINT = 'They show up here when Claude starts one.'
// The empty state is one Svg of a known height, so the grid under it is sized to match and never wraps into a scroll.
const EMPTY_H = 88

function emptySvg(W: number): string {
  const pad = 16
  const maxW = W - pad * 2
  // The hint is cut into as many lines as the width needs (two at the floor), never one that runs off the edge.
  const words = EMPTY_HINT.split(' ')
  const lines: string[] = []
  for (const w of words) {
    const cur = lines[lines.length - 1]
    if (cur !== undefined && textWidth(`${cur} ${w}`, 12) <= maxW) lines[lines.length - 1] = `${cur} ${w}`
    else lines.push(w)
  }
  const hint = lines.slice(0, 2).map((l, i) => `<text class="m" x="${W / 2}" y="${52 + i * 17}" text-anchor="middle" font-family="${FONT}" font-size="12">${xml(fitText(l, 12, maxW))}</text>`).join('')
  return svg(
    W,
    EMPTY_H,
    `<text class="s" x="${W / 2}" y="30" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="600">${xml(fitText(EMPTY_TITLE, 14, maxW))}</text>${hint}`,
  )
}

export function drawPaneDesktop(els: Elements['desktop'], p: PaneInput) {
  const { Box, Text, Svg } = els
  const { running, finished } = split(p.agents)
  const t = totals(p.agents, p.at)
  const summary = `≈${fmtCost(t.cost)}, ${fmtTokens(t.tokens)} tokens, ${fmtTime(t.time)}`
  const W = Math.max(240, Math.min(900, (p.cols || 40) * 8 - 8))
  const buttons = (
    <Box key="buttons" flexDirection="row" gap={2}>
      {p.buttons.compact as never}
      {p.buttons.hide as never}
    </Box>
  )
  if (p.view.isCompact) {
    return (
      <Box flexDirection="column" gap={1}>
        <Svg key="compact-svg" source={compactSvg(W, p.agents, t)} alt={`${p.agents.length} agents, ${summary}`} width={W} height={32} />
        {buttons}
      </Box>
    )
  }
  const isEmpty = p.agents.length === 0
  const shownDone = p.view.isDoneCollapsed ? 0 : finished.length
  const lines = 1 + (running.length > 0 ? 1 : 0) + (finished.length > 0 ? 1 : 0)
  const gridH = HEADER_H + lines * LINE_H + (isEmpty ? EMPTY_H : 0) + (running.length + shownDone) * AGENT_H
  return (
    <Box flexDirection="column">
      {/* The grid sizes the pane; the content is placed over it, as an absolute Box paints over the siblings before it. */}
      {gridTiles(gridH).map((tileH, i) => (
        <Svg key={`grid-${i}`} source={gridSvg(W, tileH)} alt="dotted grid" width={W} height={tileH} />
      ))}
      <Box flexDirection="column" position="absolute" top={0} left={0} right={0}>
        <Svg key="header-svg" source={headerSvg(W, t)} alt={summary} width={W} height={HEADER_H} />
        {buttons}
        {isEmpty && <Svg key="empty-svg" source={emptySvg(W)} alt={EMPTY} width={W} height={EMPTY_H} />}
        {running.length > 0 && (
          <Text key="h-run" dimColor>
            {`Running · ${running.length}`}
          </Text>
        )}
        {running.map(a => (
          <Svg key={a.id} source={agentSvg(W, a, p.at)} alt={`${a.description}: ${modelName(a.model)}, running, ${stepText(a)}`} width={W} height={AGENT_H} />
        ))}
        {finished.length > 0 && (p.buttons.done as never)}
        {!p.view.isDoneCollapsed &&
          finished.map(a => (
            <Svg key={a.id} source={agentSvg(W, a, p.at)} alt={`${a.description}: ${modelName(a.model)}, ${a.status === 'failed' ? 'stopped' : 'finished'}`} width={W} height={AGENT_H} />
          ))}
      </Box>
    </Box>
  )
}

export function drawPaneTerminal(els: Elements['terminal'], p: PaneInput) {
  const { Box, Text } = els
  const { running, finished } = split(p.agents)
  const t = totals(p.agents, p.at)
  const cols = Math.max(24, p.cols || 40)
  const barW = Math.max(6, Math.min(20, cols - 34))
  const row = (a: AgentRun) => {
    const tier = tierOf(a.type, a.model, a.description)
    const color = colorOf(tier)
    const ctx = ctxOf(a)
    const progress = progressOf(a)
    return (
      <Box key={a.id} flexDirection="column" marginBottom={1}>
        <Box flexDirection="row" gap={1}>
          <Text color={color}>▣</Text>
          <Text bold wrap="truncate-end">
            {a.description || a.type}
          </Text>
          <Text color={a.status === 'failed' ? 'red' : a.status === 'done' ? 'green' : color}>{STATUS_GLYPH[a.status]}</Text>
        </Box>
        <Text dimColor wrap="truncate-end">
          {'  '}
          {tierLabel(a)} · {runModel(a)}
          {a.round > 1 ? ` · round ${a.round}` : ''}
          {a.status === 'failed' ? ' · error' : ''}
        </Text>
        <Text wrap="truncate-end">
          {'  '}
          {stepText(a)}
        </Text>
        <Text wrap="truncate-end">
          {'  '}
          {progress === null ? <Text dimColor>{ctxBar(ctx, barW)}</Text> : <Text color={color}>{ctxBar(progress * 100, barW)}</Text>}
          <Text dimColor>
            {' '}
            ctx {ctx}% · {fmtTokens(a.contextTokens)} ≈{fmtCost(a.costUsd)} {fmtTime(elapsed(a, p.at))}
          </Text>
        </Text>
      </Box>
    )
  }

  return (
    <Box flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between" gap={1}>
        <Text dimColor wrap="truncate-end">
          ≈{fmtCost(t.cost)} · {fmtTokens(t.tokens)} tokens · {fmtTime(t.time)}
        </Text>
        <Box flexDirection="row" gap={2} flexShrink={0}>
          {p.buttons.compact as never}
          {p.buttons.hide as never}
        </Box>
      </Box>
      {p.view.isCompact ? (
        <Text wrap="truncate-end">
          {[...running, ...finished].map(a => (
            <Text key={a.id} color={colorOf(tierOf(a.type, a.model, a.description))}>
              {STATUS_GLYPH[a.status]}{' '}
            </Text>
          ))}
        </Text>
      ) : (
        <Box flexDirection="column" marginTop={1}>
          {p.agents.length === 0 && <Text dimColor>{EMPTY}</Text>}
          {running.length > 0 && <Text dimColor>{`Running · ${running.length}`}</Text>}
          {running.map(row)}
          {finished.length > 0 && (p.buttons.done as never)}
          {!p.view.isDoneCollapsed && finished.map(row)}
        </Box>
      )}
    </Box>
  )
}

