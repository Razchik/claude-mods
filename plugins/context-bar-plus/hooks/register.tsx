import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren, RenderElement, SessionContextBreakdown, Timer } from 'claude-code'

import type { Category, Frame, Limit, Snapshot } from '../types'
import { allocate, blend, compact, easeOut, fit, paint, percent, wrapRows } from './cells'
import { barParts, barWidth, evenPace, markerCell } from './pace'
import { claudeDirOf, findPaths } from './platform'
import { publishStatus } from './status'

// The /mods switchboard turns this mod off in every chat with switches.json:
// "context-bar-plus": false is Off, "context-bar-plus:hidden": true is Hidden.
const NAME = 'context-bar-plus'
const SWITCH_MS = 3000
let isOff = false
let isHidden = false
let booted = false

// A short trace for finding out why nothing draws: the last lines, rewritten each time.
const lines: string[] = []

async function trace($: EngineInterface, what: string) {
  try {
    lines.push(`${new Date(await $.clock.now()).toISOString()} ${what}`)
    lines.splice(0, Math.max(0, lines.length - 30))
    await $.fs.write(`${claudeDirOf($)}/mods-logs/context-bar-plus.log`, lines.join('\n') + '\n')
  } catch {
    // Nowhere left to report it.
  }
}

const switchesPath = ($: EngineInterface) => `${claudeDirOf($)}/mods/switches.json`

const readSwitch = async ($: EngineInterface) => {
  let off = isOff
  let hidden = isHidden

  try {
    const path = switchesPath($)
    const json: unknown = (await $.fs.exists(path)) ? JSON.parse(String(await $.fs.read(path))) : {}
    const table = json !== null && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : {}
    off = table[NAME] === false
    hidden = table[`${NAME}:hidden`] === true
  } catch {
    // A broken or missing file changes nothing.
  }

  if (off !== isOff || hidden !== isHidden) {
    isOff = off
    isHidden = hidden
    $.ui.invalidate('ui.render')
  }
}

const COMMAND = 'context-bar-plus'
// Plan-limit windows, in the order the header shows them, with their short labels.
const LIMITS: ReadonlyArray<readonly [string, string]> = [
  ['five_hour', '5h'],
  ['seven_day', 'wk'],
]
const LIMIT_CELLS = 6
const LIMIT_COLORS = { ok: '#4f8bf0', warn: '#e3b341', bad: '#e5534b' } as const
// The reset countdowns only move with the clock: redraw this often.
const TICK_MS = 60_000

const limitColor = (percentUsed: number): string =>
  percentUsed >= 90 ? LIMIT_COLORS.bad : percentUsed >= 75 ? LIMIT_COLORS.warn : LIMIT_COLORS.ok

// 7_500_000 ms -> "2h05m", 1_800_000 -> "30m", 200_000_000 -> "2d7h"
const until = (ms: number): string => {
  const mins = Math.max(0, Math.round(ms / 60_000))

  if (mins >= 2880) {
    return `${Math.floor(mins / 1440)}d${Math.round((mins % 1440) / 60)}h`
  }

  if (mins >= 60) {
    return `${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, '0')}m`
  }

  return `${mins}m`
}
// Cells the prompt footer keeps clear at its edges.
const MARGIN = 4
// The box's border and padding, both sides.
const CHROME = 4
// Cells between two legend entries.
const GAP = 3
// One move of the bar: STEPS frames, FRAME_MS apart.
const FRAME_MS = 20
const STEPS = 36
// After a compaction the engine's count is the old one for a moment: it is
// asked again every SETTLE_MS, SETTLE_TRIES times at most.
const SETTLE_MS = 100
const SETTLE_TRIES = 20
// A settings change (the /config auto-compact toggle, the model's compaction
// window) moves the window and the buffer a moment after the engine re-reads
// its settings, and raises no measurement: the limits are asked again every
// SETTLE_MS, SETTLE_TRIES times at most.

// Category colours, by the engine's name for the category; one it gives no
// entry here keeps the engine's own colour.
const PALETTE: Record<string, string> = {
  'system prompt': '#88a5d4',
  'system tools': '#8ecfd0',
  'mcp tools': '#a98bf0',
  'custom agents': '#9fcf8c',
  'memory files': '#e6c86f',
  skills: '#e9a7c0',
  messages: '#d97757',
}
const LABEL: Record<string, string> = { 'system tools': 'tools', 'custom agents': 'agents' }
const TRACK = {
  dark: { free: '#3a3e4b', buffer: '#7a6a3a' },
  light: { free: '#d5d8e0', buffer: '#c9b98a' },
} as const
const MARK = '#e6c86f'
// How far the messages go toward the free space's colour during a compaction.
const DIM = 0.5

const isShown = atom({ plugin: 'context-bar-plus', key: 'isShown' } as const, true)
const snapshot = atom({ plugin: 'context-bar-plus', key: 'snapshot' } as const, null)
const frame = atom({ plugin: 'context-bar-plus', key: 'frame' } as const, null)

const bufferOf = (breakdown: SessionContextBreakdown): number =>
  breakdown.categories.find(row => row.kind === 'buffer')?.tokens ?? 0

const toSnapshot = (breakdown: SessionContextBreakdown, limits: Limit[], isLight: boolean): Snapshot => {
  const categories: Category[] = []
  let free = 0
  let buffer = 0

  for (const row of breakdown.categories) {
    if (row.kind === 'used' && row.tokens > 0) {
      categories.push({
        name: row.name,
        tokens: row.tokens,
        color: PALETTE[row.name.toLowerCase()] ?? row.color,
      })
    } else if (row.kind === 'free') {
      free = row.tokens
    } else if (row.kind === 'buffer') {
      buffer = row.tokens
    }
  }

  return {
    categories,
    used: breakdown.totalTokens,
    max: breakdown.rawMaxTokens,
    free,
    buffer,
    compactsAt: breakdown.isAutoCompactEnabled ? (breakdown.autoCompactThreshold ?? breakdown.rawMaxTokens - buffer) : null,
    limits,
    isLight,
  }
}

const toFrame = (shot: Snapshot, dim: number): Frame => ({
  tokens: Object.fromEntries(shot.categories.map(c => [c.name, c.tokens])),
  used: shot.used,
  dim,
})

const EMPTY: Frame = { tokens: {}, used: 0, dim: 0 }

const mix = (from: Frame, to: Frame, t: number): Frame => ({
  tokens: Object.fromEntries(
    Object.entries(to.tokens).map(([name, tokens]) => {
      const start = from.tokens[name] ?? 0

      return [name, start + (tokens - start) * t]
    }),
  ),
  used: from.used + (to.used - from.used) * t,
  dim: (from.dim ?? 0) + (to.dim - (from.dim ?? 0)) * t,
})

const isSame = (a: Frame, b: Frame): boolean => JSON.stringify(a) === JSON.stringify(b)

let timer: Timer | undefined
// Whether the main conversation is being compacted now.
let isCompacting = false
let settling: Timer | undefined
let watching: Timer | undefined

// Moves the drawn frame from `from` to the snapshot's own values.
const animate = async ($: EngineInterface, from: Frame, to: Frame) => {
  timer?.cancel()
  timer = undefined

  if (isSame(from, to)) {
    await update($, frame, () => to)

    return
  }

  let step = 0
  await update($, frame, () => from)
  timer = $.clock.every(FRAME_MS, () => {
    step += 1
    const next = step >= STEPS ? to : mix(from, to, easeOut(step / STEPS))

    if (step >= STEPS) {
      timer?.cancel()
      timer = undefined
    }

    void update($, frame, () => next)
  })
}

// `summary` estimates locally; `full` would send a token-count request per tool
// and memory file on every refresh. `grow` starts the bar from empty; `slide`
// moves it from where it stands.
const refresh = async ($: EngineInterface, motion: 'grow' | 'slide') => {
  const { context, rateLimits } = await $.session.usage({ breakdown: 'summary' })

  if (!context.breakdown) {
    return
  }

  const theme = (await $.config.list()).find(row => row.key === 'theme')?.value
  const limits = (rateLimits ?? []).map(({ kind, percentUsed, resetsAt }) => ({ kind, percentUsed, resetsAt }))
  const next = toSnapshot(context.breakdown, limits, typeof theme === 'string' && theme.startsWith('light'))
  const drawn = await read($, frame)
  await update($, snapshot, () => next)
  const usedPct = next.max > 0 ? Math.round((next.used / next.max) * 100) : 0
  await publishStatus($, `${usedPct}% of context used`, usedPct >= 90 ? 'bad' : usedPct >= 75 ? 'warn' : 'ok')
  await animate($, motion === 'grow' || drawn === null ? EMPTY : drawn, toFrame(next, isCompacting ? 1 : 0))
}

// The messages dim while a compaction runs; once it is done they take their
// colour back as the bar slides to what is left.
const setCompacting = async ($: EngineInterface, compacts: boolean) => {
  isCompacting = compacts

  if (await read($, isShown)) {
    await refresh($, 'slide')
  }
}

// The compacted conversation is in place just after the hook returns, and no
// measurement is raised for it, so the bar waits here for the count to move.
const settle = async ($: EngineInterface) => {
  const before = (await read($, snapshot))?.used
  let tries = 0
  settling?.cancel()

  const mine = $.clock.every(SETTLE_MS, () => {
    void (async () => {
      tries += 1
      const { context } = await $.session.usage({ breakdown: 'summary' })

      if (settling === mine && (context.breakdown?.totalTokens !== before || tries >= SETTLE_TRIES)) {
        mine.cancel()
        settling = undefined
        await setCompacting($, false)
      }
    })()
  })
  settling = mine
}

// Waits for the window or the buffer to move from what the bar shows, then
// slides the bar to them; a settings change that leaves both alone ends the
// wait with the bar as it was.
const watchLimits = async ($: EngineInterface) => {
  const shot = await read($, snapshot)
  watching?.cancel()
  watching = undefined

  if (shot === null || !(await read($, isShown))) {
    return
  }

  let tries = 0
  const mine = $.clock.every(SETTLE_MS, () => {
    void (async () => {
      tries += 1
      const { breakdown } = (await $.session.usage({ breakdown: 'summary' })).context
      const isMoved =
        breakdown !== undefined &&
        (breakdown.rawMaxTokens !== shot.max ||
          bufferOf(breakdown) !== shot.buffer ||
          breakdown.isAutoCompactEnabled !== (shot.compactsAt !== null))

      if (watching === mine && (isMoved || tries >= SETTLE_TRIES)) {
        mine.cancel()
        watching = undefined

        if (isMoved && (await read($, isShown))) {
          await refresh($, 'slide')
        }
      }
    })()
  })
  watching = mine
}

// Runs at session.start, and again at the first draw or measurement when the mod was installed
// or reloaded mid-session and no session.start came: once per load.
async function boot($: EngineInterface) {
  if (booted) {
    return
  }

  booted = true
  await findPaths($)
  await $.process.run(['powershell', '-NoProfile', '-Command', `New-Item -ItemType Directory -Force '${claudeDirOf($)}/mods-logs' | Out-Null`], { timeoutMs: 10_000 }).catch(() => undefined)
  await trace($, 'boot')
  await $.command.register({
    name: COMMAND,
    description: 'Show or hide the context bar',
  })
  // The reset countdowns move with the clock, not with the context: redraw once a minute while shown.
  $.clock.every(TICK_MS, () => {
    void (async () => {
      if (await read($, isShown)) {
        $.ui.invalidate('ui.render')
      }
    })()
  })
  // The /mods switchboard: another chat, or the pane, flips switches.json.
  await readSwitch($)
  $.clock.every(SWITCH_MS, () => {
    void readSwitch($)
  })
  await refresh($, 'grow').catch(err => trace($, `refresh failed: ${String(err)}`))
  await trace($, `booted, snapshot ${(await read($, snapshot)) === null ? 'null' : 'set'}`)
}

// Draws the bar, with `hint` (the engine's own line, or the other mods' rows) after it.
// `columns` and `rows` are the room the surface gives it.
async function drawBar($: EngineInterface, e: Parameters<EngineInterface['ui']['resolve']>[0], hint: RenderChildren, columns: number, rows: number): Promise<RenderElement | undefined> {
  const shot = await read($, snapshot)

  if (isOff || isHidden || shot === null || !(await read($, isShown))) {
    return undefined
  }

  const { Box, Text } = $.ui.resolve(e)
  const isTerminal = e.surface === 'terminal'
  const now = (await read($, frame)) ?? toFrame(shot, 0)
  const track = shot.isLight ? TRACK.light : TRACK.dark
  const tint = (c: Category): string =>
    c.name.toLowerCase() === 'messages' ? blend(c.color, track.free, (now.dim ?? 0) * DIM) : c.color
  const outer = Math.max(24, columns - MARGIN)

  const entries = [
    ...shot.categories.map(c => ({
      color: tint(c),
      name: LABEL[c.name.toLowerCase()] ?? c.name.toLowerCase(),
      tokens: compact(c.tokens),
      share: ` ${percent(c.tokens, shot.max)}`,
    })),
    { color: track.free, name: 'free', tokens: compact(shot.free), share: '' },
    ...(shot.buffer > 0
      ? [
          {
            color: track.buffer,
            name: 'autocompact buffer',
            tokens: compact(shot.buffer),
            share: ` ${percent(shot.buffer, shot.max)}`,
          },
        ]
      : []),
  ]
  // A short terminal clips what is drawn under the prompt from the bottom, so
  // the drawing gives up its legend, then its box, before that happens.
  const legendRows = wrapRows(
    entries.map(entry => `■ ${entry.name} ${entry.tokens}${entry.share}`.length),
    GAP,
    outer - CHROME,
  )
  const shape = fit(rows, legendRows)
  const width = shape === 'bare' ? outer : outer - CHROME

  // The buffer takes whole cells at the right end, so the mark that opens it
  // has a cell of its own; the categories and the free space share the rest
  // in half cells.
  const reserve = shot.buffer > 0 ? Math.max(1, Math.round((shot.buffer / shot.max) * width)) : 0
  const drawn = shot.categories.map(c => now.tokens[c.name] ?? 0)
  const open = Math.max(0, shot.max - shot.buffer - drawn.reduce((sum, t) => sum + t, 0))
  const halves = allocate([...drawn, open], (width - reserve) * 2)
  const colors = [...shot.categories.map(tint), track.free]
  const runs = paint(halves.flatMap((n, i) => Array<string>(n).fill(colors[i] ?? track.free)))

  const limit = shot.max - shot.buffer
  const compactsAt = shot.compactsAt === undefined ? (shot.buffer > 0 ? limit : null) : shot.compactsAt
  const load = limit > 0 ? shot.used / limit : 0
  const badge = load < 0.6 ? 'success' : load < 0.85 ? 'warning' : 'error'

  // Plan limits (5-hour, weekly) go in the header's middle, in the richest form that fits:
  // a bar and a countdown, then the countdown alone, then the percent alone, then nothing.
  const clock = await $.clock.now()
  const windows = LIMITS.flatMap(([kind, label]) => {
    const row = (shot.limits ?? []).find(l => l.kind === kind)

    if (!row) {
      return []
    }

    const pct = `${Math.round(row.percentUsed)}%`
    const left = row.resetsAt ? Date.parse(row.resetsAt) - clock : Number.NaN

    return [
      {
        kind,
        label,
        pct,
        used: row.percentUsed,
        color: limitColor(row.percentUsed),
        filled: row.percentUsed > 0 ? Math.min(LIMIT_CELLS, Math.max(1, Math.round((row.percentUsed / 100) * LIMIT_CELLS))) : 0,
        reset: Number.isFinite(left) ? until(left) : '',
        // Where the bar would stand if the window were spent evenly; null when the window's length or reset is unknown.
        marker: markerCell(evenPace(kind, row.resetsAt, clock), LIMIT_CELLS),
      },
    ]
  })
  const rightText = `${compact(now.used)} of ${compact(shot.max)}${
    compactsAt === null ? ' · auto-compact off' : ` · compacts at ${compact(compactsAt)}`
  }  ${percent(now.used, shot.max)} `
  const room = width - '◆ context'.length - rightText.length - (isTerminal ? 3 : 7)
  const widthOf = (w: (typeof windows)[number], form: 'bar' | 'text' | 'pct'): number =>
    w.label.length + 1 + w.pct.length + (form === 'bar' ? barWidth(LIMIT_CELLS, w.marker) + 1 : 0) + (form !== 'pct' && w.reset ? (isTerminal ? 3 : 2) + w.reset.length : 0)
  const form = (['bar', 'text', 'pct'] as const).find(
    f => windows.length > 0 && windows.reduce((n, w) => n + widthOf(w, f), 0) + (windows.length - 1) * 3 <= room,
  )
  const limitBoxes =
    form === undefined
      ? []
      : windows.map(w => (
          <Box key={w.kind}>
            <Text dimColor>{w.label} </Text>
            {form === 'bar' ? (
              isTerminal ? (
                <Box>
                  {/* Thin lines, not blocks, so these read apart from the context bar below. The tick is the even pace. */}
                  {barParts(w.filled, LIMIT_CELLS, w.marker).map((part, i) =>
                    part.kind === 'marker' ? (
                      <Text key={i} bold>
                        │
                      </Text>
                    ) : part.kind === 'used' ? (
                      <Text key={i} color={w.color}>
                        {'━'.repeat(part.n)}
                      </Text>
                    ) : (
                      <Text key={i} dimColor>
                        {'─'.repeat(part.n)}
                      </Text>
                    ),
                  )}
                  <Text> </Text>
                </Box>
              ) : (
                <Box width={barWidth(LIMIT_CELLS, w.marker) + 1} paddingRight={1}>
                  {barParts(w.filled, LIMIT_CELLS, w.marker).map((part, i) =>
                    part.kind === 'marker' ? (
                      // The tick takes the colour of the bar under it, so the bar stays one unbroken strip.
                      <Box key={i} width={1} height={1} backgroundColor={w.filled > (w.marker ?? 0) ? w.color : track.free}>
                        <Text bold>│</Text>
                      </Box>
                    ) : (
                      <Box key={i} width={part.n} height={1} backgroundColor={part.kind === 'used' ? w.color : track.free} />
                    ),
                  )}
                </Box>
              )
            ) : null}
            <Text bold color={w.color}>
              {w.pct}
            </Text>
            {/* The terminal gives the ⏱ emoji one cell but draws it two wide, over the time: plain brackets there. */}
            {form !== 'pct' && w.reset ? <Text dimColor>{isTerminal ? ` (${w.reset})` : ` ⏱${w.reset}`}</Text> : null}
          </Box>
        ))

  const head = (
    <Box key="head" justifyContent="space-between" marginBottom={isTerminal ? 0 : 1}>
      <Box>
        <Text color="claude">◆ </Text>
        <Text bold>context</Text>
      </Box>
      {limitBoxes.length > 0 ? (
        <Box columnGap={isTerminal ? 1 : 2}>
          {limitBoxes.flatMap((box, i) => (i === 0 ? [box] : [<Text dimColor>·</Text>, box]))}
        </Box>
      ) : null}
      <Box>
        <Text bold>{compact(now.used)}</Text>
        <Text dimColor>
          {' '}
          of {compact(shot.max)}
          {compactsAt === null ? ' · auto-compact off' : ` · compacts at ${compact(compactsAt)}`}{' '}
        </Text>
        <Text bold color="inverseText" backgroundColor={badge}>
          {' '}
          {percent(now.used, shot.max)}{' '}
        </Text>
      </Box>
    </Box>
  )
  const textBar = (
    <Box key="bar">
      {runs.map(run => (
        <Text color={run.color} backgroundColor={run.backgroundColor}>
          {run.text}
        </Text>
      ))}
      {reserve > 0 ? (
        <Text color={MARK} backgroundColor={track.buffer}>
          ▏
        </Text>
      ) : null}
      {reserve > 1 ? <Text color={track.buffer}>{'█'.repeat(reserve - 1)}</Text> : null}
    </Box>
  )

  // A graphical surface draws the bar as boxes sized by flex, so it fills the width it is given whatever
  // its font does with block characters; the terminal keeps its half-cell characters.
  // flexGrow takes at most 10000: the share of the window, in thousandths.
  const grow = (tokens: number): number => (shot.max > 0 ? Math.round((tokens / shot.max) * 1000 * 100) / 100 : 0)
  const bar = isTerminal ? (
    textBar
  ) : (
    <Box key="bar" width="100%" overflow="hidden">
      {shot.categories.map((c, i) =>
        (drawn[i] ?? 0) > 0 ? <Box key={c.name} flexGrow={grow(drawn[i] ?? 0)} height={1} backgroundColor={tint(c)} /> : null,
      )}
      {open > 0 ? <Box key="free" flexGrow={grow(open)} height={1} backgroundColor={track.free} /> : null}
      {shot.buffer > 0 ? <Box key="buffer" flexGrow={grow(shot.buffer)} height={1} backgroundColor={track.buffer} /> : null}
    </Box>
  )

  if (shape === 'bare') {
    return (
      <Box flexDirection="column">
        <Box flexDirection="column" width={outer}>
          {head}
          {bar}
        </Box>
        {hint}
      </Box>
    )
  }

  return (
    <Box flexDirection="column">
      <Box flexDirection="column" width={outer} borderStyle="round" borderColor="subtle" paddingX={isTerminal ? 1 : 2} paddingY={isTerminal ? 0 : 1}>
        {head}
        {bar}
        {shape === 'full' ? (
          <Box key="legend" flexWrap="wrap" columnGap={isTerminal ? GAP : GAP + 1} marginTop={isTerminal ? 0 : 1}>
            {entries.map(entry => (
              <Box>
                <Text color={entry.color}>■</Text>
                <Text dimColor={entry.name === 'free'}> {entry.name} </Text>
                <Text bold>{entry.tokens}</Text>
                <Text dimColor>{entry.share}</Text>
              </Box>
            ))}
          </Box>
        ) : null}
      </Box>
      {hint}
    </Box>
  )

}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await boot($)

    return next(e)
  })

  on('command.run', { command: COMMAND }, async $ => {
    const shows = !(await read($, isShown))
    await update($, isShown, () => shows)

    if (shows) {
      await refresh($, 'grow')
    }

    return { text: shows ? 'Context bar shown.' : 'Context bar hidden.' }
  })

  on('session.measure', async ($, e, next) => {
    await boot($)

    if ((e.changed.includes('context') || e.changed.includes('rateLimits')) && (await read($, isShown))) {
      await refresh($, 'slide')
    }

    return next(e)
  })

  // A /config row (the auto-compact toggle among them) is written, then the
  // engine measures against it.
  on('config.set', async ($, e, next) => {
    const done = await next(e)
    await watchLimits($)

    return done
  })

  // The engine re-reads the merged settings once a settings file changes;
  // another plugin's read changes nothing the bar draws.
  on('settings.read', async ($, e, next) => {
    const settings = await next(e)

    if (e.source === undefined && next.origin.plugin === 'engine') {
      await watchLimits($)
    }

    return settings
  })

  on('session.compact', async ($, e, next) => {
    // A precompute installs nothing, and a subagent's transcript is not the bar's.
    if (e.trigger === 'precompute' || e.agentId !== undefined) {
      return next(e)
    }

    settling?.cancel()
    settling = undefined
    await setCompacting($, true)
    let isCompacted = false

    try {
      const done = await next(e)
      isCompacted = done.skip === undefined

      return done
    } finally {
      if (isCompacted && (await read($, isShown))) {
        await settle($)
      } else {
        await setCompacting($, false)
      }
    }
  }).catch((_, e, next) => next(e))

  // The hint line is the one site under the prompt box: on the terminal the bar goes above the
  // engine's own line, which `next(e)` still draws.
  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    const hint = await next(e)

    if (!booted) {
      void boot($)
    }

    // Only the terminal draws the bar under the prompt; the desktop app has it above.
    if (e.surface !== 'terminal') {
      return hint
    }

    return (await drawBar($, e, hint, e.viewport?.columns ?? 80, e.viewport?.rows ?? 24)) ?? hint
  })

  // Every graphical surface (the desktop app) gets the bar in the band above the prompt.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const others = await next(e)

    if (!booted) {
      void boot($)
    }

    if (e.surface === 'terminal' || e.props.hasSurvey) {
      return others
    }

    const rest = others && others.type !== 'engine' ? others : null
    return (await drawBar($, e, rest, e.props.bodyColumns + MARGIN, 40)) ?? others
  })
}
