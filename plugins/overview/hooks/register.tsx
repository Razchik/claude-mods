import { atom, read, update } from 'claude-code'
import { claudeDirOf, findPaths, mkdirs, removeFile } from './platform'
import type { Elements, EngineInterface, Register, SessionMessage } from 'claude-code'

import type { BandPlan, BandState, CallRow, ConnectorRow, CrewState, FileRow, Inventory, Plan, PlanState, PlanStep, SkillRow, StepStatus } from '../types'
import { bandLine, drawBandDesktop, drawBandTerminal, STATE_COLOR, TERM_COLOR } from './band'
import { CONNECTOR_NAMES, connectorName as nameOf, splitTool } from './connectors'
import { LOGOS } from './logos'
import { cut, doneCount as stepsDone, isAllDone, isOpen, isStatus, oneLine, sectionText, signatureOf, stateOf } from './plan'
import type { CarryCause } from './plan'
import { publishStatus } from './status'

const PLUGIN = 'overview'
const NAME = 'overview'
const PANE = 'overview'
const TITLE = 'In this chat'
const MAX_ROWS = 40
const MAX_CALLS = 60
// Context files show in a window this many rows tall; Up and Down move it.
const FILE_WINDOW = 10
const FILE_STEP = 5
const SECTIONS = ['todo', 'connectors', 'files', 'skills'] as const
const OFF_LINE = 'Turned off. Open /mods to turn it on.'
const NO_PLAN = 'No to-do list yet. Claude makes one for jobs with 3 or more steps.'
// The plan tool this mod registers, and Claude's built-in list tools, all feed the To-do section and the bar.
const PLAN_TOOL = 'mcp__overview__plan'
// Its names before the renames (task-progress, then briefly subagents): a chat that started earlier still has
// calls under them, and they still count.
const OLD_PLAN_TOOLS = ['mcp__subagents__plan', 'mcp__task-progress__plan']
const isPlanTool = (tool: string) => tool === PLAN_TOOL || OLD_PLAN_TOOLS.includes(tool)
// The desktop app's own list tool and its wrap-up, which checks the open steps off.
const UPDATE_PLAN = 'mcp__ccd_turn__update_plan'
const WRAP_UP = 'mcp__ccd_turn__wrap_up'
const PLAN_TOOLS = new Set([PLAN_TOOL, ...OLD_PLAN_TOOLS, UPDATE_PLAN, WRAP_UP, 'TodoWrite', 'TaskCreate', 'TaskUpdate'])

const ACCENT = '#d97757'
const INFO = '#2563eb'
const GOOD = '#16a34a'
// The same red the bar above the prompt uses for an error.
const BAD = '#C5353E'

const EMPTY: Inventory = { connectors: [], files: [], skills: [] }
const inv = atom({ plugin: 'overview', key: 'inv' } as const, EMPTY)
const NO_STEPS: Plan = { title: '', steps: [], updatedAt: 0 }
const planAtom = atom({ plugin: 'overview', key: 'plan' } as const, NO_STEPS)
const openKey = atom({ plugin: 'overview', key: 'open' } as const, '')
const offAtom = atom({ plugin: 'overview', key: 'off' } as const, false)
const hiddenAtom = atom({ plugin: 'overview', key: 'hidden' } as const, false)
// How the plan stands, for the bar above the prompt, and the subagents the bar counts.
const bandAtom = atom({ plugin: 'overview', key: 'band' } as const, { state: 'running', note: '', shown: false } as BandState)
const crewAtom = atom({ plugin: 'overview', key: 'crew' } as const, { total: 0, running: 0, canOpen: false } as CrewState)
// Sections the person closed, and the first context file row shown. Kept per chat in $.state.
const foldedAtom = atom({ plugin: 'overview', key: 'folded' } as const, [] as string[])
const fileTopAtom = atom({ plugin: 'overview', key: 'fileTop' } as const, 0)

// Logo keys whose slug differs from the name.
const ALIAS: Record<string, string> = { googleworkspace: 'google', metaads: 'meta' }

// CLI tools in Bash that count as connectors. Matched as a command word.
const CLI_RE = /(?:^|[;&|(\n`]|\bdo\b|\bthen\b|\$\()\s*(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*(gws|firecrawl|youtube-pp-cli|browser-harness|agent-browser)\b([^;&|\n`)]*)/g
const GWS: Record<string, string> = {
  gmail: 'Gmail',
  calendar: 'Google Calendar',
  drive: 'Google Drive',
  sheets: 'Google Sheets',
  docs: 'Google Docs',
}
const CLI_NAME: Record<string, string> = {
  firecrawl: 'Firecrawl',
  'youtube-pp-cli': 'YouTube',
  'browser-harness': 'Browser',
  'agent-browser': 'Browser',
}

// Input keys worth showing, best first.
const ARG_KEYS = [
  'query', 'q', 'search', 'searchQuery', 'keyword', 'keywords', 'url', 'file_path', 'path', 'filename', 'fileName',
  'name', 'title', 'subject', 'transcriptId', 'threadId', 'messageId', 'documentId', 'spreadsheetId', 'fileId',
  'pageId', 'eventId', 'calendarId', 'id', 'email', 'channel', 'prompt', 'skill', 'command',
]
const NOT_ARGS = new Set(['tool', 'tool_use_id', 'agentId', 'hook_event_name', 'session_id', 'transcript_path', 'cwd', 'permission_mode', 'surface'])

// Module variables reset on a reload; the lists live in $.state.
let home = ''
let claudeDir = ''
let seq = 0
let autoOpened = false
let off = false
// "overview:hidden": true in switches.json closes the pane and stops it opening by itself.
let hidden = false
let switchTimer: unknown
const seen = new Set<string>()
let skillNames = new Set<string>()

const slug = (name: string) => {
  const s = name.toLowerCase().replace(/[^a-z0-9]/g, '')
  return ALIAS[s] ?? s
}

const clip = (s: string, n = 60) => {
  const flat = s.replace(/\s+/g, ' ').trim()
  return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat
}

const base = (p: string) => (/^[~/.]/.test(p) && p.includes('/') ? p.slice(p.replace(/\/+$/, '').lastIndexOf('/') + 1) : p)

/** The friendly connector name for an MCP tool, or '' when the tool is not a connector's. */
function connectorName(tool: string): string {
  if (!tool.startsWith('mcp__')) return ''
  const { server, name } = splitTool(tool)
  if (!server || server.startsWith('ccd_')) return ''
  return nameOf(server, name)
}

/** "fireflies_get_transcripts" for Fireflies becomes "get transcripts". */
function humanTool(tool: string, name: string): string {
  const raw = tool.split('__').slice(2).join('__') || tool
  const words = raw.split(/[-_\s]+/).filter(Boolean).map(w => w.toLowerCase())
  const own = new Set([slug(name), ...name.toLowerCase().split(/\s+/)])
  while (words.length > 1 && (own.has(words[0]!) || /^s\d+$/.test(words[0]!))) words.shift()
  return words.join(' ')
}

/** The main argument of a call, short. */
function summaryOf(input: Record<string, unknown>): string {
  for (const k of ARG_KEYS) {
    const v = input[k]
    if (typeof v === 'string' && v.trim()) return clip(base(v))
    if (typeof v === 'number') return String(v)
  }
  for (const [k, v] of Object.entries(input)) {
    if (NOT_ARGS.has(k)) continue
    if (typeof v === 'string' && v.trim()) return clip(base(v))
  }
  for (const [k, v] of Object.entries(input)) {
    if (NOT_ARGS.has(k)) continue
    if (typeof v === 'number' || typeof v === 'boolean') return clip(`${k} ${v}`)
  }
  return ''
}

/** The main argument of a CLI line: a query or id in --params, else the rest of the line. */
function cliSummary(rest: string): string {
  const m = /\\?"(q|query|id|fileId|spreadsheetId|documentId|calendarId|url)\\?"\s*:\s*\\?"([^"\\]+)/.exec(rest)
  if (m) return clip(m[2]!)
  const url = /https?:\/\/\S+/.exec(rest)
  if (url) return clip(url[0])
  return clip(rest.replace(/<<-?\s*'?\w+'?/, '').replace(/^\s*(?:[a-z][a-zA-Z-]*\s*)+/, ''))
}

type CallHit = { kind: 'connector'; name: string; call: Omit<CallRow, 'at'> }
type Hit = CallHit | { kind: 'file' | 'skill'; name: string; always?: boolean }

/** Connector calls inside one Bash command line. */
function cliHits(command: string): CallHit[] {
  const out: CallHit[] = []
  const done = new Set<string>()
  for (const m of command.matchAll(CLI_RE)) {
    const cmd = m[1]!
    const rest = m[2] ?? ''
    let name = CLI_NAME[cmd] ?? ''
    let tool = ''
    if (cmd === 'gws') {
      const svc = /^\s*([a-z]+)/.exec(rest)?.[1] ?? ''
      name = GWS[svc] ?? 'Google Workspace'
      const words = rest
        .trim()
        .split(/\s+/)
        .filter(w => /^[a-z][a-zA-Z]*$/.test(w))
      tool = (GWS[svc] ? words.slice(1) : words).slice(0, 3).join(' ') || svc || 'run'
    } else if (cmd === 'firecrawl' || cmd === 'youtube-pp-cli') {
      tool = /^\s*([a-z][a-z-]*)/.exec(rest)?.[1]?.replace(/-/g, ' ') ?? 'run'
    } else {
      tool = 'run script'
    }
    const summary = cmd === 'browser-harness' || cmd === 'agent-browser' ? '' : cliSummary(rest)
    const id = `${name}|${tool}|${summary}`
    if (done.has(id)) continue
    done.add(id)
    out.push({ kind: 'connector', name, call: { tool, summary, cli: true } })
  }
  return out
}

/** What one tool call adds to the lists. */
function hitsOf(tool: string, input: Record<string, unknown>): Hit[] {
  // The plan tool is the To-do section, not a connector.
  if (PLAN_TOOLS.has(tool)) return []
  const connector = connectorName(tool)
  if (connector) return [{ kind: 'connector', name: connector, call: { tool: humanTool(tool, connector), summary: summaryOf(input), cli: false } }]
  if (tool === 'Bash' && typeof input.command === 'string') return cliHits(input.command)
  if (tool === 'Read' && typeof input.file_path === 'string') {
    const fp = input.file_path
    // A skill file read on purpose is a skill, named for its folder.
    const skill = /\/([^/]+)\/SKILL\.md$/.exec(fp)
    if (skill) return [{ kind: 'skill', name: skill[1]! }]
    // Claude's own spill files (big tool results, temp copies) are not context the person gave it.
    if (/\/tool-results\/|^\/private\/tmp\/|^\/tmp\/|\/\.claude\/projects\/[^/]+\/[0-9a-f-]{36}\//.test(fp)) return []
    return [{ kind: 'file', name: fp }]
  }
  if (tool === 'Skill' && typeof input.skill === 'string' && input.skill) return [{ kind: 'skill', name: input.skill.replace(/^\//, '') }]
  return []
}

const tilde = (p: string) => (home && p.startsWith(home) ? `~${p.slice(home.length)}` : p)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const pad = (n: number) => String(n).padStart(2, '0')
const clockTime = (ms: number) => {
  if (!ms) return ''
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function logError($: EngineInterface, where: string, err: unknown) {
  try {
    const path = `${claudeDirOf($)}/mods-logs/${PLUGIN}.log`
    let old = ''
    try {
      old = String(await $.fs.read(path))
    } catch {
      await mkdirs($, `${claudeDirOf($)}/mods-logs`)
    }
    const line = `${new Date(await $.clock.now()).toISOString()} ${where}: ${String(err instanceof Error ? err.message : err)}\n`
    await $.fs.write(path, old + line)
  } catch {
    // Nowhere left to report it.
  }
}

function bumpConnector(rows: ConnectorRow[], hit: CallHit, at: number, time: number): ConnectorRow[] {
  const key = slug(hit.name)
  const old = rows.find(r => r.key === key)
  const rest = rows.filter(r => r.key !== key)
  const calls = [...(old?.calls ?? []), { ...hit.call, at: time }].slice(-MAX_CALLS)
  return [
    ...rest,
    {
      key,
      name: hit.name,
      count: (old?.count ?? 0) + 1,
      seq: at,
      cli: (old?.cli ?? false) || hit.call.cli,
      mcp: (old?.mcp ?? false) || !hit.call.cli,
      calls,
    },
  ]
}

function bumpSkill(rows: SkillRow[], name: string, at: number, always: boolean): SkillRow[] {
  const old = rows.find(r => r.name === name)
  const rest = rows.filter(r => r.name !== name)
  if (always) return [...rest, { name, count: old?.count ?? 0, seq: old?.seq ?? at, always: true }]
  return [...rest, { name, count: (old?.count ?? 0) + 1, seq: at, always: old?.always ?? false }]
}

type Stamped = { hit: Hit; at: number; time: number }

function apply(list: Inventory, hits: Stamped[]): Inventory {
  let { connectors, files, skills } = list
  for (const { hit, at, time } of hits) {
    if (hit.kind === 'connector') connectors = bumpConnector(connectors, hit as CallHit, at, time)
    else if (hit.kind === 'skill') skills = bumpSkill(skills, hit.name, at, hit.always === true)
    else files = [...files.filter(f => f.path !== hit.name), { path: hit.name, auto: false, seq: at }]
  }
  return { connectors, files, skills }
}

const STATUSES = new Set(['pending', 'in_progress', 'completed', 'failed'])
const statusOf = (v: unknown): PlanStep['status'] => (typeof v === 'string' && STATUSES.has(v) ? (v as PlanStep['status']) : 'pending')
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** Steps from a list of objects, reading the text from the first key that has it. */
function stepsOf(raw: unknown, textKeys: string[]): PlanStep[] {
  if (!Array.isArray(raw)) return []
  const out: PlanStep[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const text = textKeys.map(k => str(o[k])).find(Boolean) ?? ''
    if (!text) continue
    const active = str(o.activeForm)
    out.push({ text, status: statusOf(o.status), ...(active ? { active } : {}) })
  }
  return out
}

/** The plan after one main-chat call to a plan tool, or null when the call changes nothing. */
function planAfter(cur: Plan, tool: string, input: Record<string, unknown>, result: unknown, time: number): Plan | null {
  if (tool === 'TodoWrite') return { title: cur.title, steps: stepsOf(input.todos, ['content']), updatedAt: time }
  if (isPlanTool(tool)) {
    const title = typeof input.title === 'string' ? input.title.trim() : cur.title
    return { title, steps: stepsOf(input.steps, ['text']), updatedAt: time }
  }
  if (tool === UPDATE_PLAN) {
    // `items` is the whole list; `advance`, `done` (1-based) and `start` change the list already drawn.
    const at = (n: unknown) => (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= steps.length ? n - 1 : -1)
    let steps: PlanStep[] = Array.isArray(input.items) ? stepsOf(input.items, ['content']).map(st => (st.status === 'failed' ? { ...st, status: 'pending' as const } : st)) : cur.steps.map(st => ({ ...st }))
    let changed = Array.isArray(input.items)
    if (input.advance === true) {
      const live = steps.findIndex(st => st.status === 'in_progress')
      if (live >= 0) steps[live] = { ...steps[live]!, status: 'completed' }
      const after = steps.findIndex((st, i) => i > live && st.status === 'pending')
      const nextUp = after >= 0 ? after : steps.findIndex(st => st.status === 'pending')
      if (nextUp >= 0) steps[nextUp] = { ...steps[nextUp]!, status: 'in_progress' }
      changed = changed || live >= 0 || nextUp >= 0
    }
    if (Array.isArray(input.done)) {
      for (const n of input.done) {
        const i = at(n)
        if (i >= 0) {
          steps[i] = { ...steps[i]!, status: 'completed' }
          changed = true
        }
      }
    }
    const s = at(input.start)
    if (s >= 0) {
      steps[s] = { ...steps[s]!, status: 'in_progress' }
      changed = true
    }
    return changed ? { title: cur.title, steps, updatedAt: time } : null
  }
  if (tool === WRAP_UP) {
    // A turn that ends blocked on the person (`blocked: true`) has not finished its steps.
    if (input.blocked === true) return null
    if (!cur.steps.some(st => st.status === 'pending' || st.status === 'in_progress')) return null
    const steps = cur.steps.map(st => (st.status === 'pending' || st.status === 'in_progress' ? { ...st, status: 'completed' as const } : st))
    return { ...cur, steps, updatedAt: time }
  }
  if (tool === 'TaskCreate') {
    const text = str(input.subject)
    if (!text) return null
    const made = (result as { task?: { id?: unknown } } | undefined)?.task?.id
    const id = typeof made === 'string' || typeof made === 'number' ? String(made) : String(cur.steps.length + 1)
    const active = str(input.activeForm)
    return { ...cur, steps: [...cur.steps, { text, status: 'pending', id, ...(active ? { active } : {}) }], updatedAt: time }
  }
  if (tool === 'TaskUpdate') {
    const id = str(input.taskId) || (typeof input.taskId === 'number' ? String(input.taskId) : '')
    let at = cur.steps.findIndex(st => st.id === id)
    if (at < 0 && /^\d+$/.test(id) && !cur.steps.some(st => st.id)) at = Number(id) - 1
    const old = cur.steps[at]
    if (!old) return null
    if (input.status === 'deleted') return { ...cur, steps: cur.steps.filter((_, i) => i !== at), updatedAt: time }
    const text = str(input.subject) || old.text
    const active = str(input.activeForm) || old.active
    const status = input.status === undefined ? old.status : statusOf(input.status)
    const steps = cur.steps.map((st, i) => (i === at ? { ...st, text, status, ...(active ? { active } : {}) } : st))
    return { ...cur, steps, updatedAt: time }
  }
  return null
}

/** The plan with every open step marked done, for a turn that ended normally; failed steps stay failed. */
function closeOpen(cur: Plan, time: number): Plan {
  if (!cur.steps.some(st => st.status === 'pending' || st.status === 'in_progress')) return cur
  return { ...cur, steps: cur.steps.map(st => (st.status === 'pending' || st.status === 'in_progress' ? { ...st, status: 'completed' as const } : st)), updatedAt: time }
}

/** Asks the engine to draw the pane again now, so a change shows while the turn runs and never waits for it to end. */
function refresh($: EngineInterface) {
  try {
    $.ui.invalidate('ui.render')
  } catch {
    // The next draw shows it.
  }
}

/** Watches a plan tool call in the main chat, so the list works with subagents off. */
async function watchPlan($: EngineInterface, call: Record<string, unknown> & { tool: string }, result: unknown, time: number) {
  if (!PLAN_TOOLS.has(call.tool) || call.agentId) return false
  // A turn that ends blocked on the person leaves its steps open and waits: needs input, with the app's question.
  if (call.tool === WRAP_UP && call.blocked === true) {
    const cur = await read($, planAtom)
    if (cur.steps.length && !isAllDone(cur.steps)) {
      toolAsks = true
      planNote = typeof call.ask === 'string' ? cut(oneLine(call.ask), 140) : ''
      await afterPlan($)
    }
    return false
  }
  toolAsks = false
  planNote = ''
  let changed = false
  await update($, planAtom, cur => {
    const nextPlan = planAfter(cur, call.tool, call, result, Math.max(time, cur.updatedAt + 1))
    if (!nextPlan) return cur
    changed = true
    return nextPlan
  })
  if (changed) {
    await afterPlan($)
    refresh($)
  }
  return changed
}

const planPath = (sid: string) => `${claudeDir}/mods-state/plan-${sid}.json`

/** Reads the shared plan file for this chat; it wins when it is newer than what the pane has. Never throws. */
async function readPlan($: EngineInterface) {
  try {
    const path = planPath(await $.session.id())
    if (!(await $.fs.exists(path))) return
    const json = JSON.parse(String(await $.fs.read(path))) as Record<string, unknown>
    const at = typeof json.updatedAt === 'string' ? Date.parse(json.updatedAt) : typeof json.updatedAt === 'number' ? json.updatedAt : NaN
    if (!Number.isFinite(at)) return
    const cur = await read($, planAtom)
    if (at <= cur.updatedAt) return
    // Keep TodoWrite's present-tense text and TaskCreate's ids for steps the file also has.
    const steps = stepsOf(json.steps, ['text']).map(st => {
      const was = cur.steps.find(o => o.text === st.text)
      return { ...st, ...(was?.active && !st.active ? { active: was.active } : {}), ...(was?.id ? { id: was.id } : {}) }
    })
    const title = typeof json.title === 'string' ? json.title.trim() : ''
    await update($, planAtom, () => ({ title, steps, updatedAt: at }))
    await afterPlan($, true)
    refresh($)
  } catch (err) {
    await logError($, 'plan', err)
  }
}

/** Splits text into lines no wider than `width` columns, breaking at spaces. */
function wrapLines(text: string, width: number): string[] {
  const w = Math.max(8, width)
  const lines: string[] = []
  let cur = ''
  for (const word of text.replace(/\s+/g, ' ').trim().split(' ')) {
    let rest = word
    while (rest.length > w) {
      if (cur) lines.push(cur)
      cur = ''
      lines.push(rest.slice(0, w))
      rest = rest.slice(w)
    }
    if (!rest) continue
    if (!cur) cur = rest
    else if (cur.length + 1 + rest.length <= w) cur += ` ${rest}`
    else {
      lines.push(cur)
      cur = rest
    }
  }
  if (cur || !lines.length) lines.push(cur)
  return lines
}

async function openPane($: EngineInterface) {
  await $.ui.open({ id: PANE, title: TITLE })
}

async function record($: EngineInterface, id: string, hits: Hit[]) {
  if (!hits.length) return
  if (id) {
    if (seen.has(id)) return
    seen.add(id)
  }
  const time = await $.clock.now()
  const stamped = hits.map(hit => {
    seq += 1
    return { hit, at: seq, time }
  })
  await update($, inv, list => apply(list, stamped))
  refresh($)
  autoOpen($)
}

/** Opens the pane the first time the chat uses something, unless it is hidden. */
function autoOpen($: EngineInterface) {
  if (autoOpened || hidden) return
  autoOpened = true
  void openPane($).catch(err => logError($, 'open', err))
}

async function loadSkillNames($: EngineInterface) {
  const names = new Set<string>()
  try {
    const usage = await $.session.usage({ breakdown: 'summary' })
    for (const s of usage.context.breakdown?.skills?.skillFrontmatter ?? []) names.add(s.name)
  } catch {
    // No breakdown: fall back to the command list below.
  }
  if (names.size) skillNames = names
  return names
}

/** True when a typed slash command is a skill. */
async function isSkill($: EngineInterface, name: string) {
  if (!skillNames.size) await loadSkillNames($)
  if (skillNames.has(name)) return true
  if (skillNames.size) return false
  const cmds = await $.command.list()
  return cmds.some(c => c.name === name && c.source === 'user')
}

const skillOfPath = (p: string) => /\/([^/]+)\/SKILL\.md$/.exec(p)?.[1] ?? ''

/** Memory files the chat loaded at start. A SKILL.md among them is a skill, always loaded. */
async function loadMemoryFiles($: EngineInterface) {
  const usage = await $.session.usage({ breakdown: 'summary' })
  const b = usage.context.breakdown
  if (!b) return
  for (const s of b.skills?.skillFrontmatter ?? []) skillNames.add(s.name)
  const all = b.memoryFiles.map(m => m.path).filter(Boolean)
  const skills = all.map(skillOfPath).filter(Boolean)
  const paths = all.filter(p => !skillOfPath(p))
  if (!paths.length && !skills.length) return
  await update($, inv, list => {
    const have = new Set(list.files.map(f => f.path))
    const added: FileRow[] = paths.filter(p => !have.has(p)).map((p, i) => ({ path: p, auto: true, seq: -1000 + i }))
    const files = list.files.filter(f => !skillOfPath(f.path)).map(f => (paths.includes(f.path) ? { ...f, auto: true } : f))
    let rows = list.skills
    skills.forEach((name, i) => {
      rows = bumpSkill(rows, name, -2000 + i, true)
    })
    return { ...list, files: [...files, ...added], skills: rows }
  })
}

/** tool_use id to the time it was written, from this chat's transcript file. */
async function callTimes($: EngineInterface): Promise<Map<string, number>> {
  const times = new Map<string, number>()
  try {
    const sid = await $.session.id()
    const cwd = await $.session.cwd()
    const path = `${claudeDirOf($)}/projects/${cwd.replace(/[^a-zA-Z0-9]/g, '-')}/${sid}.jsonl`
    if (!(await $.fs.exists(path))) return times
    const text = String(await $.fs.read(path))
    for (const line of text.split('\n')) {
      if (!line.includes('"tool_use"')) continue
      const ts = /"timestamp":"([^"]+)"/.exec(line)?.[1]
      const ms = ts ? Date.parse(ts) : NaN
      if (!Number.isFinite(ms)) continue
      for (const m of line.matchAll(/"type":"tool_use","id":"([^"]+)"/g)) times.set(m[1]!, ms)
    }
  } catch {
    // Times stay blank for older calls.
  }
  return times
}

const SLASH_RE = /<command-name>\/?([\w:.-]+)<\/command-name>|^\/([\w:.-]+)/

async function seed($: EngineInterface) {
  const main = await $.session.messages()
  const all: SessionMessage[] = [...main]
  for (const m of main) {
    for (const u of m.toolUses) {
      if (!u.agentId) continue
      const child = await $.session.messages({ agentId: u.agentId })
      if (Array.isArray(child)) all.push(...child)
    }
  }
  // Plan calls already in the chat, oldest first, stamped old so a newer plan file still wins.
  let plan = await read($, planAtom)
  let planChanged = false
  for (const m of main) {
    for (const u of m.toolUses) {
      if (u.agentId || !PLAN_TOOLS.has(u.tool)) continue
      const nextPlan = planAfter(plan, u.tool, u.input, undefined, plan.updatedAt + 1)
      if (nextPlan) {
        plan = nextPlan
        planChanged = true
      }
    }
  }
  if (planChanged) {
    await update($, planAtom, cur => (cur.updatedAt >= plan.updatedAt ? cur : plan))
    await afterPlan($, true)
  }
  const times = all.some(m => m.toolUses.length) ? await callTimes($) : new Map<string, number>()
  const hits: Stamped[] = []
  for (const m of all) {
    if (m.role === 'user' && typeof m.text === 'string') {
      const found = SLASH_RE.exec(m.text.trim())
      const name = found?.[1] ?? found?.[2]
      if (name && (await isSkill($, name))) {
        seq += 1
        hits.push({ hit: { kind: 'skill', name }, at: seq, time: 0 })
      }
    }
    for (const u of m.toolUses) {
      if (seen.has(u.tool_use_id)) continue
      const found = hitsOf(u.tool, u.input)
      if (!found.length) continue
      seen.add(u.tool_use_id)
      for (const hit of found) {
        seq += 1
        hits.push({ hit, at: seq, time: times.get(u.tool_use_id) ?? 0 })
      }
    }
  }
  // A reload of a chat that already used things does not pop the pane open again.
  if (hits.length) autoOpened = true
  if (hits.length) await update($, inv, list => apply(list, hits))
}

const HIDE_KEY = `${NAME}:hidden`
const switchesPath = () => `${claudeDir}/mods/switches.json`

// Choices saved under the old name, chat-inventory, move to the new keys. A value already saved
// under a new key wins. If the file cannot be written, the moved copy still counts.
async function carryOver($: EngineInterface, json: Record<string, unknown>) {
  let moved = false
  for (const [was, now] of [['chat-inventory', NAME], ['chat-inventory:hidden', HIDE_KEY]] as const) {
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

/** Reads the shared switch file and the open request for this chat. Never throws. */
async function readSwitch($: EngineInterface) {
  try {
    let next = false
    let nowHidden = false
    try {
      const json = await readSwitches($)
      next = json[NAME] === false
      nowHidden = json[HIDE_KEY] === true
      await crewAvailable($, json['subagents'] !== false)
    } catch {
      next = false
      nowHidden = hidden
    }
    if (nowHidden && !hidden) await $.ui.close({ id: PANE }).catch(() => undefined)
    if (nowHidden !== hidden) {
      hidden = nowHidden
      // The bar reads this key, so a change redraws it.
      await update($, hiddenAtom, () => hidden)
    }
    if (next !== off) {
      off = next
      await update($, offAtom, () => next)
      $.ui.invalidate('ui.render')
    }
    const sid = await $.session.id()
    const req = `${claudeDirOf($)}/mods/.open-${NAME}-${sid}`
    if (await $.fs.exists(req)) {
      await removeFile($, req)
      if (!off) await openPane($)
    }
  } catch (err) {
    await logError($, 'switch', err)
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
    await logError($, 'save hidden', err)
  }
  hidden = value
  await update($, hiddenAtom, () => hidden)
  if (value) await $.ui.close({ id: PANE }).catch(() => undefined)
}

const newest = <T extends { seq: number }>(rows: T[]) => [...rows].sort((a, b) => b.seq - a.seq)

/** A logo tile with its call count in a corner badge. */
function badgeSvg(key: string, name: string, count: number): string {
  const logo = LOGOS[key]
  const tile =
    logo?.svg ??
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32"><rect width="32" height="32" rx="8" fill="${ACCENT}"/><text x="16" y="21.5" text-anchor="middle" font-family="-apple-system, Helvetica, Arial, sans-serif" font-size="16" font-weight="700" fill="#ffffff">${(name[0] ?? '?').toUpperCase()}</text></svg>`
  const inner = tile.replace('<svg ', '<svg x="1" y="7" ')
  const label = count > 99 ? '99+' : String(count)
  const w = label.length > 1 ? 9 + label.length * 4 : 15
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 44 40" width="44" height="40">' +
    inner +
    `<rect x="${42 - w}" y="1" width="${w}" height="15" rx="7.5" fill="${ACCENT}" stroke="#ffffff" stroke-width="1.5"/>` +
    `<text x="${42 - w / 2}" y="12" text-anchor="middle" font-family="-apple-system, Helvetica, Arial, sans-serif" font-size="10" font-weight="700" fill="#ffffff">${label}</text>` +
    '</svg>'
  )
}

async function togglePress($: EngineInterface, element: string) {
  if (!element.startsWith('c:')) return
  const key = element.slice(2)
  await update($, openKey, cur => (cur === key ? '' : key))
}

async function toggleSection($: EngineInterface, id: string) {
  await update($, foldedAtom, cur => (cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]))
}

async function moveFiles($: EngineInterface, by: number) {
  const total = (await read($, inv)).files.length
  const last = Math.max(0, total - FILE_WINDOW)
  await update($, fileTopAtom, cur => Math.min(last, Math.max(0, Math.min(cur, last) + by)))
}

// Every key a connector can carry, so each press has its own handler.
const KNOWN_KEYS = [...new Set([...Object.keys(LOGOS), ...[...CONNECTOR_NAMES, ...Object.values(GWS), ...Object.values(CLI_NAME), 'Google Workspace'].map(slug)])]

// ---------- The plan bar above the prompt ----------
// The bar draws the same plan as the To-do list (planAtom): one list per chat, kept in `$.state`, saved to a file
// so a reload or a /clear carries it, and told to the model by the plan tool, the nudges and a carry section.

const TITLE_BAR = 'Overview'
// How long a finished plan stays at 100% before the bar goes away.
const DONE_HOLD_MS = 20_000
const BAR_FALLBACK = 30
const CREW_POLL_MS = 2000
// The pane of the Subagents mod, which the crew button opens.
const HELPERS_PANE = 'helpers'
const HELPERS_COMMAND = 'subagents'
const MIRRORED = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', UPDATE_PLAN, WRAP_UP])
// Calls that wait on the person: the bar shows "needs input" until they answer.
const ASKING = new Set(['AskUserQuestion', 'ExitPlanMode'])
const SOUND: Partial<Record<PlanState, string>> = { needs_input: 'sounds/decision.wav', error: 'sounds/error.wav', done: 'sounds/done.wav' }

const PLAN_PROMPT =
  `Your to-do list is the ${PLAN_TOOL} tool (this app has no TodoWrite). The user watches it as a progress bar. ` +
  'For any task that needs 2 or more steps or tool calls, call it first, before other tools, with every step in order and the first one in_progress. ' +
  'Call it again with the full list each time a step finishes or a new one starts. Mark the last step completed before your final answer. ' +
  'If a step fails and you cannot go on, mark it failed with a one-line note. If you need the user to decide something, send state needs_input with the question as the note. ' +
  'When you write a plan for the user to approve, save its steps with the tool too, all pending, so the plan shows in the bar and the Overview to-do list. ' +
  'A step that launches subagents is one step. Skip it only for a one-line answer with no tool calls.'
// Main-chat tool calls in a turn before the nudge to make a plan.
const NUDGE_AFTER = 1
// Tool calls since the last plan update before the nudge to tick it.
const STALE_AFTER = 8
const NUDGE_NEW = `Overview: you have no plan for this task yet. Call ${PLAN_TOOL} now with every step in order, so the user sees your progress.`
const NUDGE_CONT = `Overview: the plan has not changed this turn. If this is a new task, call ${PLAN_TOOL} with its steps. If it carries on the last one, send the updated list.`
const NUDGE_STALE = `Overview: the plan has not changed in a while. If a step finished, call ${PLAN_TOOL} with the full list now.`
const CARRY_ID = 'overview:open-plan'

// Module state starts over on each (re)load; the plan itself is in $.state and in the plan file.
let isSoundOn = true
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
// True while the request offers the app's own list: no plan prompt and no nudges.
let appList = false
// The plan nudge: main-chat tool calls this turn, and whether a plan came in.
let turnCalls = 0
let turnPlanned = false
let nudged = false
let sincePlan = 0
let staleNudged = false
let stateDirMade = false
// The steps the last redraw knew, to tell what just finished; and when each done step finished.
let prevSteps: { text: string; status: StepStatus; id?: string }[] = []
let doneTimes = new Map<string, string>()
// The subagents running now, and the poll that notices a run the turn hooks missed.
const crewRunning = new Set<string>()
let crewTimer: { cancel: () => void } | null = null

function say($: EngineInterface, text: string) {
  try {
    $.ui.toast(cut(text, 140))
  } catch {
    // A toast is only a hint.
  }
}

const barState = (steps: readonly { status: StepStatus }[]): PlanState => stateOf(steps, asking !== null || toolAsks)

function play($: EngineInterface, state: PlanState) {
  const asset = SOUND[state]
  if (!isSoundOn || off || hidden || !asset) return
  // A Windows or Linux terminal has no player: it plays nothing there.
  void $.audio.play({ asset }).catch(() => undefined)
}

/** Saves the plan for this chat, so a reload, a resume or the other mods find it. */
async function writePlan($: EngineInterface, plan: Plan) {
  try {
    const sid = await $.session.id()
    if (!sid || !claudeDir) return
    if (!stateDirMade) {
      await mkdirs($, `${claudeDirOf($)}/mods-state`)
      stateDirMade = true
    }
    const body = {
      title: plan.title,
      steps: plan.steps.map(st => ({ text: st.text, status: st.status, ...(st.status === 'completed' && doneTimes.get(st.text) ? { doneAt: doneTimes.get(st.text) } : {}) })),
      state: barState(plan.steps),
      updatedAt: new Date(plan.updatedAt).toISOString(),
    }
    await $.fs.write(planPath(sid), `${JSON.stringify(body, null, 2)}\n`)
  } catch (err) {
    await logError($, 'write plan', err)
  }
}

/** Draws the bar's state; a new state chimes once, unless `quiet` (a reload or a resume). */
async function drawPlan($: EngineInterface, quiet = false) {
  const plan = await read($, planAtom)
  const state = barState(plan.steps)
  const note = state === 'needs_input' ? (asking ?? planNote) : state === 'error' ? planNote : ''
  await update($, bandAtom, () => ({ state, note, shown: planShown }))
  if (plan.steps.length) {
    const detail = `${stepsDone(plan.steps)} of ${plan.steps.length} steps done${state === 'needs_input' ? ', waiting for you' : state === 'error' ? ', a step failed' : ''}`
    await publishStatus($, detail, state === 'error' ? 'bad' : state === 'needs_input' ? 'warn' : state === 'done' ? 'ok' : 'live')
  }
  if (plan.steps.length && state !== lastState && !quiet) play($, state)
  lastState = plan.steps.length ? state : null
}

/**
 * The plan changed (a plan call, the plan tool, the end of a turn) or was read from disk or the chat (`load`):
 * toasts what just finished, holds a finished plan for a while, saves it, and draws the bar.
 */
async function afterPlan($: EngineInterface, load = false) {
  const plan = await read($, planAtom)
  const steps = plan.steps
  const now = new Date(await $.clock.now()).toISOString()
  const allDone = isAllDone(steps)
  // A list with work left in it after a finished plan is a new plan.
  const fresh = prevSteps.length === 0 || (planDone && !allDone)
  const old = fresh ? [] : prevSteps
  const used = new Set<number>()
  const match = (st: PlanStep) => {
    const i = old.findIndex((o, k) => !used.has(k) && (st.id ? o.id === st.id : o.text === st.text))
    if (i >= 0) used.add(i)
    return i >= 0 ? old[i] : undefined
  }
  const justDone: string[] = []
  const times = new Map<string, string>()
  for (const st of steps) {
    const was = match(st)
    if (st.status !== 'completed') continue
    times.set(st.text, (was?.status === 'completed' && doneTimes.get(was.text)) || now)
    if (was?.status !== 'completed' && !fresh) justDone.push(st.text)
  }
  const wasDone = planDone && !fresh
  planDone = allDone
  if (!steps.length) {
    planShown = false
    holdTimer?.cancel()
    holdTimer = null
  } else if (load) {
    planShown = !allDone
    holdTimer?.cancel()
    holdTimer = null
  } else if (allDone && !wasDone) {
    planShown = true
    say($, steps.length === 1 ? 'All steps done.' : `All ${steps.length} steps done.`)
    holdTimer?.cancel()
    holdTimer = $.clock.after(DONE_HOLD_MS, () => {
      holdTimer = null
      planShown = false
      void drawPlan($).catch(err => logError($, 'hide plan', err))
    })
  } else if (!allDone) {
    planShown = true
    holdTimer?.cancel()
    holdTimer = null
    if (justDone.length) say($, `Done: ${justDone.join(', ')}`)
  }
  prevSteps = steps.map(st => ({ text: st.text, status: st.status, ...(st.id ? { id: st.id } : {}) }))
  doneTimes = times
  if (!load) await writePlan($, plan)
  await drawPlan($, load)
}

/** The plan tool's own call: check the input, save it, answer in one line. */
async function planFromTool($: EngineInterface, args: Record<string, unknown>) {
  const raw = args.steps
  if (!Array.isArray(raw)) return 'Plan not saved: send steps as a list of { text, status }.'
  const steps: { text: string; status: StepStatus }[] = []
  for (const st of raw as unknown[]) {
    const o = (st && typeof st === 'object' ? st : {}) as Record<string, unknown>
    const text = typeof o.text === 'string' ? oneLine(o.text) : ''
    if (!text) return 'Plan not saved: every step needs its text.'
    if (!isStatus(o.status)) return `Plan not saved: "${cut(text, 40)}" needs a status of pending, in_progress, completed or failed.`
    steps.push({ text, status: o.status })
  }
  toolAsks = args.state === 'needs_input'
  planNote = typeof args.note === 'string' ? cut(oneLine(args.note), 140) : ''
  const title = typeof args.title === 'string' ? oneLine(args.title) : planDone ? '' : undefined
  const time = await $.clock.now()
  await update($, planAtom, cur => ({ title: title ?? cur.title, steps, updatedAt: Math.max(time, cur.updatedAt + 1) }))
  await afterPlan($)
  refresh($)
  autoOpen($)
  return `Plan saved: ${stepsDone(steps)} of ${steps.length} steps done.`
}

/** The answer to a call of the plan tool, which this mod registers. */
async function ownPlanCall($: EngineInterface, call: Record<string, unknown>) {
  if (off) return { result: `${TITLE_BAR} is off, so no plan was saved. Carry on without it.` }
  if (call.agentId) return { result: 'Only the main chat keeps a plan. Carry on with your task.' }
  let said = 'Plan not saved: something went wrong. Carry on.'
  try {
    said = await planFromTool($, call)
  } catch (err) {
    await logError($, 'plan', err)
  }
  turnPlanned = true
  sincePlan = 0
  staleNudged = false
  return { result: said }
}

/** A short reminder after a tool's result, read by the model only. Quiet beside the app's own list. */
function withNudge<R>(r: R, plan: Plan): R {
  turnCalls++
  sincePlan++
  if (appList) return r
  const live = plan.steps.length > 0 && !planDone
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

function resetNudges() {
  turnCalls = 0
  turnPlanned = false
  nudged = false
  sincePlan = 0
  staleNudged = false
}

/** An open plan rides the system prompt once the conversation no longer holds it (after plan-steps). */
async function carry($: EngineInterface, cause: CarryCause) {
  const plan = await read($, planAtom)
  carried = plan.steps.length && isOpen(plan.steps) ? { text: sectionText({ title: plan.title || 'Plan', steps: plan.steps }, cause), signature: signatureOf(plan.steps) } : null
}

// ---------- The subagents the bar counts ----------

async function syncCrew($: EngineInterface) {
  await update($, crewAtom, c => ({ ...c, running: crewRunning.size }))
  if (crewRunning.size && !off) {
    crewTimer ??= $.clock.every(CREW_POLL_MS, () => {
      void crewPoll($).catch(err => logError($, 'crew poll', err))
    })
  } else {
    crewTimer?.cancel()
    crewTimer = null
  }
}

/** The list may lag a turn's end; it only ever moves a run out of running. */
async function crewPoll($: EngineInterface) {
  if (!crewRunning.size) return void (await syncCrew($))
  const list = await $.agent.list()
  for (const id of [...crewRunning]) {
    const seen = list.find(x => x.id === id)
    if (seen && (seen.status === 'completed' || seen.status === 'idle' || seen.status === 'failed' || seen.status === 'killed')) crewRunning.delete(id)
  }
  await syncCrew($)
}

async function crewStart($: EngineInterface, id: string) {
  if (crewRunning.has(id)) return
  crewRunning.add(id)
  await update($, crewAtom, c => ({ ...c, total: c.total + 1 }))
  await syncCrew($)
}

async function crewEnd($: EngineInterface, id: string) {
  if (!crewRunning.delete(id)) return
  await syncCrew($)
}

/** Picks up the runs a reload missed. */
async function crewAdopt($: EngineInterface) {
  const list = await $.agent.list()
  for (const a of list) if (a.status === 'running') crewRunning.add(a.id)
  await update($, crewAtom, c => ({ ...c, total: Math.max(c.total, list.length) }))
  await syncCrew($)
}

/** The crew button needs the Subagents mod: loaded (its command exists) and switched on. */
async function crewAvailable($: EngineInterface, isSwitchedOn: boolean) {
  let has = false
  try {
    has = (await $.command.list()).some(c => c.name === HELPERS_COMMAND)
  } catch {
    has = false
  }
  const canOpen = isSwitchedOn && has
  await update($, crewAtom, c => (c.canOpen === canOpen ? c : { ...c, canOpen }))
}

/** Opens the Subagents pane, or closes it when it is up. */
async function toggleHelpers($: EngineInterface) {
  try {
    if ((await $.ui.panes()).some(p => p.id === HELPERS_PANE)) return void (await $.ui.close({ id: HELPERS_PANE }))
  } catch {
    // No list of panes here: open it.
  }
  await $.ui.open({ id: HELPERS_PANE, title: 'Subagents' })
}

export const register: Register = (on, options) => {
  isSoundOn = (options as { sounds?: unknown }).sounds !== false

  on('session.start', async ($, e, next) => {
    home = (await findPaths($)).home
    claudeDir = claudeDirOf($)
    await $.command.register({ name: 'overview', description: 'Show the connectors, files and skills this chat used', immediate: true })
    await $.tool
      .register({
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
      .catch(err => logError($, 'register plan tool', err))
    await readSwitch($)
    if (!switchTimer)
      switchTimer = $.clock.every(3000, () => {
        void readSwitch($)
        if (!off) void readPlan($)
      })
    void seed($)
      .then(() => readPlan($))
      .catch(err => logError($, 'seed', err))
    void crewAdopt($).catch(err => logError($, 'crew', err))
    void loadMemoryFiles($).catch(err => logError($, 'memory', err))
    return next(e)
  })

  on('command.run', { command: 'overview' }, async $ => {
    if (off) return { text: 'Overview is off. Turn it on with /mods.' }
    if (hidden) await setHidden($, false)
    await openPane($)
    void loadMemoryFiles($).catch(err => logError($, 'memory', err))
    return { text: 'Opened the In this chat pane.' }
  })

  // A skill the person typed as a slash command.
  on('command.run', async ($, e, next) => {
    const ran = await next(e)
    if (off) return ran
    try {
      if (e.command !== 'inventory' && (await isSkill($, e.command))) await record($, '', [{ kind: 'skill', name: e.command }])
    } catch (err) {
      await logError($, 'command', err)
    }
    return ran
  }).catch(($, e, next) => next(e))

  // Every tool call, in the main chat and in helpers: the call runs first, then it is counted.
  on('tool.call', async ($, e, next) => {
    const call = e as unknown as Record<string, unknown> & { tool: string; tool_use_id: string }
    // The plan tool is this mod's own: it answers itself, off or on.
    if (call.tool === PLAN_TOOL) return (await ownPlanCall($, call)) as never
    if (off) return next(e)
    const isMain = !call.agentId
    // A plan call is bookkeeping: the list follows it as it is made, not once the call has run (a slow call
    // beside it would hold the list back until the turn ended). TaskCreate waits, for the id it is given.
    const isEarly = call.tool !== 'TaskCreate'
    if (isEarly) {
      try {
        if (await watchPlan($, call, undefined, await $.clock.now())) autoOpen($)
      } catch (err) {
        await logError($, 'plan', err)
      }
    }
    let ran: Awaited<ReturnType<typeof next>>
    if (isMain && ASKING.has(call.tool)) {
      // Waiting on the person: the bar turns amber with the question until the call returns.
      const questions = Array.isArray(call.questions) ? (call.questions as { question?: unknown }[]) : []
      const q = typeof questions[0]?.question === 'string' ? oneLine(questions[0].question) : ''
      asking = cut(q || (call.tool === 'ExitPlanMode' ? 'approve the plan' : 'a decision'), 140)
      await drawPlan($).catch(err => logError($, 'ask', err))
      try {
        ran = await next(e)
      } finally {
        asking = null
        toolAsks = false
        await drawPlan($).catch(err => logError($, 'answered', err))
      }
    } else {
      ran = await next(e)
    }
    try {
      if ((ran as { deny?: unknown }).deny === undefined) {
        await record($, call.tool_use_id, hitsOf(call.tool, call))
        if (!isEarly && (await watchPlan($, call, (ran as { result?: unknown }).result, await $.clock.now()))) autoOpen($)
      }
    } catch (err) {
      await logError($, 'tool.call', err)
    }
    if (!isMain) return ran
    if (MIRRORED.has(call.tool)) {
      turnPlanned = true
      sincePlan = 0
      return ran
    }
    return withNudge(ran, await read($, planAtom))
  }).catch(($, e, next) => next(e))

  // A turn that ends with an answer closes the to-dos the model left open. A stop, an error or a refusal
  // leaves them open, and a failed step stays failed in every case. A subagent's turn ending is the crew's news.
  on('turn.complete', async ($, e, next) => {
    const ran = await next(e)
    if (off) return ran
    if (e.agentId) {
      await crewEnd($, e.agentId).catch(err => logError($, 'crew', err))
      return ran
    }
    if (e.reason !== 'answer') return ran
    try {
      let changed = false
      await update($, planAtom, cur => {
        const closed = closeOpen(cur, Math.max(0, cur.updatedAt + 1))
        changed = closed !== cur
        return closed
      })
      if (changed) await afterPlan($)
      refresh($)
    } catch (err) {
      await logError($, 'turn.complete', err)
    }
    return ran
  }).catch(($, e, next) => next(e))

  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    if (off) return r
    const id = (r as { agentId?: string }).agentId
    if (id) await crewStart($, id).catch(err => logError($, 'crew', err))
    return r
  })

  // A new prompt is a new task: the plan nudge counts from zero, and the person has answered.
  on('prompt.submit', async ($, e, next) => {
    resetNudges()
    if (toolAsks) {
      toolAsks = false
      await drawPlan($).catch(err => logError($, 'answered', err))
    }
    return next(e)
  })

  // The plan prompt where the app has no list of its own; an open plan after a compaction or a /clear.
  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    appList = e.tools.includes(UPDATE_PLAN)
    if (off || e.traits.includes('teammate') || e.traits.includes('bare')) return r
    const sections = [...r.sections]
    if (!appList) sections.push({ id: 'overview:plan', text: PLAN_PROMPT, scope: 'session' as const })
    const plan = await read($, planAtom)
    if (carried && plan.steps.length && isOpen(plan.steps) && signatureOf(plan.steps) === carried.signature) {
      sections.push({ id: CARRY_ID, text: carried.text, scope: 'session' as const })
    }
    return { sections }
  })

  // The bar keeps the plan through a compaction; the model is told it is still open.
  on('session.compact', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && r && typeof r === 'object' && 'messages' in r) await carry($, 'compact')
    return r
  })

  on('session.end', async ($, e, next) => {
    const r = await next(e)
    if (e.reason !== 'clear' && e.reason !== 'resume') return r
    try {
      // The process goes on under another session id.
      resetNudges()
      const plan = await read($, planAtom)
      if (e.reason === 'clear' && plan.steps.length && isOpen(plan.steps)) {
        // A /clear keeps an open plan: saved under the new id and carried in the prompt.
        await writePlan($, plan)
        await drawPlan($, true)
        await carry($, 'clear')
      } else {
        // A finished plan ends with its chat; a resumed chat brings its own.
        await update($, planAtom, () => NO_STEPS)
        planDone = false
        planShown = false
        prevSteps = []
        doneTimes = new Map()
        carried = null
        holdTimer?.cancel()
        holdTimer = null
        await drawPlan($, true)
        await readPlan($)
      }
    } catch (err) {
      await logError($, 'session end', err)
    }
    return r
  })

  // The X on the bar hides it until the plan changes again.
  on('ui.press', { plugin: NAME, element: 'plan-dismiss' }, async ($, e) => {
    planShown = false
    holdTimer?.cancel()
    holdTimer = null
    await drawPlan($).catch(err => logError($, 'dismiss plan', err))
    return { element: e.element }
  })

  // The crew button opens the Subagents pane.
  on('ui.press', { plugin: NAME, element: 'crew' }, async ($, e) => {
    await toggleHelpers($).catch(err => logError($, 'crew button', err))
    return { element: e.element }
  })

  // A press on a connector logo opens its call list; a second press closes it.
  for (const key of KNOWN_KEYS) {
    on('ui.press', { plugin: 'overview', element: `c:${key}` }, async ($, e) => {
      await togglePress($, e.element)
      return { element: e.element }
    })
  }
  // The arrow on each section header opens or closes it.
  for (const id of SECTIONS) {
    on('ui.press', { plugin: 'overview', element: `sec-${id}` }, async ($, e) => {
      await toggleSection($, id)
      return { element: e.element }
    })
  }
  on('ui.press', { plugin: 'overview', element: 'files-up' }, async ($, e) => {
    await moveFiles($, -FILE_STEP)
    return { element: e.element }
  })
  on('ui.press', { plugin: 'overview', element: 'files-down' }, async ($, e) => {
    await moveFiles($, FILE_STEP)
    return { element: e.element }
  })

  on('ui.press', { plugin: 'overview', element: 'hide' }, async ($, e) => {
    await setHidden($, true)
    try {
      $.ui.toast('Overview hidden. Type /overview or open /mods to show it.')
    } catch {
      // The toast is only a hint.
    }
    return { element: e.element }
  })

  // Connectors with no known key (an unmapped server).
  on('ui.press', { plugin: 'overview' }, async ($, e, next) => {
    const key = e.element.slice(2)
    if (!e.element.startsWith('c:') || KNOWN_KEYS.includes(key)) return next(e)
    await togglePress($, e.element)
    return { element: e.element }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text, Button } = els
    const width = Math.max(20, e.props.bodyColumns)
    const inner = width - 4
    if (await read($, offAtom)) return <Text dimColor>{OFF_LINE}</Text>
    const list = await read($, inv)
    const open = await read($, openKey)
    const folded = await read($, foldedAtom)
    const plan = await read($, planAtom)
    const Svg = e.surface !== 'terminal' && 'Svg' in els ? els.Svg : undefined
    // The app draws a card border tight to its text and edge to edge: give each card air and a gap. The terminal's border cells already do.
    const air = e.surface === 'terminal' ? 0 : 1

    // The header is the toggle: an arrow, the title, and the count on the right.
    const header = (key: string, title: string, right: string, isOpen: boolean) => (
      <Box key="h" flexDirection="row" justifyContent="space-between" width={inner}>
        <Button key={`sec-${key}`} plain onPress={() => undefined}>
          <Text color={ACCENT}>{isOpen ? '▾ ' : '▸ '}</Text>
          <Text bold>{title}</Text>
        </Button>
        {right ? <Text dimColor>{right}</Text> : null}
      </Box>
    )
    const none = <Text dimColor>None used yet</Text>
    const section = (key: string, title: string, right: string, body: unknown) => {
      const isOpen = !folded.includes(key)
      return (
        <Box key={key} flexDirection="column" borderStyle="round" paddingX={1} paddingY={air} width={width} flexShrink={0}>
          {header(key, title, right, isOpen)}
          {isOpen ? (body as never) : null}
        </Box>
      )
    }
    const row = (key: string, left: unknown, right: unknown) => (
      <Box key={key} flexDirection="row" justifyContent="space-between" width={inner} height={1} gap={1}>
        <Box flexShrink={1} flexGrow={1} height={1} overflow="hidden">
          {left as never}
        </Box>
        {right ? <Box flexShrink={0}>{right as never}</Box> : null}
      </Box>
    )
    const capped = <T,>(rows: T[], draw: (r: T) => unknown) => {
      const shown = rows.slice(0, MAX_ROWS)
      const more = rows.length - shown.length
      return [...shown.map(draw), more > 0 ? <Text key="more" dimColor>{`+${more} more`}</Text> : null] as never
    }

    // Connectors: a grid of logos, then the open one's calls.
    const conns = newest(list.connectors)
    const callList = (c: ConnectorRow) => {
      const calls = [...c.calls].reverse()
      return (
        <Box key={`calls:${c.key}`} flexDirection="column" width={inner} marginTop={1}>
          <Text dimColor wrap="truncate-end">{`${c.name} calls, newest first`}</Text>
          {capped(calls, call => {
            const i = calls.indexOf(call)
            return row(
              `call:${c.key}:${i}`,
              <Text wrap="truncate-end">
                {call.tool}
                {call.summary ? <Text dimColor>{`  ${call.summary}`}</Text> : null}
              </Text>,
              <Text dimColor>{`${call.cli ? 'CLI ' : ''}${clockTime(call.at)}`.trim() || ' '}</Text>,
            )
          })}
        </Box>
      )
    }
    let connectorBody: unknown = none
    if (conns.length && Svg) {
      const tileCols = 12
      const perRow = Math.max(1, Math.floor(inner / tileCols))
      const rows: ConnectorRow[][] = []
      for (let i = 0; i < conns.length; i += perRow) rows.push(conns.slice(i, i + perRow))
      connectorBody = rows.map((r, ri) => (
        <Box key={`row${ri}`} flexDirection="column" width={inner}>
          <Box flexDirection="row" width={inner}>
            {r.map(c => (
              <Box key={`t:${c.key}`} flexDirection="column" alignItems="center" width={tileCols} flexShrink={0}>
                <Svg source={badgeSvg(c.key, c.name, c.count)} alt={`${c.name}, ${plural(c.count, 'call')}`} width={44} height={40} />
                <Button key={`c:${c.key}`} plain dimColor={open !== c.key} onPress={() => undefined}>
                  {c.name}
                </Button>
                <Text dimColor wrap="truncate-end">{c.cli && !c.mcp ? 'via CLI' : c.cli ? 'MCP + CLI' : ' '}</Text>
              </Box>
            ))}
          </Box>
          {r.some(c => c.key === open) ? callList(r.find(c => c.key === open)!) : null}
        </Box>
      ))
    } else if (conns.length) {
      // Terminal: one row per connector, the name pressable.
      connectorBody = conns.map(c => (
        <Box key={`r:${c.key}`} flexDirection="column" width={inner}>
          {row(
            `l:${c.key}`,
            <Button key={`c:${c.key}`} plain onPress={() => undefined}>
              {`${open === c.key ? '▾' : '▸'} ${c.name}`}
              {c.cli && !c.mcp ? <Text dimColor> via CLI</Text> : c.cli ? <Text dimColor> MCP + CLI</Text> : null}
            </Button>,
            <Text color={ACCENT}>{plural(c.count, 'call')}</Text>,
          )}
          {open === c.key ? callList(c) : null}
        </Box>
      ))
    }

    const files = newest(list.files)
    const fileRow = (f: FileRow) => {
          const cut = f.path.lastIndexOf('/')
          const name = f.path.slice(cut + 1)
          const full = tilde(cut > 0 ? f.path.slice(0, cut) : '/')
          // One line per file: long folders wrapped and drew over the row above on desktop.
          const parts = full.split('/').filter(Boolean)
          const folder = full.length > 28 && parts.length > 1 ? `…/${parts[parts.length - 1]}` : full
          return row(
            `f:${f.path}`,
            <Text wrap="truncate-end">
              {name}
              <Text dimColor>{`  ${folder}`}</Text>
            </Text>,
            f.auto ? <Text color={INFO}>auto</Text> : null,
          )
    }
    // A fixed window of rows: a Box cannot scroll inside a pane, so Up and Down move it.
    const top = Math.min(await read($, fileTopAtom), Math.max(0, files.length - FILE_WINDOW))
    const windowed = files.slice(top, top + FILE_WINDOW)
    const atTop = top === 0
    const atEnd = top + FILE_WINDOW >= files.length
    const readCount = files.filter(f => !f.auto).length
    const readLine = row('fread', <Text dimColor>Files read</Text>, <Text dimColor>{String(readCount)}</Text>)
    const fileBody = !files.length
      ? none
      : files.length <= FILE_WINDOW
        ? [readLine, ...files.map(fileRow)]
        : [
            readLine,
            <Box key="fwin" flexDirection="column" width={inner} height={FILE_WINDOW} overflow="hidden" flexShrink={0}>
              {windowed.map(fileRow)}
            </Box>,
            <Box key="fnav" flexDirection="row" justifyContent="space-between" width={inner} gap={1}>
              <Text dimColor wrap="truncate-end">{`${top + 1} to ${top + windowed.length} of ${files.length}`}</Text>
              <Box flexDirection="row" gap={1} flexShrink={0}>
                {atTop ? <Text dimColor>▴ Up</Text> : <Button key="files-up" plain onPress={() => undefined}>▴ Up</Button>}
                {atEnd ? <Text dimColor>▾ Down</Text> : <Button key="files-down" plain onPress={() => undefined}>▾ Down</Button>}
              </Box>
            </Box>,
          ]

    const skills = newest(list.skills)
    const skillBody = skills.length
      ? capped(skills, s =>
          row(
            `s:${s.name}`,
            <Text wrap="truncate-end">
              <Text color={ACCENT}>/</Text>
              {s.name}
            </Text>,
            <Text>
              {s.always ? <Text color={INFO}>always loaded</Text> : null}
              {s.always && s.count ? <Text dimColor>{'  '}</Text> : null}
              {s.count ? <Text dimColor>{plural(s.count, 'use')}</Text> : null}
            </Text>,
          ),
        )
      : none

    // To-do: one row per step, the mark in a fixed column and the text wrapped beside it.
    const textCols = inner - 2
    const todoRow = (st: PlanStep, i: number) => {
      const done = st.status === 'completed'
      const now = st.status === 'in_progress'
      const failed = st.status === 'failed'
      const lines = wrapLines(now && st.active ? st.active : st.text, textCols)
      return (
        <Box key={`todo:${i}`} flexDirection="row" width={inner} flexShrink={0}>
          <Box width={2} flexShrink={0}>
            {done ? <Text color={GOOD}>✓</Text> : failed ? <Text color={BAD}>✗</Text> : now ? <Text color={ACCENT}>●</Text> : <Text dimColor>○</Text>}
          </Box>
          <Box flexDirection="column" width={textCols} flexShrink={0}>
            {lines.map((line, j) => (
              <Text key={`l${j}`} wrap="truncate-end" dimColor={done} strikethrough={done} bold={now} color={failed ? BAD : undefined}>
                {line}
              </Text>
            ))}
          </Box>
        </Box>
      )
    }
    const doneCount = plan.steps.filter(st => st.status === 'completed').length
    const failedCount = plan.steps.filter(st => st.status === 'failed').length
    // The progress bar: filled cells for done steps, in subagents's colours; red when a step failed.
    // One row the width of the pane: the bar takes what is left after the fixed-width percentage,
    // drawn as filled and empty blocks that grow in proportion, so it never wraps or overflows.
    const pct = plan.steps.length ? Math.round((doneCount / plan.steps.length) * 100) : 0
    const progress = plan.steps.length ? (
      <Box key="bar" flexDirection="row" width={inner} gap={1} flexShrink={0} overflow="hidden">
        <Box flexGrow={1} flexShrink={1} flexDirection="row" height={1} overflow="hidden">
          {pct > 0 ? <Box flexGrow={pct} height={1} backgroundColor={failedCount ? BAD : GOOD} /> : null}
          {pct < 100 ? <Box flexGrow={100 - pct} height={1} backgroundColor="#6b7280" /> : null}
        </Box>
        <Box width={4} flexShrink={0} justifyContent="flex-end">
          <Text dimColor>{`${pct}%`}</Text>
        </Box>
      </Box>
    ) : null
    const todoBody = plan.steps.length
      ? [
          progress,
          ...(failedCount ? [<Text key="failed" color={BAD}>{`${failedCount} failed`}</Text>] : []),
          ...(plan.title ? wrapLines(plan.title, inner).map((line, j) => <Text key={`pt${j}`} dimColor wrap="truncate-end">{line}</Text>) : []),
          ...plan.steps.map(todoRow),
        ]
      : wrapLines(NO_PLAN, inner).map((line, j) => <Text key={`np${j}`} dimColor wrap="truncate-end">{line}</Text>)

    // The summary card: steps done, files used, connector calls. Same numbers as the rows below.
    const calls = conns.reduce((n, c) => n + c.count, 0)
    const stats = [
      plan.steps.length ? `${doneCount}/${plan.steps.length} steps done` : '',
      readCount ? `${plural(readCount, 'file')} used` : '',
      calls ? plural(calls, 'connector call') : '',
    ].filter(Boolean)
    const summary = stats.length ? (
      <Box key="summary" flexDirection="column" borderStyle="round" paddingX={1} paddingY={air} width={width} flexShrink={0}>
        {stats.map(s => (
          <Text key={s} wrap="truncate-end">{s}</Text>
        ))}
      </Box>
    ) : null

    return (
      <Box flexDirection="column" width={width} gap={air}>
        <Box key="top" flexDirection="row" justifyContent="flex-end" width={width}>
          <Button key="hide" label="Hide" dimColor onPress={() => undefined} />
        </Box>
        {summary}
        {section('todo', 'To-do', plan.steps.length ? `${doneCount} of ${plan.steps.length}` : '', todoBody)}
        {section('connectors', 'Connectors', String(conns.length), connectorBody)}
        {section('files', 'Context files', String(files.length), fileBody)}
        {section('skills', 'Skills', String(skills.length), skillBody)}
      </Box>
    )
  })
  // The bar above the prompt: savvy's row fed by the plan, with the step at work under it.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (off || e.props.hasSurvey) return next(e)
    const isOff = await read($, offAtom)
    const isHidden = await read($, hiddenAtom)
    const band = await read($, bandAtom)
    const plan = await read($, planAtom)
    const crew = await read($, crewAtom)
    const p: BandPlan | null = plan.steps.length
      ? { title: plan.title || 'Plan', steps: plan.steps.map(st => ({ text: st.text, status: st.status })), state: band.state, note: band.note, shown: band.shown }
      : null
    if (isOff || isHidden || hidden || !p || !p.shown || !p.steps.length) return next(e)
    // The other mods' bands draw above this one. Claude Code's own placeholder is never nested.
    const drawn = await Promise.resolve(next(e)).catch(() => null)
    const rest = drawn && typeof drawn === 'object' && (drawn as { type?: string }).type !== 'engine' ? drawn : null
    const els = $.ui.resolve(e)
    const { Box, Text, Button } = els
    const cols = typeof e.props.bodyColumns === 'number' && e.props.bodyColumns > 0 ? Math.floor(e.props.bodyColumns) : 0
    const crewLabel = `×${crew.total}`
    const buttons = {
      crew: crew.total && crew.canOpen ? <Button key="crew" label={crewLabel} plain onPress={() => undefined} /> : null,
      crewLabel: crew.total && crew.canOpen ? crewLabel : '',
      dismiss: <Button key="plan-dismiss" label="✕" plain dimColor role="dismiss" onPress={() => undefined} />,
    }
    const isWorking = p.state === 'running' && (p.steps.some(st => st.status === 'in_progress') || crew.running > 0)
    const desktop = e.surface !== 'terminal' && 'Svg' in els
    const row = desktop
      ? drawBandDesktop(els as Elements['desktop'], p, cols, isWorking, buttons, await $.clock.now())
      : drawBandTerminal(els as Elements['terminal'], p, cols || BAR_FALLBACK, buttons)
    const line = bandLine(p)
    const isLoud = p.state === 'needs_input' || p.state === 'error'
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
