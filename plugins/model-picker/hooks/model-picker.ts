/**
 * model-picker: Claude Mod
 *
 * Picks the model each subagent runs on. Haiku reads the task and answers in
 * JSON: a tier (fast, balanced or deep), its confidence in that tier from 0
 * to 1, an effort score and a risk score.
 *
 * This copy is BenAI's, from davila7/claude-code-templates (MIT). The
 * original asked TypeSafe's Jev; this one asks Haiku through `$.model.complete`
 * and makes no other network call. What it changes is listed in README.md
 * under "Changes in this copy". In short:
 *
 *   - the judge is Haiku, and its JSON confidence feeds the downgrade bar, so
 *     an easy task can move down from Opus when Haiku is sure enough;
 *   - the tiers are full ids, the deep one `claude-opus-5-5`;
 *   - main-chat effort routing is off by default, and it leaves effort alone
 *     while Stably's `~/.claude/mods-logs/.stably-<session id>` file says active;
 *   - the main chat's model is never changed: a model change mid-chat throws
 *     the whole prompt cache away;
 *   - the /mods switch (switches.json) turns every hook into `next(e)`;
 *   - every subagent pick adds one line to `~/.claude/mods-logs/savings.jsonl`
 *     when the subagent's run ends: the model it ran on, the one it replaced
 *     and what the run would have cost on each, at list price.
 *
 * Every failure path is fail-open: a judge call that errors, runs past its
 * time limit or answers something unreadable leaves the request exactly as
 * the engine built it.
 */
import type { EngineInterface, Register } from 'claude-code'
import {
  JUDGE_MODEL,
  JUDGE_MODEL_ID,
  JUDGE_SYSTEM,
  PRICE_DATE,
  canonicalModel,
  describeDecision,
  describeSetup,
  describeStatus,
  judgePrompt,
  pendingDecisions,
  readJudgement,
  route,
  runCost,
  sumUsage,
  totalTokens,
  usd,
  bareCommand,
} from './policy.ts'
import type { Decision, Effort, JudgeState, PolicyConfig, StepUsage } from './policy.ts'
import { rankOf, TIER_ORDER } from './policy.ts'
import { addCard, closePane, family, openPane, registerPane, resetPane, setBusy, setCard, setOff, setSwitchHidden } from './pane.tsx'
import type { Outcome } from '../types'
import { b64, isWin, ps, PS_APPEND, removeFile } from './windows.ts'

const NAME = 'model-picker'
const TITLE = 'Model Picker'

// Module variables reset on a reload.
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
let session = ''
let started: Promise<void> | null = null

// Three modes for the subagent model, kept for every chat (/model-picker suggest | auto | off, or the /mods pane):
// suggest offers the model Haiku picked and asks before a subagent moves, auto sets it with no question (what the
// mod did before modes existed, so the default), off leaves the model alone and makes no judge call.
// Main chat effort routing is its own option (routeMainEffort) and is not touched by the mode.
export type Mode = 'suggest' | 'auto' | 'off'
export const MODES: readonly Mode[] = ['suggest', 'auto', 'off']
const DEFAULT_MODE: Mode = 'auto'
let mode: Mode = DEFAULT_MODE
const MODE_ABOUT: Record<Mode, string> = {
  suggest: 'suggest: Haiku picks a model for each subagent, and you are asked before one moves.',
  auto: 'auto: Haiku picks a model for each subagent and it is set with no question.',
  off: 'off: subagents keep the model they would have had. Nothing is judged or asked.',
}
const MODE_HELP = 'Change it with /model-picker suggest, auto or off.'
const modeLine = () => `Mode: ${mode}. ${MODE_ABOUT[mode]} ${MODE_HELP}`

const isMode = (v: unknown): v is Mode => (MODES as readonly unknown[]).includes(v)
// The mode is shared with the /mods pane through this key of switches.json.
const MODE_KEY = `${NAME}:mode`
const NOT_SAVED = 'Not saved: switches.json is not valid JSON. Fix or delete it, then try again.'

const switchesPath = ($: EngineInterface) => `${claudeDirOf($)}/mods/switches.json`

// The shared settings: {} when the file is not there. Throws when it cannot be read or is not a JSON object.
async function parseSwitches($: EngineInterface): Promise<Record<string, unknown>> {
  const path = switchesPath($)
  if (!(await $.fs.exists(path))) return {}
  const json = JSON.parse(String(await $.fs.read(path))) as unknown
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('not a JSON object')
  return json as Record<string, unknown>
}

// Read the file again right before writing and change only our own keys. false, and nothing written,
// when the file cannot be read or is not a JSON object.
async function writeSwitches($: EngineInterface, change: (json: Record<string, unknown>) => void): Promise<boolean> {
  const json = await parseSwitches($).catch(() => null)
  if (!json) return false
  change(json)
  await $.fs.write(switchesPath($), `${JSON.stringify(json, null, 2)}\n`)
  return true
}

// Follow the shared mode. Before 0.8.0 the mode was kept in the mod's store: it is copied to the file
// once, and dropped from the store only when a later read shows it there, so a lost write is retried.
async function syncMode($: EngineInterface, json: Record<string, unknown>) {
  const shared = json[MODE_KEY]
  const saved = await $.store.get('mode').catch(() => undefined)
  if (shared !== undefined) {
    mode = isMode(shared) ? shared : DEFAULT_MODE
    if (saved !== undefined) await $.store.delete('mode')
    return
  }
  mode = isMode(saved) ? saved : DEFAULT_MODE
  if (isMode(saved))
    await writeSwitches($, j => {
      j[MODE_KEY] ??= saved
    })
}

// One question at a time: spawns that run side by side must not stack dialogs.
let askLine: Promise<unknown> = Promise.resolve()
function inLine<T>(job: () => Promise<T>): Promise<T> {
  const run = askLine.then(job, job)
  askLine = run.catch(() => undefined)
  return run
}

// The /mods switchboard: "model-picker": false turns the mod off in every chat, and
// "model-picker:hidden": true keeps the pane shut until it is asked for. "model-picker:mode" is followed too.
let off = false
let hidden = false
let switchError = ''

async function readSwitch($: EngineInterface) {
  let now = off
  let nowHidden = hidden
  try {
    const json = await parseSwitches($)
    // A failure here must not stop the switch below from being read.
    await syncMode($, json).catch(err => log($, `mode not synced: ${String(err)}`))
    now = json[NAME] === false
    nowHidden = json[`${NAME}:hidden`] === true
    switchError = ''
  } catch (err) {
    // A broken file changes nothing. Logged once, not every 3 seconds.
    const said = err instanceof Error ? err.message : String(err)
    if (said !== switchError) void log($, `switches.json not read, nothing changed: ${said}`)
    switchError = said
  }
  if (nowHidden !== hidden) {
    hidden = nowHidden
    setSwitchHidden(hidden)
    if (hidden) await closePane($)
  }
  const flipped = now !== off
  off = now
  if (flipped) {
    await setOff($, now)
    if (now) await closePane($)
  }
}

// Open in /mods writes an empty file named for this mod and this chat: open the pane, remove the file.
async function checkOpen($: EngineInterface) {
  if (!session || !home) return
  const path = `${claudeDir}/mods/.open-${NAME}-${session}`
  if (!(await $.fs.exists(path).catch(() => false))) return
  await removeFile($, path)
  if (!off) await openPane($, true)
}

// Stably's marker can stay on disk as {"active":false} when its rm fails, so
// only `active: true` counts. A missing, unreadable or bad file is Stably off.
async function stablyActive($: EngineInterface) {
  try {
    const path = `${claudeDir}/mods-logs/.stably-${session}`
    if (!(await $.fs.exists(path))) return false
    const json = JSON.parse(String(await $.fs.read(path))) as Record<string, unknown>
    return json.active === true
  } catch {
    return false
  }
}

const logPath = () => `${claudeDir}/mods-logs/${NAME}.log`
const ledgerPath = () => `${claudeDir}/mods-logs/savings.jsonl`
const detailDir = () => `${claudeDir}/mods-logs/${NAME}`

// Why the shell append stopped working, once it has; 'told' once the log says so.
let fellBack = ''

// $.fs has no append, and a read-then-write can drop another mod's line, so the
// shell appends. If the host will not run it, a read-then-write still writes.
async function append($: EngineInterface, path: string, line: string) {
  const text = line.endsWith('\n') ? line : `${line}\n`
  try {
    // Once the shell append has failed, do not wait on it again.
    if (fellBack) throw new Error(fellBack)
    // Windows has no /bin/sh: PowerShell appends, the text sent as base64.
    const r = (await isWin($))
      ? await ps($, PS_APPEND, { MODS_PATH: path }, { stdin: b64(text), timeoutMs: 10_000 })
      : await $.process.run(['/bin/sh', '-c', 'mkdir -p "$(dirname "$1")" && cat >> "$1"', 'sh', path], {
          stdin: text,
          timeoutMs: 5000,
        })
    if (r.exitCode === 0) return
    throw new Error(`exit ${r.exitCode}: ${r.stderr.slice(0, 200)}`)
  } catch (err) {
    if (!fellBack) fellBack = `shell append failed, using read and write: ${err instanceof Error ? err.message : String(err)}`
    const old = (await $.fs.exists(path)) ? String(await $.fs.read(path)) : ''
    await $.fs.write(path, old + text)
  }
}

async function log($: EngineInterface, line: string) {
  try {
    if (fellBack && fellBack !== 'told') {
      const why = fellBack
      fellBack = 'told'
      line = `${why}\n${line}`
    }
    await append($, logPath(), `${new Date(await $.clock.now()).toISOString()} ${line}`)
  } catch {
    // Nowhere left to report it.
  }
}

/** Home, session id, the first read of switches.json and the switch timer, whichever hook runs first. */
async function ready($: EngineInterface) {
  // One promise: a hook that runs beside the first one waits for the mode too.
  await (started ??= start($))
  if (!session) session = await $.session.id().catch(() => '')
}

async function start($: EngineInterface) {
  home = await findHome($)
  await findClaudeDir($, home)
  session = await $.session.id().catch(() => '')
  await readSwitch($).catch(() => undefined)
  $.clock.every(3000, () => {
    void readSwitch($)
      .then(() => checkOpen($))
      .catch(err => log($, `switch poll: ${String(err)}`))
  })
}

/** A pick waiting for its subagent's run to end, to be priced and logged. */
type Pick = {
  toolUseId: string | null
  subagentType: string
  description: string
  replaced: string
  model: string
  changed: boolean
  reason: string
  decision: string
  router: string
  helper: { model: string; in: number; out: number | null } | null
  steps: StepUsage[]
  /** The pane's card for this subagent. */
  cardId: string | null
}


// Set once by register from the plugin's options.
type Config = {
  timeoutMs: number
  routeSubagentModel: boolean
  routeMainEffort: boolean
  logDecisions: boolean
  policy: PolicyConfig
}
let cfg: Config

/**
 * How long a judge call may take. Haiku answered in 1.2 to 1.3 s in the live
 * test; the old 800 ms budget was sized for Jev and would end every call.
 */
const DEFAULT_TIMEOUT_MS = 8000

// The judge's JSON is about 60 tokens; this leaves room for a stray sentence.
const JUDGE_MAX_TOKENS = 200

// The setup line is written once, at the first judge call.
let announced = false

/**
 * Asks Haiku which tier a task needs. Returns the decision (null when none
 * came back or it could not be read) and what the judge call used.
 */
async function classify(
  $: EngineInterface,
  state: JudgeState,
): Promise<{ decision: Decision | null; helper: Pick['helper']; router: string; ms: number; text: string }> {
  if (!announced) {
    announced = true
    const setup = describeSetup(
      { subagentModel: cfg.routeSubagentModel, mainEffort: cfg.routeMainEffort, mainModel: false },
      cfg.timeoutMs,
    )
    await log($, setup)
    if (cfg.logDecisions) $.ui.log(`[${NAME}] ${setup}`)
  }
  const startedAt = await $.clock.now()
  let decision: Decision | null = null
  let helper: Pick['helper'] = null
  let text = ''
  try {
    const result = await $.model.complete({
      model: JUDGE_MODEL,
      system: JUDGE_SYSTEM,
      prompt: judgePrompt(state),
      maxTokens: JUDGE_MAX_TOKENS,
      effort: 'low',
      timeoutMs: cfg.timeoutMs,
    })
    // No usd here: Savings Proof reads a helper's usd as a billed amount, and
    // this is list price. It prices the helper itself from the model id.
    const used = result.usage
    if (used) {
      helper = {
        model: JUDGE_MODEL_ID,
        in: used.input_tokens + used.cache_read_input_tokens + used.cache_creation_input_tokens,
        out: used.output_tokens,
      }
    }
    if (result.isAnswered) {
      text = result.text
      decision = readJudgement(result.text)
      if (!decision) await log($, `judge answer unreadable, model kept: ${JSON.stringify(result.text.slice(0, 200))}`)
    } else {
      const why = result.reason === 'api-error' ? `api-error ${result.status ?? ''}`.trim() : result.reason
      await log($, `judge gave no answer (${why}), model kept`)
    }
  } catch (error) {
    await log($, `judge call refused, model kept: ${String(error)}`)
  }
  const ms = (await $.clock.now()) - startedAt
  return { decision, helper, router: 'haiku', ms, text }
}

// Said once per hook, so the log shows which hooks fire in this app.
const heard = new Set<string>()
async function first($: EngineInterface, hook: string, where: string) {
  if (heard.has(hook)) return
  heard.add(hook)
  await log($, `first ${hook} (${where})`)
}

// Main-loop effort, only when routeMainEffort is on.
let pending = pendingDecisions()
let appliedTurnId: string | undefined
let applied: { effort?: Effort } | null = null
let lastMainCacheRead: number | null = null
let effortChange: { turnId: string; before: number | null; to: Effort } | null = null

// Subagent picks, by agentId, until the run ends.
const picks = new Map<string, Pick>()
// Every routed subagent's card, by agentId, so the card ends with the run, ledger line or not.
const cardOf = new Map<string, string>()
const recent: string[] = []
let sessionSaved = 0
let sessionPicks = 0

async function writeLedger(
  $: EngineInterface,
  agentId: string,
  pick: Pick,
  turnUsage: (StepUsage & { model: string }) | null,
) {
  const usage = pick.steps.length > 0 ? sumUsage(pick.steps) : turnUsage
  const tokens = usage ? totalTokens(usage) : 0
  const costBefore = runCost(pick.replaced, pick.steps, turnUsage)
  const costAfter = runCost(pick.model, pick.steps, turnUsage)
  const saved = costBefore !== null && costAfter !== null ? costBefore - costAfter : null
  const now = new Date(await $.clock.now()).toISOString()
  const stamp = now.replace(/[:]/g, '').replace('T', '-').slice(0, 17)
  const detail = `${detailDir()}/${stamp}-${agentId.slice(0, 8)}.md`
  const replaced = canonicalModel(pick.replaced)
  const model = canonicalModel(pick.model)
  const money = (v: number | null) => (v === null ? 'unknown' : `$${usd(v).toFixed(6)}`)

  const line = {
    ts: now,
    session,
    tool_use_id: pick.toolUseId,
    mod: NAME,
    action: pick.changed
      ? `${pick.subagentType} subagent on ${model}, not ${replaced}${saved === null ? '' : `, ~$${usd(saved).toFixed(4)} ${saved >= 0 ? 'less' : 'more'}`}`
      : `${pick.subagentType} subagent kept ${replaced}`,
    // A model swap saves dollars, not tokens: the run read the same tokens
    // either way. The dollar difference is in cost_usd.
    before: tokens,
    after: tokens,
    helper: pick.helper,
    measured: 'estimated',
    detail,
    model,
    replaced,
    changed: pick.changed,
    answered_by: turnUsage?.model ?? null,
    cost_usd: {
      before: costBefore === null ? null : usd(costBefore),
      after: costAfter === null ? null : usd(costAfter),
      saved: saved === null ? null : usd(saved),
    },
    router: pick.router,
  }
  await append($, ledgerPath(), JSON.stringify(line))

  sessionPicks += 1
  if (saved !== null) sessionSaved += saved
  recent.push(`${pick.subagentType}: ${pick.changed ? `${replaced} -> ${model}` : `kept ${replaced}`}, saved ${money(saved)}`)

  const body = [
    `# ${TITLE}: ${pick.subagentType} subagent`,
    '',
    `- Time: ${now}`,
    `- Task: ${pick.description || 'no description'}`,
    `- Decision (${pick.router}): ${pick.decision}`,
    `- Policy: ${pick.reason}`,
    `- Model before: ${replaced}. Model after: ${model}. Changed: ${pick.changed ? 'yes' : 'no'}.`,
    `- Model the API reported: ${turnUsage?.model ?? 'unknown'}`,
    `- Requests seen by turn.step: ${pick.steps.length}${pick.steps.length === 0 ? ' (priced from the run total, short-prompt rate)' : ''}`,
    usage
      ? `- Tokens: ${usage.input_tokens} in, ${usage.output_tokens} out, ${usage.cache_read_input_tokens} cache read, ${usage.cache_creation_input_tokens} cache write`
      : '- Tokens: none reported',
    `- Cost on ${replaced}: ${money(costBefore)}. Cost on ${model}: ${money(costAfter)}. Difference: ${money(saved)}.`,
    `- Prices: list price per million tokens, cached ${PRICE_DATE}. Cache writes at the 5-minute rate.`,
    '- Estimate: the same tokens priced on both models. A different model may use a different number of tokens.',
    '',
  ].join('\n')
  await append($, detail, body)
  await log($, `ledger: ${line.action}`)
  if (pick.cardId) {
    await setCard($, pick.cardId, {
      phase: 'done',
      costBefore: line.cost_usd.before,
      costAfter: line.cost_usd.after,
      saved: line.cost_usd.saved,
      detail,
    }).catch(() => undefined)
  }
}

const BAR_NAME = (m: string) => family(canonicalModel(m))

/** The card's sentence: why the subagent moved or stayed, in plain words. */
export function explain(
  decision: Decision | null,
  current: string,
  model: string | null,
  policy: PolicyConfig,
): { outcome: Outcome; why: string } {
  if (!decision) return { outcome: 'no-answer', why: `Haiku gave no answer, so it kept ${BAR_NAME(current)}.` }
  const c = decision.confidence
  const sure = c === null ? 'no confidence given' : `confidence ${c.toFixed(2)}`
  if (decision.risky !== null && decision.risky > 0.7) {
    return model
      ? { outcome: 'forced', why: `Haiku saw risk (${decision.risky.toFixed(2)}), so it went to ${BAR_NAME(model)}.` }
      : { outcome: 'agreed', why: `Haiku saw risk, and ${BAR_NAME(current)} is already the top model.` }
  }
  if (model) return { outcome: 'moved', why: `Moved to ${BAR_NAME(model)}: ${sure}, over the bar.` }
  const wanted = TIER_ORDER.indexOf(decision.tier)
  const have = rankOf(current, policy.tiers)
  if (have === null || have === wanted || policy.tiers[decision.tier] === current) {
    return { outcome: 'agreed', why: `Kept ${BAR_NAME(current)}: Haiku agrees it fits (${sure}).` }
  }
  const down = wanted < have
  const bar = down ? policy.minDowngradeConfidence : policy.minUpgradeConfidence
  return {
    outcome: 'under-bar',
    why:
      c === null
        ? `Kept ${BAR_NAME(current)}: Haiku wanted ${BAR_NAME(policy.tiers[decision.tier])} but gave no confidence.`
        : `Kept ${BAR_NAME(current)}: confidence ${c.toFixed(2)} under the ${bar} bar${down ? '' : ' to move up'}.`,
  }
}

export const register: Register = (on, options) => {
  const number = (key: string, fallback: number) =>
    typeof options[key] === 'number' ? (options[key] as number) : fallback
  const flag = (key: string, fallback: boolean) =>
    typeof options[key] === 'boolean' ? (options[key] as boolean) : fallback
  const named = (key: string, fallback: string) =>
    typeof options[key] === 'string' && options[key] ? (options[key] as string) : fallback

  cfg = {
    timeoutMs: number('timeoutMs', DEFAULT_TIMEOUT_MS),
    routeSubagentModel: flag('routeSubagentModel', true),
    // Off by default: a mid-chat effort change can throw the message cache away.
    routeMainEffort: flag('routeMainEffort', false),
    logDecisions: flag('logDecisions', true),
    policy: {
      tiers: {
        fast: named('fastModel', 'claude-haiku-5-5'),
        balanced: named('balancedModel', 'claude-sonnet-5-5'),
        deep: named('deepModel', 'claude-opus-5-5'),
      },
      minUpgradeConfidence: number('minUpgradeConfidence', 0.3),
      minDowngradeConfidence: number('minDowngradeConfidence', 0.6),
    },
  }
  const { routeSubagentModel, routeMainEffort, logDecisions, policy } = cfg

  // A load starts clean: a reload must not keep the last load's state or picks.
  fellBack = ''
  home = ''
  claudeDir = ''
  session = ''
  started = null
  mode = DEFAULT_MODE
  askLine = Promise.resolve()
  off = false
  hidden = false
  switchError = ''
  announced = false
  heard.clear()
  pending = pendingDecisions()
  appliedTurnId = undefined
  applied = null
  lastMainCacheRead = null
  effortChange = null
  picks.clear()
  cardOf.clear()
  resetPane()
  recent.length = 0
  sessionSaved = 0
  sessionPicks = 0

  registerPane(on)

  on('session.start', async ($, e, next) => {
    await ready($)
    await $.command.register({
      name: NAME,
      description: 'Model Picker: Haiku picks each subagent model. Shows what it picked and the saving. pane: open the pane. suggest: ask before a subagent moves. auto: set it with no question. off: leave the model alone.',
      argumentHint: '[pane | suggest | auto | off]',
    })
    return next(e)
  })

  on('command.run', { command: NAME }, async ($, e) => {
    await ready($)
    if (off) return { text: `${TITLE} is off. Turn it on with /mods.` }
    // Only the exact word sets a mode. "on" brings it back from off to the default.
    const word = e.args.trim().toLowerCase()
    if (word === 'suggest' || word === 'auto' || word === 'off' || word === 'on') {
      const next: Mode = word === 'on' ? (mode === 'off' ? DEFAULT_MODE : mode) : word
      const isSaved = await writeSwitches($, json => {
        json[MODE_KEY] = next
      })
      if (!isSaved) return { text: NOT_SAVED }
      mode = next
      return { text: `${TITLE}: ${MODE_ABOUT[next]}` }
    }
    if (word === 'mode') return { text: `${TITLE}: ${modeLine()}` }
    await openPane($, true)
    if (word === 'pane') {
      return { text: `${TITLE}: pane open. Mode: ${mode}. This chat: ${sessionPicks} picks logged, about $${usd(sessionSaved).toFixed(4)} saved.` }
    }
    const lines = [
      `${TITLE} is on.`,
      `Judge: ${JUDGE_MODEL_ID} (JSON tier and confidence). Moves down only at confidence ${policy.minDowngradeConfidence} or more, up at ${policy.minUpgradeConfidence} or more. Time limit ${cfg.timeoutMs}ms.`,
      modeLine(),
      `Subagent model routing: ${routeSubagentModel ? 'on' : 'off'}. Main chat effort routing: ${routeMainEffort ? 'on' : 'off'}. Main chat model: never changed.`,
      `Tiers: ${policy.tiers.fast} / ${policy.tiers.balanced} / ${policy.tiers.deep}.`,
      `This chat: ${sessionPicks} picks logged, about $${usd(sessionSaved).toFixed(4)} saved at list price (${PRICE_DATE}).`,
      ...(recent.length > 0 ? ['Last picks:', ...recent.slice(-5).map(r => `  ${r}`)] : []),
      `Ledger: ${ledgerPath()}`,
    ]
    return { text: lines.join('\n') }
  })

  on('prompt.submit', async ($, e, next) => {
    await ready($)
    if (off) return next(e)
    await first($, 'prompt.submit', 'main')
    if (!routeMainEffort) return next(e)

    // A slash command alone gives the decision model only the command's name.
    if (bareCommand(e.text)) {
      pending.put(null)
      return next(e)
    }
    const { decision, ms } = await classify($, { prompt: e.text })
    await log($, `main prompt: ${describeDecision(decision, ms)}`)
    pending.put(decision)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.step', async function* ($, e, next) {
    await ready($)
    if (off) return yield* next(e)
    await first($, e.agentId ? 'turn.step:agent' : 'turn.step:main', e.agentId ?? 'main')

    // A picked subagent: keep each request's counts, for a per-request price.
    if (e.agentId) {
      const result = yield* next(e)
      const pick = picks.get(e.agentId)
      if (pick && result.usage) pick.steps.push(result.usage)
      return result
    }

    if (!routeMainEffort) return yield* next(e)

    // Every request after the first reuses what the turn settled on.
    if (e.index > 0 && e.turnId === appliedTurnId) {
      return yield* next(applied ? { ...e, ...applied } : e)
    }

    const decision = pending.take()
    appliedTurnId = e.turnId
    applied = null

    // Stably owns effort while its word is in the prompt.
    if (await stablyActive($)) {
      await log($, 'main effort left alone: Stably is on for this turn')
      return yield* next(e)
    }

    // The model is never changed here; only effort is read from the routing.
    const routing = route(decision, { model: e.model, effort: e.effort }, policy)
    if (routing.effort) applied = { effort: routing.effort }
    if (logDecisions) $.ui.status(describeStatus(decision, applied))
    if (!applied) {
      await log($, `main effort kept: ${routing.reason}`)
      return yield* next(e)
    }
    effortChange = { turnId: e.turnId, before: lastMainCacheRead, to: routing.effort as Effort }
    await log($, `main effort ${String(e.effort)} -> ${routing.effort}: ${routing.reason}`)
    return yield* next({ ...e, ...applied })
  })

  on('agent.spawn', async ($, e, next) => {
    await ready($)
    if (off || mode === 'off') return next(e)
    await first($, 'agent.spawn', e.subagentType)

    const asked = e.model && e.model !== 'inherit' ? e.model : undefined
    // The task's own words, so parallel spawns of one type can be told apart in the log.
    const task = e.description ? ` "${e.description.replace(/\s+/g, ' ').slice(0, 80)}"` : ''
    await log(
      $,
      `spawn ${e.subagentType}${task}: model ${asked ?? 'not set'}, parent ${e.parentModel}${e.fork ? ', fork' : ''}${e.resume ? ', resume' : ''}${e.workflow ? `, workflow #${e.workflow.agentIndex}` : ''}`,
    )

    // A fork inherits its parent's model; a resume keeps its own.
    if (!routeSubagentModel || e.fork || e.resume) return next(e)

    // Already on the cheapest tier: there is nothing to save, so no judge call.
    if (rankOf(asked ?? e.parentModel, policy.tiers) === 0) {
      await log($, `${e.subagentType}${task}: already on ${asked ?? e.parentModel}, not judged`)
      return next(e)
    }

    // The pane's card goes up before Haiku answers, so the judging shows.
    const cardId = await addCard($, {
      agentType: e.subagentType,
      task: e.description,
      prompt: e.prompt.slice(0, 1200),
      phase: 'judging',
    }).catch(() => null)
    await setBusy($, true).catch(() => undefined)
    void openPane($)
    let judged: Awaited<ReturnType<typeof classify>>
    try {
      judged = await classify($, {
        prompt: e.prompt,
        description: e.description,
        agentType: e.subagentType,
      })
    } finally {
      await setBusy($, false).catch(() => undefined)
    }
    const { decision, helper, router, ms, text } = judged
    const said = describeDecision(decision, ms)
    await log($, `judge (${e.subagentType}${task}): ${said}`)
    if (logDecisions) $.ui.log(`[${NAME}] judge (${e.subagentType}): ${said}`)

    // The subagent's own model wins when the caller named one; otherwise it
    // would inherit the parent's, so that is what a change is measured from.
    // The Agent tool takes no effort, so only the model is ours to set here.
    const current = asked ?? e.parentModel
    // Effort is dropped before routing: an effort answer alone would count as
    // a change and hide the "kept, wanted" reason in the log.
    const modelOnly = decision ? { ...decision, effort: null, effortConfidence: null } : null
    const { model, reason } = route(modelOnly, { model: current }, policy)
    // suggest: the move is offered, not made. A no, or a question nobody answered, keeps the model.
    let chosen = model
    let declined = false
    if (model && mode === 'suggest') {
      const use = `Use ${BAR_NAME(model)}`
      const question = `Run the ${e.subagentType} subagent${task} on ${BAR_NAME(model)} instead of ${BAR_NAME(current)}?`
      const answer = await inLine(() => $.ui.ask(question, { options: [use, `Keep ${BAR_NAME(current)}`], header: 'Model' })).catch(
        err => {
          void log($, `question not answered, kept ${current}: ${String(err)}`)
          return ''
        },
      )
      if (answer !== use) {
        chosen = null
        declined = true
      }
    }
    const ran = chosen ?? current
    const explained = explain(decision, current, model, policy)
    const outcome: Outcome = declined ? 'declined' : explained.outcome
    const why = declined
      ? `Kept ${BAR_NAME(current)}: Haiku suggested ${BAR_NAME(model as string)}, and it was not accepted.`
      : explained.why
    if (cardId) {
      await setCard($, cardId, {
        phase: 'running',
        tier: decision?.tier,
        confidence: decision?.confidence ?? null,
        risky: decision?.risky ?? null,
        ran: canonicalModel(ran),
        would: canonicalModel(current),
        outcome,
        why,
        policy: reason,
        judge: text.slice(0, 2000),
        judgeMs: Math.round(ms),
      }).catch(() => undefined)
    }
    const result = await next(chosen ? { ...e, model: chosen } : e)

    const outcomeText = declined ? `kept ${current} (suggested ${model}, not accepted)` : chosen ? `${current} -> ${chosen}` : `kept ${current}`
    await log($, `${e.subagentType}${task}: ${outcomeText}: ${reason}`)
    if (logDecisions) {
      $.ui.log(`[${NAME}] ${e.subagentType} ${chosen ? `-> ${chosen}` : `kept ${current}`}: ${reason}`)
      $.ui.status(`router · ${e.subagentType} → ${canonicalModel(ran)}`)
    }

    if (cardId && (result.deny !== undefined || !result.agentId)) {
      await setCard($, cardId, { phase: result.deny !== undefined ? 'failed' : 'done' }).catch(() => undefined)
    }
    if (cardId && result.deny === undefined && result.agentId) cardOf.set(result.agentId, cardId)

    // Only a started subagent with an id can be priced when its run ends.
    if (result.deny === undefined && result.agentId && decision) {
      const toolUseId = e.workflow
        ? `${e.tool_use_id || `wf:${e.workflow.runId}`}#${e.workflow.agentIndex}`
        : e.tool_use_id || null
      picks.set(result.agentId, {
        toolUseId,
        subagentType: e.subagentType,
        description: e.description,
        replaced: current,
        model: ran,
        changed: Boolean(chosen),
        reason,
        decision: said,
        router,
        helper,
        steps: [],
        cardId,
      })
    }
    return result
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    await ready($)
    if (off) return next(e)
    await first($, e.agentId ? 'turn.complete:agent' : 'turn.complete:main', e.agentId ?? 'main')

    if (!e.agentId) {
      // An effort change can throw the message cache away: log cache_read for
      // the turn before it and the turn it ran in.
      const read = e.usage ? e.usage.cache_read_input_tokens : null
      if (effortChange && effortChange.turnId === e.turnId) {
        await log($, `effort -> ${effortChange.to}: cache_read before ${effortChange.before ?? 'unknown'}, after ${read ?? 'unknown'}`)
        effortChange = null
      }
      lastMainCacheRead = read
      return next(e)
    }

    const cardId = cardOf.get(e.agentId)
    if (cardId) {
      cardOf.delete(e.agentId)
      // A run with no ledger line (no judge answer) ends here; a priced one ends in writeLedger.
      if (!picks.has(e.agentId)) await setCard($, cardId, { phase: e.reason === 'answer' ? 'done' : 'failed' }).catch(() => undefined)
    }
    const pick = picks.get(e.agentId)
    if (pick) {
      // One line per pick: a resumed run of the same agent is not counted again.
      picks.delete(e.agentId)
      void writeLedger($, e.agentId, pick, e.usage ?? null).catch(err => log($, `ledger: ${String(err)}`))
    }
    return next(e)
  })
}
