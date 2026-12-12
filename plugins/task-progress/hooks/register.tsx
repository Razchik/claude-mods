import { atom, read, update } from 'claude-code'
import type { Elements, EngineInterface, Register } from 'claude-code'

import type { AgentRun, BandPlan, PaneView, PlanState, StepStatus } from '../types'
import { bandLine, drawBandDesktop, drawBandTerminal, STATE_COLOR, TERM_COLOR } from './band'
import { doneLabel, drawPaneDesktop, drawPaneTerminal, GOOD, stepsLabel } from './pane'
import { cut, doneCount, fromTodoWrite, fromUpdatePlan, isAllDone, isOpen, isStatus, oneLine, sectionText, signatureOf, stateOf, wrappedUp } from './plan'
import type { CarryCause, StepIn } from './plan'
import { claudeDirOf, findPaths, mkdirs, removeFile } from './platform'
import { liveWords, STEP_KEEP } from './steps'
import { publishStatus } from './status'
import { costOf, norm, windowOf } from './usage'
import type { Usage } from './usage'

// Task Progress: the plan as savvy-progress's bar above the prompt, and every subagent of the chat in savvy's agents pane.
// The drawing is in band.tsx and pane.tsx; this file keeps the plan and the runs, and hooks the engine.

const NAME = 'task-progress'
const PANE = 'helpers'
// The name a person reads.
const TITLE = 'Task Progress'

const agentsAtom = atom({ plugin: 'task-progress', key: 'agents' } as const, [])
const nowAtom = atom({ plugin: 'task-progress', key: 'now' } as const, 0)
const paneAtom = atom({ plugin: 'task-progress', key: 'pane' } as const, { isCompact: false, isDoneCollapsed: false, open: [] })
const offAtom = atom({ plugin: 'task-progress', key: 'off' } as const, false)
const hiddenAtom = atom({ plugin: 'task-progress', key: 'hidden' } as const, false)
const planAtom = atom({ plugin: 'task-progress', key: 'plan' } as const, null)

const TICK_MS = 1000
const POLL_MS = 2000
const SWITCH_MS = 3000
const MAX_RUNS = 200
// How long a finished plan stays at 100% before the band goes away.
const DONE_HOLD_MS = 20_000
const BAR_FALLBACK = 30

// The desktop app's own list and its closing call. Where the app has its own list, task-progress draws it and does not ask
// Claude to keep a second one.
const APP_PLAN = 'mcp__ccd_turn__update_plan'
const APP_WRAP = 'mcp__ccd_turn__wrap_up'
const PLAN_TOOL = 'mcp__task-progress__plan'
const MIRRORED = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', APP_PLAN, APP_WRAP])
// Calls that wait on the person: the band shows "needs input" until they answer.
const ASKING = new Set(['AskUserQuestion', 'ExitPlanMode'])

const PLAN_PROMPT =
  'Your to-do list is the mcp__task-progress__plan tool (this app has no TodoWrite). The user watches it as a progress bar. ' +
  'For any task that needs 2 or more steps or tool calls, call it first, before other tools, with every step in order and the first one in_progress. ' +
  'Call it again with the full list each time a step finishes or a new one starts. Mark the last step completed before your final answer. ' +
  'If a step fails and you cannot go on, mark it failed with a one-line note. If you need the user to decide something, send state needs_input with the question as the note. ' +
  'When you write a plan for the user to approve, save its steps with the tool too, all pending, so the plan shows in the bar and the Chat Inventory to-do list. ' +
  'A step that launches subagents is one step. Skip it only for a one-line answer with no tool calls.'
// Main-chat tool calls in a turn before the nudge to make a plan.
const NUDGE_AFTER = 1
// Tool calls since the last plan update before the nudge to tick it.
const STALE_AFTER = 8
const NUDGE_NEW =
  'Task Progress: you have no plan for this task yet. Call mcp__task-progress__plan now with every step in order, so the user sees your progress.'
const NUDGE_CONT =
  'Task Progress: the plan has not changed this turn. If this is a new task, call mcp__task-progress__plan with its steps. If it carries on the last one, send the updated list.'
const NUDGE_STALE = 'Task Progress: the plan has not changed in a while. If a step finished, call mcp__task-progress__plan with the full list now.'
const CARRY_ID = 'task-progress:open-plan'

const SOUND: Partial<Record<PlanState, string>> = { needs_input: 'sounds/decision.wav', error: 'sounds/error.wav', done: 'sounds/done.wav' }

type PlanStep = { text: string; status: StepStatus; doneAt?: string; id?: string }
type Plan = { title: string; steps: PlanStep[]; updatedAt: string }

// Module state starts over on each (re)load; `register` sets the options, `session.start` the rest.
// Sounds are on unless the `sounds` option turns them off.
let isSoundOn = true

let home = ''
let claudeDir = ''
let sessionId = ''
let off = false
let hidden = false
let ticker: { cancel: () => void } | null = null
let poller: { cancel: () => void } | null = null
let switcher: { cancel: () => void } | null = null
// Loops no list names (the engine's own forks): left out.
const strangers = new Set<string>()

let plan: Plan | null = null
// True once every step is done; a list with work left in it starts the next plan.
let planDone = false
let planShown = false
let holdTimer: { cancel: () => void } | null = null
// The question a pending AskUserQuestion or ExitPlanMode is waiting on, or null.
let asking: string | null = null
// The plan tool's own `state: needs_input`, until the person answers or the plan changes.
let toolAsks = false
// The plan tool's note: the question, or what went wrong.
let planNote = ''
// The state last drawn, so each change chimes once.
let lastState: PlanState | null = null
// The section that carries an open plan over a compaction or a /clear.
let carried: { text: string; signature: string } | null = null
// True while the request offers the app's own list: no task-progress prompt and no nudges.
let appList = false
// The plan nudge: main-chat tool calls this turn, and whether a plan came in.
let turnCalls = 0
let turnPlanned = false
let nudged = false
let sincePlan = 0
let staleNudged = false
let stateDirMade = false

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

// Choices saved under the old name, helper-desk, move to the new keys. A value already
// saved under a new key wins. If the file cannot be written, the moved copy still counts.
async function carryOver($: EngineInterface, json: Record<string, unknown>) {
  let moved = false
  for (const [was, now] of [['helper-desk', NAME], ['helper-desk:hidden', HIDE_KEY]] as const) {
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

// ---------- The plan: one list per chat, shared with chat-inventory through a file ----------

/** A short reminder after a tool's result, read by the model only. Quiet beside the app's own list. */
function withNudge<R>(r: R): R {
  turnCalls++
  sincePlan++
  if (appList) return r
  const live = !!plan && !planDone && plan.steps.length > 0
  let note: string | null = null
  if (!turnPlanned && !nudged && turnCalls >= NUDGE_AFTER) {
    nudged = true
    note = live ? NUDGE_CONT : NUDGE_NEW
  } else if (live && !staleNudged && sincePlan >= STALE_AFTER) {
    staleNudged = true
    note = NUDGE_STALE
  }
  if (!note || !r || typeof r !== 'object' || 'deny' in (r as object)) return r
  const had = (r as { context?: readonly string[] }).context ?? []
  return { ...r, context: [...had, note] }
}

const planPath = () => `${claudeDir}/mods-state/plan-${sessionId}.json`

const stateNow = (): PlanState => (plan ? stateOf(plan.steps, asking !== null || toolAsks) : 'running')

async function writePlan($: EngineInterface) {
  if (!plan || !sessionId || !home) return
  try {
    if (!stateDirMade) {
      await mkdirs($, `${claudeDirOf($)}/mods-state`)
      stateDirMade = true
    }
    const body = {
      title: plan.title,
      steps: plan.steps.map(st => ({ text: st.text, status: st.status, ...(st.doneAt ? { doneAt: st.doneAt } : {}) })),
      state: stateNow(),
      updatedAt: plan.updatedAt,
    }
    await $.fs.write(planPath(), `${JSON.stringify(body, null, 2)}\n`)
  } catch (err) {
    await log($, `write plan: ${String(err)}`)
  }
}

function play($: EngineInterface, state: PlanState) {
  const asset = SOUND[state]
  if (!isSoundOn || off || hidden || !asset) return
  // A Windows or Linux terminal has no player: it plays nothing there.
  void $.audio.play({ asset }).catch(() => undefined)
}

/** Draws the plan; a new state chimes once, unless `quiet` (a reload or a resume). */
async function drawPlan($: EngineInterface, quiet = false) {
  const state = stateNow()
  const note = state === 'needs_input' ? (asking ?? planNote) : state === 'error' ? planNote : ''
  const value: BandPlan | null = plan
    ? { title: plan.title, steps: plan.steps.map(st => ({ text: st.text, status: st.status })), state, note, shown: planShown }
    : null
  await update($, planAtom, () => value)
  if (plan && plan.steps.length) {
    const detail = `${doneCount(plan.steps)} of ${plan.steps.length} steps done${state === 'needs_input' ? ', waiting for you' : state === 'error' ? ', a step failed' : ''}`
    await publishStatus($, detail, state === 'error' ? 'bad' : state === 'needs_input' ? 'warn' : state === 'done' ? 'ok' : 'live')
  }
  if (plan && plan.steps.length && state !== lastState && !quiet) play($, state)
  lastState = plan ? state : null
}

/** Takes a whole new list, keeps done times, toasts what just finished, and saves. */
async function applyPlan($: EngineInterface, title: string | undefined, incoming: StepIn[]) {
  const now = new Date(await $.clock.now()).toISOString()
  const allDone = isAllDone(incoming)
  // A list with work left in it after a finished plan is a new plan.
  const fresh = !plan || (planDone && !allDone)
  const old = fresh ? [] : plan!.steps
  const used = new Set<number>()
  const match = (st: StepIn) => {
    const i = old.findIndex((o, k) => !used.has(k) && (st.id ? o.id === st.id : o.text === st.text))
    if (i >= 0) used.add(i)
    return i >= 0 ? old[i] : undefined
  }
  const justDone: string[] = []
  const steps: PlanStep[] = incoming.map(st => {
    const was = match(st)
    const step: PlanStep = { text: st.text, status: st.status, ...(st.id ? { id: st.id } : {}) }
    if (st.status === 'completed') {
      step.doneAt = was?.status === 'completed' && was.doneAt ? was.doneAt : now
      if (was?.status !== 'completed' && !fresh) justDone.push(st.text)
    }
    return step
  })
  const wasDone = planDone && !fresh
  plan = { title: title?.trim() || (fresh ? 'Plan' : plan!.title), steps, updatedAt: now }
  planDone = allDone
  if (!steps.length) planShown = false
  else if (allDone && !wasDone) {
    planShown = true
    say($, steps.length === 1 ? 'All steps done.' : `All ${steps.length} steps done.`)
    holdTimer?.cancel()
    holdTimer = $.clock.after(DONE_HOLD_MS, () => {
      holdTimer = null
      planShown = false
      void drawPlan($).catch(err => log($, `hide plan: ${String(err)}`))
    })
  } else if (!allDone) {
    planShown = true
    holdTimer?.cancel()
    holdTimer = null
    if (justDone.length) say($, `Done: ${justDone.join(', ')}`)
  }
  await writePlan($)
  await drawPlan($)
}

/** The plan tool's own call: check the input, save it, answer in one line. */
async function planFromTool($: EngineInterface, args: Record<string, unknown>) {
  const raw = args.steps
  if (!Array.isArray(raw)) return 'Plan not saved: send steps as a list of { text, status }.'
  const steps: StepIn[] = []
  for (const st of raw as unknown[]) {
    const o = (st && typeof st === 'object' ? st : {}) as Record<string, unknown>
    const text = typeof o.text === 'string' ? oneLine(o.text) : ''
    if (!text) return 'Plan not saved: every step needs its text.'
    if (!isStatus(o.status)) return `Plan not saved: "${cut(text, 40)}" needs a status of pending, in_progress, completed or failed.`
    steps.push({ text, status: o.status })
  }
  toolAsks = args.state === 'needs_input'
  planNote = typeof args.note === 'string' ? cut(oneLine(args.note), 140) : ''
  await applyPlan($, typeof args.title === 'string' ? oneLine(args.title) : undefined, steps)
  return `Plan saved: ${doneCount(steps)} of ${steps.length} steps done.`
}

const currentSteps = (): StepIn[] =>
  plan && !planDone ? plan.steps.map(st => ({ text: st.text, status: st.status, ...(st.id ? { id: st.id } : {}) })) : []

/** TodoWrite, TaskCreate, TaskUpdate and the app's update_plan and wrap_up on the main chat feed the same plan. */
async function mirror($: EngineInterface, tool: string, args: Record<string, unknown>, r: unknown) {
  const res = (r as { result?: unknown; isError?: boolean; deny?: string } | undefined) ?? {}
  if (res.deny || res.isError) return
  toolAsks = false
  planNote = ''
  if (tool === 'TodoWrite') return applyPlan($, undefined, fromTodoWrite(args))
  if (tool === APP_PLAN) {
    const steps = fromUpdatePlan(currentSteps(), args)
    if (steps) await applyPlan($, undefined, steps)
    return
  }
  if (tool === APP_WRAP) {
    // A turn that ends blocked on the person leaves its steps open and waits: needs input, with the app's question.
    if (args.blocked === true) {
      if (!plan || planDone) return
      toolAsks = true
      planNote = typeof args.ask === 'string' ? cut(oneLine(args.ask), 140) : ''
      await writePlan($)
      await drawPlan($)
      return
    }
    const steps = wrappedUp(currentSteps())
    if (steps) await applyPlan($, undefined, steps)
    return
  }
  const current = currentSteps()
  if (tool === 'TaskCreate') {
    const text = typeof args.subject === 'string' ? oneLine(args.subject) : ''
    if (!text) return
    const out = (res.result ?? {}) as { task?: { id?: unknown } }
    const id = typeof out.task?.id === 'string' ? out.task.id : undefined
    return applyPlan($, undefined, [...current, { text, status: 'pending', ...(id ? { id } : {}) }])
  }
  // TaskUpdate: find the task by its id; an unknown one with a subject joins the list.
  const id = typeof args.taskId === 'string' ? args.taskId : ''
  const all: StepIn[] = plan ? plan.steps.map(st => ({ text: st.text, status: st.status, ...(st.id ? { id: st.id } : {}) })) : []
  const i = all.findIndex(st => st.id === id)
  const subject = typeof args.subject === 'string' ? oneLine(args.subject) : ''
  if (args.status === 'deleted') {
    if (i >= 0) await applyPlan($, undefined, all.filter((_, k) => k !== i))
    return
  }
  const status = isStatus(args.status) ? args.status : undefined
  if (i < 0) {
    if (subject) await applyPlan($, undefined, [...current, { text: subject, status: status ?? 'pending', id }])
    return
  }
  all[i] = { ...all[i]!, ...(subject ? { text: subject } : {}), ...(status ? { status } : {}) }
  await applyPlan($, undefined, all)
}

/** A reload or resume carries on with the plan this chat already saved. */
async function loadPlan($: EngineInterface) {
  if (plan || !sessionId || !home) return
  try {
    if (!(await $.fs.exists(planPath()))) return
    const json = JSON.parse(String(await $.fs.read(planPath()))) as { title?: unknown; steps?: unknown; updatedAt?: unknown }
    const steps: PlanStep[] = (Array.isArray(json.steps) ? (json.steps as Record<string, unknown>[]) : [])
      .filter(st => st && typeof st.text === 'string' && isStatus(st.status))
      .map(st => ({ text: String(st.text), status: st.status as StepStatus, ...(typeof st.doneAt === 'string' ? { doneAt: st.doneAt } : {}) }))
    plan = {
      title: typeof json.title === 'string' && json.title ? json.title : 'Plan',
      steps,
      updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : '',
    }
    planDone = isAllDone(steps)
    planShown = steps.length > 0 && !planDone
    await drawPlan($, true)
  } catch (err) {
    await log($, `load plan: ${String(err)}`)
  }
}

/** An open plan rides the system prompt once the conversation no longer holds it (after plan-steps). */
function carry(cause: CarryCause) {
  carried = plan && isOpen(plan.steps) ? { text: sectionText(plan, cause), signature: signatureOf(plan.steps) } : null
}

function resetNudges() {
  turnCalls = 0
  turnPlanned = false
  nudged = false
  sincePlan = 0
  staleNudged = false
}

// ---------- Hooks ----------

export const register: Register = (on, options) => {
  isSoundOn = (options as { sounds?: unknown }).sounds !== false

  on('session.start', async ($, e, next) => {
    home = (await findPaths($)).home
    claudeDir = claudeDirOf($)
    sessionId = await $.session.id().catch(() => '')
    await $.command.register({ name: 'task-progress', description: 'Open Task Progress: the task progress bar and the agents pane', immediate: true })
    await $.tool.register({
        name: 'plan',
        description:
          'Save the plan for the job in front of you: the steps in order, each pending, in_progress, completed or failed. ' +
          'It draws a progress bar above the prompt for the user. Send the whole list every time, like TodoWrite.',
        inputSchema: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'A short name for the job, a few words.' },
            steps: {
              type: 'array',
              description: 'Every step, in order.',
              items: {
                type: 'object',
                properties: {
                  text: { type: 'string', description: 'The step in a few plain words.' },
                  status: { type: 'string', enum: ['pending', 'in_progress', 'completed', 'failed'] },
                },
                required: ['text', 'status'],
              },
            },
            state: { type: 'string', enum: ['running', 'needs_input'], description: 'needs_input while you wait on the user to decide something.' },
            note: { type: 'string', description: 'One line: the question for needs_input, or what went wrong for a failed step.' },
          },
          required: ['steps'],
        },
        // In front, not behind ToolSearch: a hidden tool never gets called.
        isDeferred: false,
      })
      .catch(err => log($, `register plan tool: ${String(err)}`))
    await readSwitch($)
    await loadPlan($)
    switcher ??= $.clock.every(SWITCH_MS, () => {
      void switchPoll($).catch(err => log($, `switch: ${String(err)}`))
    })
    // A reload keeps the runs in $.state: carry on timing the running ones.
    await syncTimers($)
    return next(e)
  })

  on('command.run', { command: 'task-progress' }, async $ => {
    if (off) return { text: `${TITLE} is off. Turn it on with /mods.` }
    if (hidden) await setHidden($, false)
    await openPane($)
    const any = (await read($, agentsAtom)).length > 0
    return { text: any ? `${TITLE} opened.` : `${TITLE} opened. Agents show up when Claude starts a subagent.` }
  })

  on('ui.press', { plugin: NAME, element: 'hide' }, async ($, e) => {
    await setHidden($, true)
    say($, `${TITLE} hidden. Type /task-progress or open /mods to show it.`)
    return { element: e.element }
  })

  // ✕ on the bar hides it until the plan changes again.
  on('ui.press', { plugin: NAME, element: 'plan-dismiss' }, async ($, e) => {
    planShown = false
    holdTimer?.cancel()
    holdTimer = null
    await drawPlan($).catch(err => log($, `dismiss plan: ${String(err)}`))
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

  // One unfiltered hook: a typed tool matcher makes tsc recurse through the connector types.
  on('tool.call', async ($, e, next) => {
    const tool = e.tool as string
    const args = e as unknown as Record<string, unknown>
    const id = e.agentId
    if (tool === PLAN_TOOL) {
      if (off) return { result: `${TITLE} is off, so no plan was saved. Carry on without it.` } as never
      if (id) return { result: 'Only the main chat keeps a plan. Carry on with your task.' } as never
      let said = 'Plan not saved: something went wrong. Carry on.'
      try {
        said = await planFromTool($, args)
      } catch (err) {
        await log($, `plan: ${String(err)}`)
      }
      turnPlanned = true
      sincePlan = 0
      staleNudged = false
      return { result: said } as never
    }
    if (off) return next(e)
    if (id) {
      await noteTool($, id, liveWords(tool, args)).catch(err => log($, `tool: ${String(err)}`))
      return next(e)
    }
    if (MIRRORED.has(tool)) {
      const r = await next(e)
      turnPlanned = true
      sincePlan = 0
      await mirror($, tool, args, r).catch(err => log($, `mirror ${tool}: ${String(err)}`))
      return r
    }
    if (ASKING.has(tool)) {
      // Waiting on the person: the band turns amber with the question until the call returns.
      const questions = Array.isArray(args.questions) ? (args.questions as { question?: unknown }[]) : []
      const q = typeof questions[0]?.question === 'string' ? oneLine(questions[0].question) : ''
      asking = cut(q || (tool === 'ExitPlanMode' ? 'approve the plan' : 'a decision'), 140)
      await drawPlan($).catch(err => log($, `ask: ${String(err)}`))
      try {
        return withNudge(await next(e))
      } finally {
        asking = null
        toolAsks = false
        await drawPlan($).catch(err => log($, `answered: ${String(err)}`))
      }
    }
    return withNudge(await next(e))
  })

  // A new prompt is a new task: the plan nudge counts from zero, and the person has answered.
  on('prompt.submit', async ($, e, next) => {
    resetNudges()
    if (toolAsks) {
      toolAsks = false
      await drawPlan($).catch(err => log($, `answered: ${String(err)}`))
    }
    return next(e)
  })

  // The task-progress plan prompt where the app has no list of its own; an open plan after a compaction or a /clear.
  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    appList = e.tools.includes(APP_PLAN)
    if (off || e.traits.includes('teammate') || e.traits.includes('bare')) return r
    const sections = [...r.sections]
    if (!appList) sections.push({ id: 'task-progress:plan', text: PLAN_PROMPT, scope: 'session' as const })
    if (carried && plan && isOpen(plan.steps) && signatureOf(plan.steps) === carried.signature) {
      sections.push({ id: CARRY_ID, text: carried.text, scope: 'session' as const })
    }
    return { sections }
  })

  // The band keeps the plan through a compaction; the model is told it is still open.
  on('session.compact', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && r && typeof r === 'object' && 'messages' in r) carry('compact')
    return r
  })

  on('session.end', async ($, e, next) => {
    const r = await next(e)
    if (e.reason !== 'clear' && e.reason !== 'resume') return r
    try {
      // The process goes on under another session id.
      sessionId = await $.session.id().catch(() => sessionId)
      resetNudges()
      if (e.reason === 'clear' && plan && isOpen(plan.steps)) {
        // A /clear keeps an open plan: saved under the new id and carried in the prompt.
        await writePlan($)
        await drawPlan($, true)
        carry('clear')
      } else {
        // A finished plan ends with its chat; a resumed chat brings its own.
        plan = null
        planDone = false
        planShown = false
        carried = null
        holdTimer?.cancel()
        holdTimer = null
        await drawPlan($, true)
        await loadPlan($)
      }
    } catch (err) {
      await log($, `session end: ${String(err)}`)
    }
    return r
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

  // The bar above the prompt: savvy's row fed by the plan, with the step at work under it.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (off || e.props.hasSurvey) return next(e)
    const isOff = await read($, offAtom)
    const isHidden = await read($, hiddenAtom)
    const saved = await read($, planAtom)
    // A value 0.6 drew has no state or note: read it as running.
    const p: BandPlan | null = saved && { ...saved, state: saved.state ?? 'running', note: saved.note ?? '' }
    if (isOff || isHidden || hidden || !p || !p.shown || !p.steps.length) return next(e)
    // The other mods' bands draw above this one. Claude Code's own placeholder is never nested.
    const drawn = await Promise.resolve(next(e)).catch(() => null)
    const rest = drawn && typeof drawn === 'object' && (drawn as { type?: string }).type !== 'engine' ? drawn : null
    const els = $.ui.resolve(e)
    const { Box, Text, Button } = els
    const cols = typeof e.props.bodyColumns === 'number' && e.props.bodyColumns > 0 ? Math.floor(e.props.bodyColumns) : 0
    const list = await read($, agentsAtom)
    const crewLabel = `×${list.length}`
    const buttons = {
      crew: list.length ? <Button key="task-progress-crew" label={crewLabel} plain onPress={() => void togglePane($)} /> : null,
      crewLabel,
      dismiss: <Button key="plan-dismiss" label="✕" plain dimColor role="dismiss" onPress={() => undefined} />,
    }
    const isWorking = p.state === 'running' && (p.steps.some(st => st.status === 'in_progress') || list.some(a => a.status === 'running'))
    const row =
      e.surface !== 'terminal' && 'Svg' in els
        ? drawBandDesktop(els as Elements['desktop'], p, cols, isWorking, buttons, await $.clock.now())
        : drawBandTerminal(els as Elements['terminal'], p, cols || BAR_FALLBACK, buttons)
    const line = bandLine(p)
    const isLoud = p.state === 'needs_input' || p.state === 'error'
    const desktop = e.surface !== 'terminal' && 'Svg' in els
    return (
      <Box flexDirection="column">
        {rest as never}
        <Box key="plan-band" flexDirection="column">
          {row as never}
          {line ? (
            <Text key="plan-now" dimColor={desktop && !isLoud} color={desktop ? (isLoud ? STATE_COLOR[p.state] : undefined) : TERM_COLOR[p.state]} wrap="truncate-end">
              {cut(line, cols || BAR_FALLBACK)}
            </Text>
          ) : null}
        </Box>
      </Box>
    )
  })
}
