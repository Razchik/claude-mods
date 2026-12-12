import { atom, read, update } from 'claude-code'
import type { Elements, EngineInterface, Register } from 'claude-code'

import type { AgentRun, PaneView } from '../types'
import { doneLabel, drawPaneDesktop, drawPaneTerminal, GOOD, stepsLabel } from './pane'
import { cut } from './plan'
import { claudeDirOf, findPaths, mkdirs, removeFile } from './platform'
import { liveWords, STEP_KEEP } from './steps'
import { costOf, norm, windowOf } from './usage'
import type { Usage } from './usage'

// Subagents: every subagent of the chat in savvy's agents pane.
// The drawing is in pane.tsx; this file keeps the runs and hooks the engine. (The plan and the bar above the
// prompt live in the overview mod.)

const NAME = 'subagents'
const PANE = 'helpers'
// The name a person reads.
const TITLE = 'Subagents'

const agentsAtom = atom({ plugin: 'subagents', key: 'agents' } as const, [])
const nowAtom = atom({ plugin: 'subagents', key: 'now' } as const, 0)
const paneAtom = atom({ plugin: 'subagents', key: 'pane' } as const, { isCompact: false, isDoneCollapsed: false, open: [] })
const offAtom = atom({ plugin: 'subagents', key: 'off' } as const, false)
const hiddenAtom = atom({ plugin: 'subagents', key: 'hidden' } as const, false)

const TICK_MS = 1000
const POLL_MS = 2000
const SWITCH_MS = 3000
const MAX_RUNS = 200
// Module state starts over on each (re)load; `session.start` sets the rest.

let claudeDir = ''
let off = false
let hidden = false
let ticker: { cancel: () => void } | null = null
let poller: { cancel: () => void } | null = null
let switcher: { cancel: () => void } | null = null
// Loops no list names (the engine's own forks): left out.
const strangers = new Set<string>()

async function log($: EngineInterface, line: string) {
  try {
    const dir = `${claudeDirOf($)}/mods-logs`
    const path = `${dir}/${NAME}.log`
    let old = ''
    if (await $.fs.exists(path).catch(() => false)) old = String(await $.fs.read(path))
    else await mkdirs($, dir)
    await $.fs.write(path, `${old}${new Date().toISOString()} ${line}\n`)
  } catch {
    // Logging must never break the session.
  }
}

function say($: EngineInterface, text: string) {
  try {
    $.ui.toast(cut(text, 140))
  } catch {
    // A toast is only a hint.
  }
}

// ---------- Subagent runs ----------

async function tick($: EngineInterface) {
  const at = await $.clock.now()
  await update($, nowAtom, () => at)
}

async function isAnyRunning($: EngineInterface) {
  return (await read($, agentsAtom)).some(a => a.status === 'running')
}

async function syncTimers($: EngineInterface) {
  if (!off && (await isAnyRunning($))) {
    ticker ??= $.clock.every(TICK_MS, () => {
      void tick($).catch(() => undefined)
    })
    poller ??= $.clock.every(POLL_MS, () => {
      void poll($).catch(err => log($, `poll: ${String(err)}`))
    })
  } else {
    ticker?.cancel()
    poller?.cancel()
    ticker = null
    poller = null
  }
}

/** The list may lag a turn's end; it only ever moves a run out of running. */
async function poll($: EngineInterface) {
  if (!(await isAnyRunning($))) return void (await syncTimers($))
  const list = await $.agent.list()
  const at = await $.clock.now()
  await update($, agentsAtom, runs =>
    runs.map(a => {
      const seen = list.find(x => x.id === a.id)
      if (!seen || a.status !== 'running') return a
      const status = seen.status === 'completed' || seen.status === 'idle' ? 'done' : seen.status === 'failed' || seen.status === 'killed' ? 'failed' : null
      const description = a.description || seen.description || ''
      return status ? { ...a, status, endedAt: at, description } : { ...a, description }
    }),
  )
  await tick($)
  await syncTimers($)
}

async function openPane($: EngineInterface) {
  await $.ui.open({ id: PANE, title: TITLE })
}

async function addRun($: EngineInterface, id: string, description: string, type: string, model: string) {
  const wasIdle = !(await isAnyRunning($))
  const at = await $.clock.now()
  await update($, agentsAtom, list => {
    const known = list.find(a => a.id === id)
    // Found first through its own tool calls: fill in what the spawn knows.
    if (known) return list.map(a => (a.id === id ? { ...a, description: description || a.description, type: type || a.type, model: a.model || model } : a))
    const round = description ? 1 + list.filter(a => norm(a.description) === norm(description)).length : 1
    const run: AgentRun = {
      id,
      type: type || 'subagent',
      description: description || 'Subagent',
      model,
      effort: '',
      status: 'running',
      startedAt: at,
      endedAt: 0,
      contextTokens: 0,
      contextMax: windowOf(model),
      tokens: 0,
      costUsd: 0,
      requests: 0,
      count: 0,
      note: '',
      steps: [],
      round,
    }
    return [...list, run].slice(-MAX_RUNS)
  })
  await tick($)
  await syncTimers($)
  // The pane opens by itself when a new round of subagents starts.
  if (wasIdle && !hidden) void openPane($).catch(err => log($, `open: ${String(err)}`))
}

/** A loop whose spawn this mod missed (a reload, a race): take it from $.agent.list(). */
async function adopt($: EngineInterface, id: string) {
  if ((await read($, agentsAtom)).some(a => a.id === id) || strangers.has(id)) return
  const a = (await $.agent.list()).find(x => x.id === id)
  if (!a) {
    strangers.add(id)
    return
  }
  await addRun($, id, a.description, a.type, '')
}

async function noteTool($: EngineInterface, id: string, words: string) {
  await adopt($, id)
  await update($, agentsAtom, list =>
    list.map(a =>
      a.id !== id
        ? a
        : // A teammate that finished a turn and picks up work again is running again.
          { ...a, count: a.count + 1, note: words, steps: [...(a.steps ?? []), words].slice(-STEP_KEEP), ...(a.status !== 'running' ? { status: 'running' as const, endedAt: 0 } : {}) },
    ),
  )
  await syncTimers($)
}

async function noteRequest($: EngineInterface, id: string, model: string, effort: string, usage: Usage | null) {
  await adopt($, id)
  await update($, agentsAtom, list =>
    list.map((a): AgentRun => {
      if (a.id !== id) return a
      const m = (usage as { model?: string } | null)?.model || model || a.model
      if (!usage) return { ...a, model: m, effort: effort || a.effort }
      const sum = (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.output_tokens || 0)
      return {
        ...a,
        model: m,
        effort: effort || a.effort,
        contextTokens: sum,
        contextMax: windowOf(m),
        tokens: a.tokens + sum,
        costUsd: a.costUsd + costOf(m, usage, true),
        requests: a.requests + 1,
      }
    }),
  )
}

async function finishRun($: EngineInterface, id: string, failed: boolean, usage: Usage | null) {
  const at = await $.clock.now()
  await update($, agentsAtom, list =>
    list.map((a): AgentRun => {
      if (a.id !== id) return a
      // A run whose requests went unseen still gets the turn's own sum.
      const fallback = a.requests === 0 && usage
      const m = (usage as { model?: string } | null)?.model || a.model
      return {
        ...a,
        status: failed ? 'failed' : 'done',
        endedAt: at,
        ...(fallback && usage
          ? {
              model: m,
              tokens: usage.input_tokens + usage.output_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens,
              costUsd: costOf(m, usage, false),
            }
          : {}),
      }
    }),
  )
  await tick($)
  await syncTimers($)
}

/** Opens the pane, or closes it when it is up. */
async function togglePane($: EngineInterface) {
  try {
    if ((await $.ui.panes()).some(p => p.id === PANE)) return void (await $.ui.close({ id: PANE }))
  } catch {
    // No list of panes here: open it.
  }
  await openPane($)
}

// ---------- Switches: off and hidden, shared with /mods through switches.json ----------

const HIDE_KEY = `${NAME}:hidden`
const switchesPath = () => `${claudeDir}/mods/switches.json`

async function setOff($: EngineInterface, value: boolean) {
  if (value === off) return
  off = value
  await update($, offAtom, () => off)
  if (off) await $.ui.close({ id: PANE }).catch(() => undefined)
  await syncTimers($)
}

// Choices saved under an old name (helper-desk, then task-progress) move to the new keys. A value
// already saved under a new key wins. If the file cannot be written, the moved copy still counts.
async function carryOver($: EngineInterface, json: Record<string, unknown>) {
  let moved = false
  const OLD_KEYS = [['helper-desk', NAME], ['helper-desk:hidden', HIDE_KEY], ['task-progress', NAME], ['task-progress:hidden', HIDE_KEY]] as const
  for (const [was, now] of OLD_KEYS) {
    if (!(was in json)) continue
    if (!(now in json)) json[now] = json[was]
    delete json[was]
    moved = true
  }
  if (moved) await $.fs.write(switchesPath(), `${JSON.stringify(json, null, 2)}\n`).catch(() => undefined)
  return json
}

async function readSwitches($: EngineInterface): Promise<Record<string, unknown>> {
  if (!(await $.fs.exists(switchesPath()))) return {}
  const json = JSON.parse(String(await $.fs.read(switchesPath()))) as unknown
  return json && typeof json === 'object' && !Array.isArray(json) ? carryOver($, json as Record<string, unknown>) : {}
}

async function readSwitch($: EngineInterface) {
  try {
    const json = await readSwitches($)
    const nowHidden = json[HIDE_KEY] === true
    if (nowHidden && !hidden) await $.ui.close({ id: PANE }).catch(() => undefined)
    if (nowHidden !== hidden) {
      hidden = nowHidden
      // The band reads this key, so a change redraws it.
      await update($, hiddenAtom, () => hidden)
    }
    await setOff($, json[NAME] === false)
  } catch {
    // A broken file never turns the mod off.
  }
}

// Read, change, write the whole file, so every chat sees the choice within 3 s.
async function setHidden($: EngineInterface, value: boolean) {
  try {
    const json = await readSwitches($)
    if (value) json[HIDE_KEY] = true
    else delete json[HIDE_KEY]
    await mkdirs($, `${claudeDirOf($)}/mods`)
    await $.fs.write(switchesPath(), `${JSON.stringify(json, null, 2)}\n`)
  } catch (err) {
    await log($, `save hidden: ${String(err)}`)
  }
  hidden = value
  await update($, hiddenAtom, () => hidden)
  if (value) await $.ui.close({ id: PANE }).catch(() => undefined)
}

async function checkOpen($: EngineInterface) {
  // A /clear or a resume goes on under another session id: ask each time.
  const sessionId = await $.session.id().catch(() => '')
  if (!sessionId) return
  const path = `${claudeDirOf($)}/mods/.open-${NAME}-${sessionId}`
  if (!(await $.fs.exists(path).catch(() => false))) return
  await removeFile($, path)
  if (!off) await openPane($)
}

async function switchPoll($: EngineInterface) {
  await readSwitch($)
  await checkOpen($).catch(err => log($, `open request: ${String(err)}`))
}

// ---------- Hooks ----------

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await findPaths($)
    claudeDir = claudeDirOf($)
    await $.command.register({ name: 'subagents', description: 'Open the Subagents pane', immediate: true })
    await readSwitch($)
    switcher ??= $.clock.every(SWITCH_MS, () => {
      void switchPoll($).catch(err => log($, `switch: ${String(err)}`))
    })
    // A reload keeps the runs in $.state: carry on timing the running ones.
    await syncTimers($)
    return next(e)
  })

  on('command.run', { command: 'subagents' }, async $ => {
    if (off) return { text: `${TITLE} is off. Turn it on with /mods.` }
    if (hidden) await setHidden($, false)
    await openPane($)
    const any = (await read($, agentsAtom)).length > 0
    return { text: any ? `${TITLE} opened.` : `${TITLE} opened. Agents show up when Claude starts a subagent.` }
  })

  on('ui.press', { plugin: NAME, element: 'hide' }, async ($, e) => {
    await setHidden($, true)
    say($, `${TITLE} hidden. Type /subagents or open /mods to show it.`)
    return { element: e.element }
  })

  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    if (off) return r
    const id = (r as { agentId?: string }).agentId
    if (id) {
      const model = (r as { model?: string }).model || e.model || ''
      await addRun($, id, e.description || 'Subagent', e.subagentType || 'subagent', model).catch(err => log($, `spawn: ${String(err)}`))
    }
    return r
  })

  // A subagent's tool calls: the step in plain words. One unfiltered hook: a typed tool matcher makes tsc recurse through the connector types.
  on('tool.call', async ($, e, next) => {
    const id = e.agentId
    if (off || !id) return next(e)
    await noteTool($, id, liveWords(e.tool as string, e as unknown as Record<string, unknown>)).catch(err => log($, `tool: ${String(err)}`))
    return next(e)
  })

  // Each model request of a subagent: its model, effort, context and cost.
  on('turn.step', async function* ($, e, next) {
    const r = yield* next(e)
    const id = e.agentId
    if (id && !off) {
      const effort = e.effort === undefined ? '' : String(e.effort)
      await noteRequest($, id, e.model, effort, (r.usage as Usage | undefined) ?? null).catch(err => log($, `step: ${String(err)}`))
    }
    return r
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    const id = e.agentId
    if (id && !off && (await read($, agentsAtom)).some(a => a.id === id)) {
      const failed = e.reason === 'error' || e.reason === 'refusal' || e.isAborted
      await finishRun($, id, failed, (e.usage as Usage | undefined) ?? null).catch(err => log($, `turn: ${String(err)}`))
    }
    return r
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (off || (await read($, offAtom))) return next(e)
    const els = $.ui.resolve(e)
    const { Button, Text } = els
    const list = await read($, agentsAtom)
    const view: PaneView = await read($, paneAtom)
    const at = Math.max(await read($, nowAtom), ...list.map(a => a.startedAt), 0)
    const finished = list.filter(a => a.status === 'done').length
    const input = {
      agents: list,
      at,
      view,
      cols: e.props.bodyColumns,
      buttons: {
        compact: (
          <Button key="compact" label={view.isCompact ? 'Expand' : 'Collapse'} plain onPress={() => update($, paneAtom, p => ({ ...p, isCompact: !p.isCompact }))} />
        ),
        done: (
          <Button key="done" plain onPress={() => update($, paneAtom, p => ({ ...p, isDoneCollapsed: !p.isDoneCollapsed }))}>
            <Text bold color={GOOD}>
              {doneLabel(view.isDoneCollapsed, finished)}
            </Text>
          </Button>
        ),
        hide: <Button key="hide" label="Hide" plain dimColor onPress={() => undefined} />,
        steps: (a: AgentRun) => (
          <Button
            key={`steps-${a.id}`}
            label={stepsLabel(a, (view.open ?? []).includes(a.id))}
            plain
            dimColor
            onPress={() => update($, paneAtom, p => ({ ...p, open: (p.open ?? []).includes(a.id) ? (p.open ?? []).filter(x => x !== a.id) : [...(p.open ?? []), a.id] }))}
          />
        ),
      },
    }
    // The terminal's element table may carry an Svg that draws nothing: test the surface too.
    if (e.surface !== 'terminal' && 'Svg' in els) return drawPaneDesktop(els as Elements['desktop'], input)
    return drawPaneTerminal(els as Elements['terminal'], input)
  })
}
