import type { ConfigRow, EngineInterface, Register, SessionMessage } from 'claude-code'

import type { Band, Level } from '../types'
import { capLevel, highestUsage, isShortReply } from './guard'

const BAND = { plugin: 'effort-optimizer', key: 'band' } as const
const OVERRIDE = { plugin: 'effort-optimizer', key: 'override' } as const
// Fits the footer slot (about 14 cells).
const SHORT = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' } as const

const LEVELS: readonly Level[] = ['low', 'medium', 'high', 'xhigh', 'max']
const NAMES: Record<Level, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }

const APPLIED_MS = 15000
const ACCENT = '#d97757'
const GOOD = '#16a34a'
const BAD = '#dc2626'

type Mode = 'suggest' | 'auto'
// What the /mods pane and the command choose between.
type Choice = 'off' | Mode
const isMode = (v: unknown): v is Mode => v === 'suggest' || v === 'auto'
type Pick = { level: Level; why: string }

// Module variables reset on a reload; the band and the override live in $.state.
let home = ''
// ---- Config folder ----
// Where Claude Code keeps its files: CLAUDE_CONFIG_DIR when it is set, else <home>/.claude.
// Read from the environment when a chat starts. The plugin's own path is only the last
// resort: a pack installed from a local folder (say ~/Downloads) does not sit under ~/.claude.
let claudeDir = ''
const fromRoot = ($: EngineInterface) => $.plugin.root.replace(/\\/g, '/').split('/.claude/')[0] ?? ''
function fwd(p: string, windows: boolean) {
  let s = p.trim().replace(/\\/g, '/').replace(/\/+$/, '')
  if (windows) s = s.replace(/^\/([a-zA-Z])\//, (_, d: string) => `${d.toUpperCase()}:/`).replace(/^([a-z]):\//, (_, d: string) => `${d.toUpperCase()}:/`)
  return s
}
async function findHome($: EngineInterface): Promise<string> {
  const windows = (await $.env.get('OS').catch(() => undefined)) === 'Windows_NT'
  const profile = ((await $.env.get('USERPROFILE').catch(() => undefined)) ?? '').trim()
  const unix = ((await $.env.get('HOME').catch(() => undefined)) ?? '').trim()
  const pick = windows ? profile || unix : unix || profile
  return pick ? fwd(pick, windows) : fromRoot($)
}
async function findClaudeDir($: EngineInterface, home: string): Promise<string> {
  const windows = (await $.env.get('OS').catch(() => undefined)) === 'Windows_NT'
  const set = ((await $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined)) ?? '').trim()
  const full = set === '~' ? home : set.startsWith('~/') || set.startsWith('~\\') ? `${home}${set.slice(1)}` : set
  claudeDir = full ? fwd(full, windows) : `${home}/.claude`
  return claudeDir
}
const claudeDirOf = ($: EngineInterface) => claudeDir || `${fromRoot($)}/.claude`
let enabled = true
let mode: Mode = 'suggest'
// Bumped on every prompt, so a slow pick for an older prompt is dropped.
let gen = 0
let nextId = 1
// The level the main chat's last request ran at, before this mod touched it.
let seen: Level | '' = ''
// The level for the rest of the running turn, set by a Switch or by auto mode.
let turnLevel: Level | null = null
// The /config row that holds the effort setting, found at session start.
let rowKey = ''
// Set in auto mode when the person picks the effort or the model by hand (/effort, /model, the /config row):
// auto then leaves the chat's level alone until /effort-optimizer auto, suggest or on.
// Suggest mode never sets it: it lets go of the level it held and offers again on the next prompt.
let manual = false
// The level the mod puts on requests, and the picker level it saw when it took over.
let hold: { level: Level; base: string } | null = null
let lastEffort = ''
// The prompt waiting for its pick at the turn's first request.
let held: { text: string; mine: number } | null = null

// The /mods switchboard turns this mod off in every chat with switches.json.
// "effort-optimizer:hidden": true in the same file hides the band and the footer label; the mod keeps picking.
const NAME = 'effort-optimizer'
const HIDE_KEY = `${NAME}:hidden`
let off = false
let hidden = false

// The mode is shared with the /mods pane: "effort-optimizer:mode" in switches.json.
const MODE_KEY = `${NAME}:mode`
const NOT_SAVED = 'Not saved: switches.json is not valid JSON. Fix or delete it, then try again.'
let badSwitches = false

const switchesPath = ($: EngineInterface) => `${claudeDirOf($)}/mods/switches.json`

// The shared settings: {} when the file is not there, null when it cannot be read or is not a JSON object.
async function loadSwitches($: EngineInterface): Promise<Record<string, unknown> | null> {
  try {
    const path = switchesPath($)
    if (!(await $.fs.exists(path))) return {}
    const json = JSON.parse(String(await $.fs.read(path))) as unknown
    return json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : null
  } catch {
    return null
  }
}

// Read the file again right before writing and change only our own keys. false, and nothing written,
// when the file cannot be read or is not a JSON object.
async function writeSwitches($: EngineInterface, change: (json: Record<string, unknown>) => void): Promise<boolean> {
  const json = await loadSwitches($)
  if (!json) return false
  change(json)
  await $.fs.write(switchesPath($), `${JSON.stringify(json, null, 2)}\n`)
  return true
}

const saveMode = ($: EngineInterface, value: Choice) =>
  writeSwitches($, json => {
    json[MODE_KEY] = value
  })

// Take a mode, from the shared file, the command or a button. Only a change does anything.
async function applyMode($: EngineInterface, next: Choice) {
  if (next === (enabled ? mode : 'off')) return
  if (next === 'off') {
    enabled = false
    // Drop a pick still in flight, the level the mod holds and an open offer.
    gen += 1
    turnLevel = null
    if (hold) seen = ''
    hold = null
    held = null
    await $.state.set(OVERRIDE, null).catch(() => undefined)
    await setBand($, null).catch(() => undefined)
  } else {
    enabled = true
    mode = next
    manual = false
    // The mode "/effort-optimizer on" brings back.
    await $.store.set('last', next)
  }
  redraw($)
}

// Follow the shared mode. Before 0.4.0 it was kept in the mod's store ("mode", and "enabled" false for
// off): it is copied to the file once, and dropped from the store only when a later read shows it there,
// so a lost write is retried.
async function syncMode($: EngineInterface, json: Record<string, unknown>) {
  const shared = json[MODE_KEY]
  const oldMode = await $.store.get('mode')
  const oldEnabled = await $.store.get('enabled')
  if (shared !== undefined) {
    await applyMode($, shared === 'off' || isMode(shared) ? shared : 'suggest')
    if (oldMode !== undefined) await $.store.delete('mode')
    if (oldEnabled !== undefined) await $.store.delete('enabled')
    return
  }
  const saved: Choice | undefined = oldEnabled === false ? 'off' : isMode(oldMode) ? oldMode : undefined
  if (saved === undefined) return applyMode($, 'suggest')
  // Saved as off while in auto: "on" still comes back to auto.
  if (saved === 'off' && isMode(oldMode)) await $.store.set('last', oldMode)
  await applyMode($, saved)
  await writeSwitches($, j => {
    j[MODE_KEY] ??= saved
  })
}

// The /mods switchboard turns this mod off in every chat with switches.json. Missing means on.
async function readSwitch($: EngineInterface) {
  const json = await loadSwitches($)
  if (!json) {
    // Keep the last values, and say so once.
    if (!badSwitches) await log($, 'switches', 'switches.json cannot be read, so nothing changes')
    badSwitches = true
    return
  }
  badSwitches = false
  const now = json[NAME] === false
  const nowHidden = json[HIDE_KEY] === true
  if (now !== off || nowHidden !== hidden) {
    off = now
    hidden = nowHidden
    if (off) turnLevel = null
    redraw($)
  }
  await syncMode($, json)
}

async function log($: EngineInterface, what: string, err: unknown) {
  try {
    const path = `${claudeDir}/mods-logs/effort-optimizer.log`
    const old = (await $.fs.exists(path)) ? String(await $.fs.read(path)) : ''
    const msg = err instanceof Error ? err.message : String(err)
    await $.fs.write(path, `${old.slice(-20_000)}${new Date(await $.clock.now()).toISOString()} ${what}: ${msg}\n`)
  } catch {
    // Nowhere left to report it.
  }
}

async function getBand($: EngineInterface): Promise<Band | null> {
  const { value } = await $.state.get(BAND)
  return value ?? null
}

async function setBand($: EngineInterface, b: Band | null) {
  await $.state.set(BAND, b)
}

// "Extra high", "x-high" and "xhigh" all read as xhigh.
function norm(s: string) {
  const t = s.toLowerCase().replace(/[^a-z]/g, '')
  if (t === 'extrahigh' || t === 'xhigh') return 'xhigh'
  return t
}

function asLevel(v: unknown): Level | '' {
  if (typeof v !== 'string') return ''
  const t = norm(v)
  return (LEVELS as readonly string[]).includes(t) ? (t as Level) : ''
}

function isEffortRow(r: ConfigRow) {
  if (!/effort/i.test(`${r.key} ${r.label}`)) return false
  if (r.kind !== 'choice') return false
  return (r.options ?? []).some(o => norm(o) === 'high')
}

async function findRow($: EngineInterface) {
  const rows = await $.config.list()
  return rows.find(isEffortRow) ?? null
}

// The level the chat runs at now: the last request's, else the setting's.
async function currentLevel($: EngineInterface): Promise<Level | ''> {
  if (seen) return seen
  try {
    const row = await findRow($)
    return row ? asLevel(row.value) : ''
  } catch {
    return ''
  }
}

// Sets the chat's effort setting, or, when no setting takes it, has this mod put the level on every request
// until the person moves the picker. No /effort command is run.
async function applyLevel($: EngineInterface, level: Level) {
  turnLevel = level
  let note = ''
  try {
    const row = await findRow($)
    const option = row?.options?.find(o => norm(o) === level)
    if (row && option && !row.isLocked) {
      const r = await $.config.set({ key: row.key, value: option })
      if (!r.deny) {
        await $.state.set(OVERRIDE, null)
        return ''
      }
      note = r.deny
    } else {
      note = row
        ? row.isLocked
          ? 'the effort setting is locked'
          : 'the effort setting has no such level'
        : 'no effort row in /config, so the mod sets the level on each request'
    }
  } catch (err) {
    note = err instanceof Error ? err.message : String(err)
  }
  await log($, 'set effort', note)
  hold = { level, base: lastEffort }
  await $.state.set(OVERRIDE, level)
  redraw($)
  return ''
}

// The person chose the level or the model themselves: let go of any level the mod holds and drop a pick
// still in flight and an open offer. Auto mode also stops judging prompts; suggest mode keeps offering.
async function yieldToPerson($: EngineInterface, why: string) {
  manual = mode === 'auto'
  gen += 1
  turnLevel = null
  hold = null
  held = null
  seen = ''
  await $.state.set(OVERRIDE, null).catch(() => undefined)
  await setBand($, null).catch(() => undefined)
  await log($, 'manual', why)
  redraw($)
}

function redraw($: EngineInterface) {
  try {
    $.ui.invalidate('ui.render')
  } catch {
    // The next state change redraws anyway.
  }
}

// Plain text: no em or en dashes, never the banned word, one short line.
function cleanWhy(raw: string) {
  const r = raw
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\bship(s|ped|ping)?\b/gi, 'publish')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'`\s]+|["'`\s.]+$/g, '')
  return r.slice(0, 90)
}

function lastAssistantText(messages: readonly SessionMessage[]) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]!
    if (m.role === 'assistant' && m.text.trim()) return m.text
  }
  return ''
}

// Ben's framework from the effort levels video: four questions, stop at the first yes.
function pickPrompt(text: string, lastReply: string, now: Level | '') {
  return `You pick the effort level an AI assistant (Claude) should use for one prompt. Effort sets how much time, reading and checking Claude spends, and how many decisions it makes alone. It is not how smart Claude is.

Ask these four questions in this order and stop at the first yes:

1. Will the person go back and forth with Claude on this, or is it a simple task? Then low.
   Examples: brainstorming options, quick rewrites (friendlier, shorter), sorting or tagging items, short summaries, rough first drafts or outlines, small tweaks to something already made, simple questions.
2. Would a hidden mistake cost money, a client, trust or a wrong decision? Then high.
   Examples: checking numbers across sources, open-ended analysis with no set path (why did churn go up), reviewing a contract for risk, fact-checking, going through long documents, verifying and testing work made at a lower level, building or fixing a skill.
3. Is the person handing off a long, hard and critical job and walking away, with no time to answer questions? All three must be true. Then xhigh.
   Examples: a full research report from a year of calls and tickets, reviewing a 50 page agreement before signing, an investor pitch deck as the best one shot. Answer max only when the prompt asks for the deepest possible work and says it is critical; otherwise xhigh.
4. Everything else is medium: everyday writing, repurposing content, meeting summaries with decisions and next steps, standard reports in a set format, quick research before a call. If you are not sure, medium.

A task being long does not make it high. Rule-following work stays low or medium.
A prompt that has Claude change code, files, data or a database, or run a job of many steps, is never low.
If the prompt only approves, answers a question, or says to go on with earlier work (yes, go, ok, do it, option 2), judge the work it starts: read Claude's last reply to see what that work is.

The person's own level for this chat: ${now || 'unknown'}

Claude's last reply (first 1200 characters, for context):
<reply>
${lastReply || '(none, this is the first prompt)'}
</reply>

The new prompt:
<prompt>
${text}
</prompt>

Reply with JSON only: {"level": "low|medium|high|xhigh|max", "why": "the reason in under 12 plain words"}`
}

function parsePick(text: string): Pick | null {
  const m = /\{[\s\S]*\}/.exec(text)
  if (!m) return null
  try {
    const j = JSON.parse(m[0]) as { level?: unknown; why?: unknown }
    const level = asLevel(j.level)
    if (!level) return null
    return { level, why: cleanWhy(typeof j.why === 'string' ? j.why : '') }
  } catch {
    return null
  }
}

async function pick($: EngineInterface, text: string, now: Level | ''): Promise<Pick | null> {
  // "ok", "go ahead": nothing to judge, so no model call and the level stays.
  if (isShortReply(text)) {
    await log($, 'pick', 'short reply, no judge call')
    return null
  }
  const p = await judge($, text, now)
  if (!p) return null
  // Near the usage limit the pick is capped at medium.
  let used: number | null = null
  try {
    used = highestUsage((await $.session.usage({ breakdown: 'summary' })).rateLimits)
  } catch {
    // Usage unknown: no cap.
  }
  const c = capLevel(p.level, used)
  if (!c.capped) return p
  await log($, 'pick', `${p.level} capped to ${c.level}, usage ${used}%`)
  return { level: c.level, why: 'usage is near the limit' }
}

async function judge($: EngineInterface, text: string, now: Level | ''): Promise<Pick | null> {
  const messages = await $.session.messages()
  const lastReply = lastAssistantText(messages).slice(0, 1200)
  const r = await $.model.complete({
    model: 'haiku',
    prompt: pickPrompt(text.slice(0, 4000), lastReply, now),
    maxTokens: 120,
    effort: 'low',
    timeoutMs: 20_000,
  })
  if (!r.isAnswered) throw new Error(`pick failed: ${r.reason}`)
  return parsePick(r.text)
}

async function hideLater($: EngineInterface, id: number) {
  await $.clock.sleep(APPLIED_MS)
  const b = await getBand($)
  if (b && b.id === id && b.phase === 'applied') await setBand($, null)
}

async function showApplied($: EngineInterface, p: Pick, from: Level | '', note: string) {
  const id = nextId++
  await setBand($, { phase: 'applied', id, level: p.level, from, why: p.why, note })
  void hideLater($, id).catch(err => log($, 'hide', err))
}

// Suggest mode: pick before the prompt goes in and, when the level differs, hold the prompt until the person answers.
async function suggest($: EngineInterface, text: string, mine: number) {
  const now = await currentLevel($)
  try {
    await $.ui.status('checking effort…')
  } catch {
    // The status line is a nicety.
  }
  let p: Pick | null = null
  try {
    p = await pick($, text, now)
  } finally {
    try {
      await $.ui.status(undefined)
    } catch {
      // Nothing to clear.
    }
  }
  if (!p || mine !== gen || p.level === now) return
  const go = `Switch to ${NAMES[p.level]}`
  const auto = 'Switch, and auto-adjust from now'
  const keep = now ? `Keep ${NAMES[now]}` : 'Keep it as it is'
  let answer = ''
  try {
    answer = await $.ui.ask(`This looks like a ${NAMES[p.level]} effort task${p.why ? `: ${p.why}` : ''}. Switch before Claude starts?`, {
      options: [go, auto, keep],
      header: 'Effort',
    })
  } catch {
    // A dismissed dialog keeps the level and sends the prompt.
    return
  }
  if (answer !== go && answer !== auto) return
  if (answer === auto) {
    if (await saveMode($, 'auto')) await applyMode($, 'auto')
    else await $.ui.toast(NOT_SAVED)
  }
  const note = await applyLevel($, p.level)
  await showApplied($, p, now, note)
}

// Auto mode: pick before the prompt goes in, so the first request already runs at the right level.
async function autoAdjust($: EngineInterface, text: string, mine: number) {
  const now = await currentLevel($)
  try {
    await $.ui.status('picking effort…')
  } catch {
    // The status line is a nicety.
  }
  try {
    const p = await pick($, text, now)
    if (!p || mine !== gen) return
    if (p.level === now) {
      turnLevel = p.level
      return
    }
    const note = await applyLevel($, p.level)
    await showApplied($, p, now, note)
  } finally {
    try {
      await $.ui.status(undefined)
    } catch {
      // Nothing to clear.
    }
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    home = await findHome($)
    await findClaudeDir($, home)
    await $.command.register({
      name: 'effort-optimizer',
      description: 'Effort Optimizer. auto: set effort by itself. suggest: offer a switch. off or on',
      argumentHint: '[auto|suggest|off|on]',
    })
    await readSwitch($).catch(() => undefined)
    $.clock.every(3000, () => {
      void readSwitch($).catch(() => undefined)
    })
    void (async () => {
      const rows = await $.config.list()
      const row = rows.find(isEffortRow) ?? null
      rowKey = row?.key ?? ''
      // No row is normal in current apps: effort is not a /config setting there.
      // The mod then sets the level on each request. The keys help a bug report.
      const keys = rows.map(r => r.key).slice(0, 60).join(', ')
      await log(
        $,
        'effort row',
        row
          ? `${row.key} = ${String(row.value)} [${(row.options ?? []).join(', ')}]${row.isLocked ? ' locked' : ''}`
          : `none in /config (normal), the mod sets the level on each request. Mode: ${mode}. /config keys: ${keys || 'none'}`,
      )
    })().catch(err => log($, 'find row', err))
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (off || !enabled) return next(e)
    if (e.origin.kind !== 'composer' && e.origin.kind !== 'bridge') return next(e)
    const text = e.text.trim()
    if (!text || text.startsWith('/')) return next(e)
    gen += 1
    turnLevel = null
    // The person set the level by hand: nothing to pick, nothing to offer.
    if (manual) return next(e)
    // Auto mode judges every prompt on its own. The level it picked for the last prompt
    // never carries over: each prompt starts from the person's own picker level, and a
    // failed pick leaves that level alone. (0.1.0 kept the old pick, so one Low stuck.)
    if (mode === 'auto' && hold) {
      hold = null
      seen = ''
      await $.state.set(OVERRIDE, null).catch(() => undefined)
      redraw($)
    }
    const mine = gen
    // A new prompt makes an unanswered offer stale.
    const b = await getBand($).catch(() => null)
    if (b?.phase === 'offer') await setBand($, null).catch(() => undefined)
    // The pick waits for the turn's first request, which carries the level the chat really runs at.
    held = { text, mine }
    return next(e)
  }).catch(($, e, next) => next(e))

  // Every main-chat request: note its level, and put the chosen one on it when the setting could not be changed.
  on('turn.step', async function* ($, e, next) {
    if (off || e.agentId !== undefined || typeof e.effort !== 'string') return yield* next(e)
    lastEffort = e.effort
    // A hand-set level or model stands: the request goes as the person left it.
    if (manual) return yield* next(e)
    // The picker moved (by hand, or /effort landed): the mod lets go.
    if (hold && e.effort !== hold.base) { hold = null; turnLevel = null }
    let value: Level | null = enabled && hold ? hold.level : null
    if (!hold && (await $.state.get(OVERRIDE)).value) {
      await $.state.set(OVERRIDE, null)
      redraw($)
    }
    // What the chat runs at now: the level the mod holds, else the picker's.
    seen = value ?? (asLevel(e.effort) || seen)
    if (held && e.index === 0 && enabled) {
      const h = held
      held = null
      if (mode === 'auto') await autoAdjust($, h.text, h.mine).catch(err => log($, 'auto', err))
      else await suggest($, h.text, h.mine).catch(err => log($, 'suggest', err))
      value = enabled && hold ? hold.level : null
    }
    const want = turnLevel ?? (enabled ? (value ?? null) : null)
    if (!want || want === e.effort) return yield* next(e)
    void log($, 'request', `${e.effort} -> ${want}`)
    return yield* next({ ...e, effort: want })
  })

  // /effort and /model are the person's own say. Typed with or without a value, they pause the mod.
  for (const command of ['effort', 'model']) {
    on('command.run', { command }, async ($, e, next) => {
      if (!off && enabled) await yieldToPerson($, `/${command} ${e.args}`.trim()).catch(() => undefined)
      return next(e)
    }).catch(($, e, next) => next(e))
  }

  // The same for the effort row in /config, when the app has one. The mod's own writes come from a plugin.
  on('config.set', async ($, e, next) => {
    if (!off && enabled && e.origin.kind !== 'plugin' && rowKey && e.key === rowKey) {
      await yieldToPerson($, `/config ${e.key} = ${String(e.value)}`).catch(() => undefined)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'effort-optimizer' }, async ($, e) => {
    if (off) return { text: 'Effort Optimizer is off. Turn it on with /mods.' }
    const arg = e.args.trim().toLowerCase()
    if (arg === 'auto' || arg === 'suggest' || arg === 'off' || arg === 'on') {
      // "on" keeps the mode in use; from off it brings back the last one.
      const last = await $.store.get('last')
      const next: Choice = arg !== 'on' ? arg : enabled ? mode : isMode(last) ? last : 'suggest'
      if (!(await saveMode($, next))) return { text: NOT_SAVED }
      await applyMode($, next)
      // Asking for a mode hands the picking back, also when it is the one already set.
      if (next !== 'off') manual = false
      if (arg === 'off') return { text: 'Effort Optimizer is off. Type /effort-optimizer on to turn it back on.' }
      if (arg === 'on') return { text: `Effort Optimizer is on (${mode}).` }
      return {
        text:
          arg === 'auto'
            ? 'Effort Optimizer: auto. Every prompt now gets the effort level it needs, set by itself.'
            : 'Effort Optimizer: suggest. When a prompt needs another level, a Switch button shows above the prompt.',
      }
    }
    const now = await currentLevel($)
    const { value } = await $.state.get(OVERRIDE)
    return {
      text: [
        `Effort Optimizer is ${enabled ? 'on' : 'off'}, mode: ${mode}.`,
        ...(manual && enabled ? ['Paused: you set the effort or model yourself. /effort-optimizer on picks levels again.'] : []),
        `This chat runs at: ${now ? NAMES[now] : 'unknown yet'}${value ? ` (held by the mod: ${NAMES[value]})` : ''}.`,
        `Effort setting: ${rowKey || 'not found, the mod sets the level on each request'}.`,
        'Type /effort-optimizer auto, suggest, off or on.',
      ].join('\n'),
    }
  })

  on('ui.press', { plugin: 'effort-optimizer', element: 'switch' }, async ($, e) => {
    const b = await getBand($)
    if (!b || b.phase !== 'offer') return { element: e.element }
    try {
      const note = await applyLevel($, b.level)
      await showApplied($, { level: b.level, why: b.why }, b.from, note)
    } catch (err) {
      await log($, 'switch', err)
      await setBand($, { ...b, note: `Could not switch: ${(err instanceof Error ? err.message : String(err)).slice(0, 100)}` })
    }
    return { element: e.element }
  })

  on('ui.press', { plugin: 'effort-optimizer', element: 'auto' }, async ($, e) => {
    const b = await getBand($)
    if (!(await saveMode($, 'auto'))) {
      if (b) await setBand($, { ...b, note: NOT_SAVED })
      return { element: e.element }
    }
    await applyMode($, 'auto')
    manual = false
    if (b?.phase === 'offer') {
      const note = await applyLevel($, b.level).catch(err => String(err))
      await showApplied($, { level: b.level, why: 'Auto-adjust is on for every prompt' }, b.from, note)
    }
    return { element: e.element }
  })

  on('ui.press', { plugin: 'effort-optimizer', element: 'info' }, async ($, e) => {
    const b = await getBand($)
    if (b) await setBand($, { ...b, phase: 'info' })
    return { element: e.element }
  })

  on('ui.press', { plugin: 'effort-optimizer', element: 'info-close' }, async ($, e) => {
    await setBand($, null)
    return { element: e.element }
  })

  on('ui.press', { plugin: 'effort-optimizer', element: 'skip' }, async ($, e) => {
    await setBand($, null)
    return { element: e.element }
  })

  // The app's model menu belongs to the app: it refuses a chat that changes its own effort.
  // So the footer slot beside it names the level the mod really sends.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    if (off || hidden || !enabled) return next(e)
    const { value } = await $.state.get(OVERRIDE)
    if (!value) return next(e)
    const label = `Effort ${SHORT[value]}`
    if (e.surface === 'desktop' || e.surface === 'vscode') {
      const { Text } = $.ui.resolve(e)
      return <Text color="#d97757">{label}</Text>
    }
    return next({ ...e, props: { ...e.props, modes: [...e.props.modes, label] } })
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (off || hidden || !enabled || e.props.hasSurvey) return next(e)
    const b = await getBand($)
    if (!b) return next(e)
    const rest = await next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const noop = () => undefined

    if (b.phase === 'applied') {
      return (
        <Box flexDirection="column">
          {rest}
          <Box flexDirection="row" gap={1}>
            <Text wrap="truncate-end">
              <Text color={GOOD}>✓</Text>
              <Text> Effort set to </Text>
              <Text bold>{NAMES[b.level]}</Text>
              {b.from ? <Text dimColor> (was {NAMES[b.from]})</Text> : null}
              {b.why ? <Text dimColor> · {b.why}</Text> : null}
            </Text>
            <Button key="info" label="ⓘ Learn more" variant="secondary" onPress={noop} />
          </Box>
        </Box>
      )
    }

    if (b.phase === 'info') {
      const was = b.from ? NAMES[b.from] : 'your old level'
      return (
        <Box flexDirection="column">
          {rest}
          <Box flexDirection="column">
            <Text>
              <Text color={ACCENT}>ⓘ</Text>
              <Text bold> Claude now works at {NAMES[b.level]} effort</Text>
            </Text>
            <Text dimColor>The mod sets the level on each message before it leaves your computer.</Text>
            <Text dimColor>The effort menu next to the model name still shows {was}. Only you can move that menu: the app does not let a chat change its own menu.</Text>
            <Text dimColor>To check the real level, look for the orange "Effort {SHORT[b.level]}" label at the bottom, or type /effort-optimizer.</Text>
            <Text dimColor>If you move the menu yourself, the mod follows the menu again.</Text>
            <Box flexDirection="row" gap={1}>
              <Button key="info-close" label="Got it" role="dismiss" onPress={noop} />
            </Box>
          </Box>
        </Box>
      )
    }

    return (
      <Box flexDirection="column">
        {rest}
        <Box flexDirection="column">
          <Text>
            <Text color={ACCENT}>●</Text>
            <Text bold> This looks like a {NAMES[b.level]} effort task</Text>
            {b.from ? <Text dimColor> (you are on {NAMES[b.from]})</Text> : null}
          </Text>
          {b.why ? <Text dimColor>{b.why}</Text> : null}
          <Box flexDirection="row" gap={1}>
            <Button key="switch" label={`Switch to ${NAMES[b.level]}`} variant="primary" onPress={noop} />
            <Button key="auto" label="Auto-adjust every prompt" variant="secondary" onPress={noop} />
            <Button key="skip" label="Skip" role="dismiss" onPress={noop} />
          </Box>
          {b.note ? <Text color={BAD}>{b.note}</Text> : null}
        </Box>
      </Box>
    )
  })
}
