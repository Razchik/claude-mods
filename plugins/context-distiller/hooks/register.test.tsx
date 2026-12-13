import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type On = Parameters<TestBody>[1]

// A file big enough to be distilled (over 2,000 tokens, about 8,000 characters).
const PATH = '/Users/test/project/big-report.md'
const BIG = Array.from({ length: 400 }, (_, i) => `Line ${i + 1}: the quarterly figures moved by ${i} percent in the north region.`).join('\n')

type World = {
  asked: string[]
  options: string[][]
  /** What the dialog answers, by order: the first question, then the second. */
  answers: string[]
  models: string[]
  files: Record<string, string>
  /** The saved mode (the mod's store): suggest when missing. */
  mode?: string
  /** Other store values (the keep-whole list). */
  store?: Record<string, unknown>
  /** How many times the connector's own tool ran. */
  connectorRuns: number
}

const world = (answers: string[], mode?: string): World => ({ asked: [], options: [], answers, models: [], files: { [PATH]: BIG }, mode, connectorRuns: 0 })
// The engine may hand paths back with a drive letter and backslashes.
const norm = (p: string) => p.replace(/^[A-Za-z]:/, "").split(String.fromCharCode(92)).join("/")

// Every $ call the mod makes, answered here, so no real file or model is touched.
function mockAll(on: On, w: World) {
  on('session.start', async ($, e) => ({ cwd: e.cwd }) as never)
  on('command.register', async () => ({ value: undefined }) as never)
  on('session.messages', async () => ({ value: [{ role: 'user', text: 'Summarise the north region figures', toolUses: [] }] }) as never)
  on('model.complete', async ($, e) => {
    w.models.push(String((e as { model: string }).model))
    return { value: { isAnswered: true, text: '- North region figures rose steadily (L1-L400).', usage: { input_tokens: 9000, output_tokens: 80 } } } as never
  })
  const onLoose = on as unknown as (event: string, match: object, hook: (_$: unknown, e: { questions: { question: string; options?: { label: string }[] }[] }) => Promise<unknown>) => void
  onLoose('tool.call', { tool: 'AskUserQuestion' }, async (_$, e) => {
    const questions = e.questions
    const q = questions[0]?.question ?? ''
    w.asked.push(q)
    w.options.push((questions[0]?.options ?? []).map(o => o.label))
    const answer = w.answers[w.asked.length - 1]
    if (answer === undefined) throw new Error('dismissed')
    return { result: { questions, answers: { [q]: answer } } }
  })
  on('fs.exists', async ($, e) => ({ value: norm((e as { path: string }).path) in w.files }) as never)
  on('fs.stat', async ($, e) => ({ value: { size: (w.files[norm((e as { path: string }).path)] ?? '').length, mtimeMs: 1000, isFile: true, kind: 'file' } }) as never)
  on('fs.read', async ($, e) => {
    const p = norm((e as { path: string }).path)
    if (!(p in w.files)) throw new Error(`ENOENT ${p}`)
    return { value: w.files[p] } as never
  })
  on('fs.write', async ($, e) => {
    const { path, text } = e as { path: string; text: string }
    w.files[norm(path)] = text
    return { value: undefined } as never
  })
  on('process.run', async () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }) as never)
  on('tool.check', async () => ({ decision: 'allow' }) as never)
  // Core's own Read, beneath the mod: the file's lines as a text result.
  const onRead = on as unknown as (event: string, match: object, hook: (_$: unknown, e: { file_path: string }) => Promise<unknown>) => void
  onRead('tool.call', { tool: 'Read' }, async (_$, e) => {
    const content = w.files[norm(e.file_path)] ?? ''
    const numLines = content.split('\n').length
    return { text: content, result: { type: 'text', file: { filePath: e.file_path, content, numLines, startLine: 1, totalLines: numLines } } }
  })
  // Core's own Bash: every command prints the big file's text.
  const onBash = on as unknown as (event: string, match: object, hook: () => Promise<unknown>) => void
  onBash('tool.call', { tool: 'Bash' }, async () => ({ text: BIG, result: { stdout: BIG, stderr: '', interrupted: false } }))
  // A connector tool (an mcp__ tool) whose result is big.
  const onConnector = on as unknown as (event: string, match: object, hook: () => Promise<unknown>) => void
  onConnector('tool.call', { tool: 'mcp__crm__list_contacts' }, async () => {
    w.connectorRuns++
    return { result: [{ type: 'text', text: BIG }] }
  })
  on('store.get', async (_: unknown, e: { key: string }) => ({ value: e.key === 'mode' ? w.mode : w.store?.[e.key] }) as never)
  on('store.set', async (_: unknown, e: { key: string; value?: unknown }) => {
    if (e.key === 'mode') w.mode = String(e.value)
    else (w.store ??= {})[e.key] = e.value
    return { value: undefined } as never
  })
  on('store.delete', async (_: unknown, e: { key: string }) => {
    if (e.key === 'mode') w.mode = undefined
    else delete w.store?.[e.key]
    return { value: undefined } as never
  })
  // Core's own PowerShell: every command prints the big file's text.
  const onPs = on as unknown as (event: string, match: object, hook: () => Promise<unknown>) => void
  onPs('tool.call', { tool: 'PowerShell' }, async () => ({ text: BIG, result: { stdout: BIG, stderr: '', interrupted: false } }))
  const state: Record<string, unknown> = {}
  const addr = (e: unknown) => { const r = ((e as { ref?: { plugin?: string; key?: string } }).ref ?? e) as { plugin?: string; key?: string }; return `${r.plugin}/${r.key}` }
  on('state.get', async ($, e) => ({ value: { value: state[addr(e)] } }) as never)
  on('state.set', async ($, e) => {
    state[addr(e)] = (e as { value?: unknown }).value
    return { value: undefined } as never
  })
}

type Call = (input: Record<string, unknown>) => Promise<{ text?: string; result?: { file?: { content?: string } } } | undefined>

// Two different commands that read, and whose output is no single file.
const SEARCH = 'grep -rn north /Users/test/project/reports'
const OTHER = 'grep -rn quarterly /Users/test/project/reports'
const QUESTION = 'Distill big command output in this chat?'

// The mods' shared settings file, as a test with no HOME places it and as one with HOME=/Users/test does.
const savedMode = (w: World) => {
  const k = Object.keys(w.files).find(f => f.endsWith('/mods/switches.json'))
  return k ? (JSON.parse(w.files[k]!) as Record<string, unknown>)['context-distiller:mode'] : undefined
}
const SW = '/Users/test/.claude/mods/switches.json'
const BROKEN = 'Not saved: switches.json is not valid JSON. Fix or delete it, then try again.'

for (const surface of ['desktop', 'terminal'] as const) {
  const shell = async ($: Parameters<TestBody>[0], on: On, w: World) => {
    mockAll(on, w)
    mock.clock(on, { now: Date.UTC(2026, 11, 7, 12) })
    await $.session.start({ source: 'startup', cwd: '/Users/test/project', surface, isInteractive: true } as never)
    return (command: string, id: string) => ($.tool.call as unknown as Call)({ tool: 'Bash', tool_use_id: id, command })
  }

  test(`big command output asks once, and no skips it for the whole chat (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['No'])
    const run = await shell($, on, w)
    const out = await run(SEARCH, 'b1')
    await run(OTHER, 'b2')
    expect(w.asked, 'one question for the chat').toEqual([QUESTION])
    expect(w.models, 'no model call after a no').toEqual([])
    expect(JSON.stringify(out), 'the output came through as printed').not.toContain('Context Distiller')
  })

  test(`a yes and a model hold for later commands (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['Yes', 'Sonnet'])
    const run = await shell($, on, w)
    await run(SEARCH, 'b1')
    const second = await run(OTHER, 'b2')
    expect(w.asked).toEqual([QUESTION, 'Which model should distill command output?'])
    expect(w.models.length, 'both outputs were distilled').toBe(2)
    expect(w.models.every(m => /sonnet/.test(m)), 'with the chosen model').toBe(true)
    expect(JSON.stringify(second)).toContain('Sonnet (a helper model)')
  })

  test(`a dismissed question passes that output and asks again (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([])
    const run = await shell($, on, w)
    await run(SEARCH, 'b1')
    await run(OTHER, 'b2')
    expect(w.asked).toEqual([QUESTION, QUESTION])
    expect(w.models).toEqual([])
  })

  test(`the question names the file, and no skips distilling with no model call (${surface})`,{ timeoutMs: 30000 }, async ($, on) => {
    const w = world(['No'])
    mockAll(on, w)
    const clock = mock.clock(on, { now: Date.UTC(2026, 11, 7, 12) })
    await $.session.start({ source: 'startup', cwd: '/Users/test/project', surface, isInteractive: true } as never)
    const out = await ($.tool.call as unknown as Call)({ tool: 'Read', tool_use_id: 't1', file_path: PATH })
    await clock.settle()
    expect(w.asked, 'one question, with the file name').toEqual(['Distill big-report.md?'])
    expect(w.models, 'no model call after a no').toEqual([])
    expect(JSON.stringify(out), 'the file came through as read').not.toContain('Context Distiller')
    // Reading again does not ask again.
    await ($.tool.call as unknown as Call)({ tool: 'Read', tool_use_id: 't2', file_path: PATH })
    expect(w.asked.length, 'asked once per file').toBe(1)
  })

  test(`yes asks for the model; haiku is the first option and the default (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['Yes', 'Haiku'])
    mockAll(on, w)
    const clock = mock.clock(on, { now: Date.UTC(2026, 11, 7, 12) })
    await $.session.start({ source: 'startup', cwd: '/Users/test/project', surface, isInteractive: true } as never)
    const out = await ($.tool.call as unknown as Call)({ tool: 'Read', tool_use_id: 't1', file_path: PATH })
    await clock.settle()
    expect(w.asked, 'file question, then model question').toEqual(['Distill big-report.md?', 'Which model should distill big-report.md?'])
    expect(w.options[1], 'the model options start with capitals').toEqual(['Haiku', 'Sonnet'])
    expect(w.models.length > 0, 'the model ran').toBe(true)
    expect(w.models.every(m => /haiku/.test(m)), 'every call used haiku').toBe(true)
    expect(JSON.stringify(out), 'notes name Haiku').toContain('Haiku (a helper model)')
  })

  test(`choosing sonnet uses sonnet (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['Yes', 'Sonnet'])
    mockAll(on, w)
    const clock = mock.clock(on, { now: Date.UTC(2026, 11, 7, 12) })
    await $.session.start({ source: 'startup', cwd: '/Users/test/project', surface, isInteractive: true } as never)
    const out = await ($.tool.call as unknown as Call)({ tool: 'Read', tool_use_id: 't1', file_path: PATH })
    await clock.settle()
    expect(w.models.length > 0, 'the model ran').toBe(true)
    expect(w.models.every(m => /sonnet/.test(m)), 'every call used sonnet').toBe(true)
    expect(JSON.stringify(out), 'notes name Sonnet').toContain('Sonnet (a helper model)')
  })

  test(`a dismissed question reads the file as normal (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([])
    mockAll(on, w)
    const clock = mock.clock(on, { now: Date.UTC(2026, 11, 7, 12) })
    await $.session.start({ source: 'startup', cwd: '/Users/test/project', surface, isInteractive: true } as never)
    await ($.tool.call as unknown as Call)({ tool: 'Read', tool_use_id: 't1', file_path: PATH })
    await clock.settle()
    expect(w.models, 'no model call when nobody answers').toEqual([])
  })

  // ---- modes: suggest (asks), auto (never asks, Haiku), off (nothing is distilled) ----
  const start = async ($: Parameters<TestBody>[0], on: On, w: World) => {
    mockAll(on, w)
    const clock = mock.clock(on, { now: Date.UTC(2026, 11, 7, 12) })
    await $.session.start({ source: 'startup', cwd: '/Users/test/project', surface, isInteractive: true } as never)
    const call = (input: Record<string, unknown>) => ($.tool.call as unknown as Call)(input)
    return { call, clock }
  }
  const CONNECTOR_QUESTION = 'Distill big connector results in this chat?'

  // ---- the shared mode: "context-distiller:mode" in switches.json, which the /mods pane also writes ----
  const shared = async ($: Parameters<TestBody>[0], on: On, w: World, file?: string) => {
    mockAll(on, w)
    mock.env(on, { HOME: '/Users/test' })
    on('command.run', async () => ({ text: '' }) as never)
    const clock = mock.clock(on, { now: Date.UTC(2026, 11, 7, 12) })
    if (file !== undefined) w.files[SW] = file
    await $.session.start({ source: 'startup', cwd: '/Users/test/project', surface, isInteractive: true } as never)
    await clock.settle()
    return {
      call: (input: Record<string, unknown>) => ($.tool.call as unknown as Call)(input),
      run: async (args: string) => (await ($.command.run({ command: 'context-distiller', args } as never) as unknown as Promise<{ text?: string }>))?.text ?? '',
      // One poll.
      tick: async () => {
        await clock.advance(3000)
        await clock.settle()
      },
      settle: () => clock.settle(),
      json: () => JSON.parse(w.files[SW] ?? '{}') as Record<string, unknown>,
    }
  }

  test(`a key changed in switches.json applies within 3 seconds (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([])
    const s = await shared($, on, w)
    expect(await s.run('')).toMatch(/Mode: suggest/)
    expect(w.files[SW], 'the default is not written').toBeUndefined()
    w.files[SW] = JSON.stringify({ 'context-distiller:mode': 'auto' })
    await s.tick()
    await s.call({ tool: 'Read', tool_use_id: 'k1', file_path: PATH })
    await s.settle()
    expect(w.asked, 'auto does not ask').toEqual([])
    expect(w.models.length, 'and distills').toBeGreaterThan(0)
    expect(await s.run('')).toMatch(/Mode: auto/)
  })

  test(`a saved mode moves to switches.json and survives (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([], 'off')
    const s = await shared($, on, w)
    expect(s.json()).toEqual({ 'context-distiller:mode': 'off' })
    expect(w.mode, 'the old key stays until the file is seen to hold it').toBe('off')
    await s.tick()
    expect(w.mode).toBeUndefined()
    expect(await s.run('')).toMatch(/Mode: off/)
  })

  test(`a lost write is retried (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([], 'auto')
    const s = await shared($, on, w)
    w.files[SW] = '{}'
    await s.tick()
    expect(s.json()).toEqual({ 'context-distiller:mode': 'auto' })
    expect(w.mode).toBe('auto')
    await s.tick()
    expect(w.mode).toBeUndefined()
  })

  test(`the command writes the shared key and leaves the others (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([])
    const s = await shared($, on, w, JSON.stringify({ handoff: false, 'context-distiller:hidden': true }))
    await s.run('auto')
    expect(s.json()).toEqual({ handoff: false, 'context-distiller:hidden': true, 'context-distiller:mode': 'auto' })
    await s.tick()
    expect(await s.run('')).toMatch(/Mode: auto/)
  })

  test(`a broken switches.json is left alone (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([], 'auto')
    const s = await shared($, on, w, '{oops')
    await s.tick()
    expect(await s.run('safe')).toBe(BROKEN)
    expect(w.files[SW]).toBe('{oops')
    expect(w.mode, 'the saved mode is not dropped').toBe('auto')
    expect(await s.run(''), 'the mode did not change').not.toMatch(/Mode: safe/)
  })

  test(`an unknown value in switches.json means suggest (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['No'], 'auto')
    const s = await shared($, on, w, JSON.stringify({ 'context-distiller:mode': 'turbo' }))
    await s.tick()
    expect(w.mode, 'the shared key wins over the old one').toBeUndefined()
    expect(await s.run('')).toMatch(/Mode: suggest/)
    await s.call({ tool: 'Read', tool_use_id: 'u1', file_path: PATH })
    expect(w.asked).toEqual(['Distill big-report.md?'])
    expect(s.json(), 'and the file is not rewritten').toEqual({ 'context-distiller:mode': 'turbo' })
  })

  test(`auto mode distills a file, shell output and a connector result with no question, on Haiku (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([], 'auto')
    const { call, clock } = await start($, on, w)
    const file = await call({ tool: 'Read', tool_use_id: 'a1', file_path: PATH })
    const out = await call({ tool: 'Bash', tool_use_id: 'a2', command: SEARCH })
    const conn = await call({ tool: 'mcp__crm__list_contacts', tool_use_id: 'a3' })
    await clock.settle()
    expect(w.asked, 'auto never asks').toEqual([])
    expect(w.models.length, 'all three went to the helper').toBeGreaterThanOrEqual(3)
    expect(w.models.every(m => /haiku/.test(m)), 'on Haiku').toBe(true)
    expect(JSON.stringify(file)).toContain('Haiku (a helper model)')
    expect(JSON.stringify(out)).toContain('Haiku (a helper model)')
    expect(JSON.stringify(conn)).toContain('Haiku (a helper model)')
  })

  test(`off mode passes files, shell output and connector results through, with no question and no model call (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['Yes', 'Haiku'], 'off')
    const { call, clock } = await start($, on, w)
    const file = await call({ tool: 'Read', tool_use_id: 'o1', file_path: PATH })
    const out = await call({ tool: 'Bash', tool_use_id: 'o2', command: SEARCH })
    const conn = await call({ tool: 'mcp__crm__list_contacts', tool_use_id: 'o3' })
    await clock.settle()
    expect(w.asked, 'off never asks').toEqual([])
    expect(w.models, 'off never calls a model').toEqual([])
    expect(JSON.stringify([file, out, conn])).not.toContain('Context Distiller')
    expect(w.connectorRuns, 'the connector tool still ran').toBe(1)
  })

  test(`suggest mode (the default) asks about a connector result once per chat, and a yes distills on Haiku (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['Yes'])
    const { call, clock } = await start($, on, w)
    const first = await call({ tool: 'mcp__crm__list_contacts', tool_use_id: 'c1' })
    await call({ tool: 'mcp__crm__list_contacts', tool_use_id: 'c2' })
    await clock.settle()
    expect(w.asked, 'one question for the chat').toEqual([CONNECTOR_QUESTION])
    expect(w.options[0]).toEqual(['Yes', 'No'])
    expect(w.models.length, 'both results distilled').toBe(2)
    expect(w.models.every(m => /haiku/.test(m))).toBe(true)
    expect(JSON.stringify(first)).toContain('Haiku (a helper model)')
  })

  test(`suggest mode: no to the connector question passes the result as it ran, with no model call (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['No'])
    const { call, clock } = await start($, on, w)
    const first = await call({ tool: 'mcp__crm__list_contacts', tool_use_id: 'c1' })
    await call({ tool: 'mcp__crm__list_contacts', tool_use_id: 'c2' })
    await clock.settle()
    expect(w.asked, 'asked once').toEqual([CONNECTOR_QUESTION])
    expect(w.models).toEqual([])
    expect(JSON.stringify(first)).not.toContain('Context Distiller')
  })

  test(`/context-distiller mode sets the mode, keeps it for the next chat, and says so (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['No'])
    on('command.run', async () => ({ text: '' }) as never)
    const { call, clock } = await start($, on, w)
    const run = async (args: string) => (await ($.command.run({ command: 'context-distiller', args } as never) as unknown as Promise<{ text?: string }>))?.text ?? ''
    expect(await run('')).toMatch(/Mode: suggest/)
    expect(await run('auto')).toMatch(/auto/)
    expect(savedMode(w), 'saved for the next chat').toBe('auto')
    await call({ tool: 'Read', tool_use_id: 'm1', file_path: PATH })
    await clock.settle()
    expect(w.asked, 'auto does not ask').toEqual([])
    expect(await run('off')).toMatch(/off/)
    expect(savedMode(w)).toBe('off')
    expect(await run('suggest')).toMatch(/suggest/)
    expect(savedMode(w)).toBe('suggest')
    // Back in suggest mode a file with no notes yet is asked about (a file read in auto mode already has its notes).
    w.files['/Users/test/project/other-report.md'] = `${BIG}
One more line.`
    const again = await call({ tool: 'Read', tool_use_id: 'm2', file_path: '/Users/test/project/other-report.md' })
    expect(w.asked).toEqual(['Distill other-report.md?'])
    expect(JSON.stringify(again)).not.toContain('Context Distiller')
  })


  // ---- safe mode: no questions, like auto, but plan and task files are always read whole ----
  const WIN = String.raw`C:\Users\Ilayr\My Projects\app\docs\superpowers\plans\2026-12-06-mod-upgrades.md`
  const KEPT: Record<string, string> = {
    TASKS: '/Users/test/project/TASKS.md',
    'plan name': '/Users/test/project/PLAN.md',
    'plan word in a longer name': '/Users/test/project/mod-upgrade-plan-v2.md',
    todo: '/Users/test/project/todo.txt',
    'plans folder': '/Users/test/project/docs/plans/q4.md',
    'superpowers folder': '/Users/test/project/docs/superpowers/specs/design.md',
    '.claude plans': '/Users/test/.claude/plans/quiet-fox.md',
    '.claude commands': '/Users/test/project/.claude/commands/ship.md',
    CLAUDE: '/Users/test/project/sub/CLAUDE.md',
    windows: WIN,
  }
  const NOT_KEPT: Record<string, string> = {
    report: '/Users/test/project/big-report.md',
    explanation: '/Users/test/project/explanation.md',
    plant: '/Users/test/project/plant-care.md',
    'plan in a source file': '/Users/test/project/plan.json',
    'tasks log output': '/Users/test/tmp/tasks/out-1.output',
  }
  for (const [what, path] of Object.entries(KEPT)) {
    test(`safe mode reads a ${what} file whole, with no question and no model call (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
      const w = world([], 'safe')
      w.files[path.replace(/^[A-Za-z]:/, '').split(String.fromCharCode(92)).join('/')] = BIG
      const { call, clock } = await start($, on, w)
      const out = await call({ tool: 'Read', tool_use_id: 'k1', file_path: path })
      await clock.settle()
      expect(w.asked, 'safe never asks').toEqual([])
      expect(w.models, 'no model call').toEqual([])
      expect(JSON.stringify(out), 'Claude got the file as it is').toContain('Line 400:')
      expect(JSON.stringify(out)).not.toContain('Context Distiller')
    })
  }
  for (const [what, path] of Object.entries(NOT_KEPT)) {
    test(`safe mode still distills a ${what} file with no question (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
      const w = world([], 'safe')
      w.files[path] = BIG
      const { call, clock } = await start($, on, w)
      const out = await call({ tool: 'Read', tool_use_id: 'n1', file_path: path })
      await clock.settle()
      expect(w.asked, 'safe never asks').toEqual([])
      expect(w.models.length).toBeGreaterThan(0)
      expect(JSON.stringify(out)).toContain('Haiku (a helper model)')
    })
  }

  test(`safe mode keeps a plan file whole in a ranged Read and in shell reads (cat, sed) (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([], 'safe')
    w.files['/Users/test/project/TASKS.md'] = BIG
    const { call, clock } = await start($, on, w)
    const a = await call({ tool: 'Read', tool_use_id: 'r1', file_path: '/Users/test/project/TASKS.md', offset: 1, limit: 300 })
    const b = await call({ tool: 'Bash', tool_use_id: 'r2', command: 'cat /Users/test/project/TASKS.md' })
    const c = await call({ tool: 'Bash', tool_use_id: 'r3', command: "cd /Users/test/project && sed -n '1,300p' TASKS.md" })
    await clock.settle()
    expect(w.asked).toEqual([])
    expect(w.models, 'no model call for any of the three').toEqual([])
    expect(JSON.stringify([a, b, c])).not.toContain('Context Distiller')
    expect(JSON.stringify(b)).toContain('Line 400:')
  })

  // A glob names no file that exists, so the words of the command are read too.
  for (const command of ['cat /Users/test/project/docs/superpowers/plans/*', 'cat docs/plans/*.md', 'cd /Users/test/project/docs/plans && cat *.md', 'grep -n . TASKS*.md']) {
    test(`safe mode keeps a shell glob of plan files whole: ${command} (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
      const w = world([], 'safe')
      const { call, clock } = await start($, on, w)
      const out = await call({ tool: 'Bash', tool_use_id: 'g1', command })
      await clock.settle()
      expect(w.asked).toEqual([])
      expect(w.models, 'no model call').toEqual([])
      expect(JSON.stringify(out)).not.toContain('Context Distiller')
    })
  }

  test(`safe mode keeps a plan file whole in a PowerShell read, Windows path with spaces, and says so in the pane (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([], 'safe')
    mockAll(on, w)
    const clock = mock.clock(on, { now: Date.UTC(2026, 11, 7, 12) })
    await $.session.start({ source: 'startup', cwd: String.raw`C:\Users\Ilayr\My Projects\app`, surface, isInteractive: true } as never)
    const mountPane = () => $.ui.mount({ plugin: 'context-distiller', surface, component: 'Pane', requestId: 'haiku', props: { maxRows: 20, bodyColumns: 80 } as never })
    const first = await mountPane()
    const call = (input: Record<string, unknown>) => ($.tool.call as unknown as Call)(input)
    const kept = await call({ tool: 'PowerShell', tool_use_id: 'p1', command: String.raw`Get-Content -Raw 'C:\Users\Ilayr\My Projects\app\TASKS.md'` })
    const kept2 = await call({ tool: 'PowerShell', tool_use_id: 'p2', command: String.raw`gc .\docs\superpowers\plans\x.md | Select-Object -First 400` })
    const other = await call({ tool: 'PowerShell', tool_use_id: 'p3', command: String.raw`Get-Content 'C:\Users\Ilayr\My Projects\app\big-report.md'` })
    await clock.settle()
    await first.unmount()
    const pane = await mountPane()
    expect(w.asked).toEqual([])
    expect(w.models, 'PowerShell output is never distilled').toEqual([])
    expect(JSON.stringify([kept, kept2, other])).not.toContain('Context Distiller')
    expect(JSON.stringify(kept)).toContain('Line 400:')
    expect(await pane.find({ text: /TASKS\.md/ }), 'the pane lists the kept file').toBeDefined()
    expect(await pane.find({ text: /Kept whole/ })).toBeDefined()
    expect(await pane.find({ text: /big-report/ }), 'an ordinary read gets no card').toBeUndefined()
  })

  test(`auto keeps its old behaviour for plan files (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([], 'auto')
    w.files['/Users/test/project/TASKS.md'] = BIG
    const { call, clock } = await start($, on, w)
    const out = await call({ tool: 'Read', tool_use_id: 'x1', file_path: '/Users/test/project/TASKS.md' })
    await clock.settle()
    expect(w.asked).toEqual([])
    expect(JSON.stringify(out), 'auto does not know about plan files').toContain('Haiku (a helper model)')
  })

  test(`suggest still asks about a plan file, so the person decides (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['No'], 'suggest')
    w.files['/Users/test/project/TASKS.md'] = BIG
    const { call } = await start($, on, w)
    await call({ tool: 'Read', tool_use_id: 'x2', file_path: '/Users/test/project/TASKS.md' })
    expect(w.asked).toEqual(['Distill TASKS.md?'])
  })

  test(`/context-distiller safe sets the mode and keep add, remove and list change what is kept (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([])
    on('command.run', async () => ({ text: '' }) as never)
    const { call, clock } = await start($, on, w)
    const run = async (args: string) => (await ($.command.run({ command: 'context-distiller', args } as never) as unknown as Promise<{ text?: string }>))?.text ?? ''
    expect(await run('safe')).toMatch(/safe/)
    expect(savedMode(w), 'saved for the next chat').toBe('safe')
    expect(await run('')).toMatch(/Mode: safe/)
    expect(await run('on'), 'on keeps safe').toMatch(/safe/)
    expect(savedMode(w)).toBe('safe')
    const list = await run('keep')
    expect(list).toMatch(/tasks/)
    expect(list).toMatch(/plans/)
    // A folder of the person's own.
    w.files['/Users/test/project/notes/ideas.md'] = BIG
    expect(await run('keep add notes/*.md')).toMatch(/notes\/\*\.md/)
    const added = await call({ tool: 'Read', tool_use_id: 'e1', file_path: '/Users/test/project/notes/ideas.md' })
    expect(w.models, 'the added folder is kept whole').toEqual([])
    expect(JSON.stringify(added)).toContain('Line 400:')
    // A default switched off.
    w.files['/Users/test/project/TASKS.md'] = BIG
    expect(await run('keep remove nothing-like-this')).toMatch(/not in the list/)
    await run('keep remove @words')
    const gone = await call({ tool: 'Read', tool_use_id: 'e2', file_path: '/Users/test/project/TASKS.md' })
    await clock.settle()
    expect(JSON.stringify(gone), 'no longer kept, so distilled').toContain('Haiku (a helper model)')
    expect(await run('keep reset')).toMatch(/default/i)
    expect((w.store?.keep as { add?: string[] })?.add ?? []).toEqual([])
  })

  test(`a bad keep command says how to use it (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([], 'safe')
    on('command.run', async () => ({ text: '' }) as never)
    await start($, on, w)
    const run = async (args: string) => (await ($.command.run({ command: 'context-distiller', args } as never) as unknown as Promise<{ text?: string }>))?.text ?? ''
    expect(await run('keep add')).toMatch(/keep add <pattern>/)
    expect(await run('keep nonsense')).toMatch(/keep add/)
  })

  // The kept-whole card at three widths, on both surfaces.
  for (const bodyColumns of [80, 40, 24]) {
    test(`the pane shows a kept-whole file at ${bodyColumns} columns (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
      const w = world([], 'safe')
      w.files['/Users/test/project/TASKS.md'] = BIG
      mockAll(on, w)
      const clock = mock.clock(on, { now: Date.UTC(2026, 11, 7, 12) })
      await $.session.start({ source: 'startup', cwd: '/Users/test/project', surface, isInteractive: true } as never)
      const first = await $.ui.mount({ plugin: 'context-distiller', surface, component: 'Pane', requestId: 'haiku', props: { maxRows: 20, bodyColumns } as never })
      await ($.tool.call as unknown as Call)({ tool: 'Read', tool_use_id: 'w1', file_path: '/Users/test/project/TASKS.md' })
      await ($.tool.call as unknown as Call)({ tool: 'Read', tool_use_id: 'w2', file_path: '/Users/test/project/TASKS.md' })
      await clock.settle()
      await first.unmount()
      const v = await $.ui.mount({ plugin: 'context-distiller', surface, component: 'Pane', requestId: 'haiku', props: { maxRows: 20, bodyColumns } as never })
      expect(await v.find({ text: /TASKS\.md/ }), 'the file name shows').toBeDefined()
      expect(await v.find({ text: /Kept whole/ }), 'it says it was kept whole').toBeDefined()
      expect(await v.find({ text: /1 kept whole/ }), 'two reads of one file make one card').toBeDefined()
      expect(await v.find({ key: 'hide' }), 'Hide is still there').toBeDefined()
    })
  }

  // The pane is mounted first (as the app does), then a sonnet hand-off lands in it at three widths.
  for (const bodyColumns of [80, 40, 24]) {
    test(`the pane shows the hand-off at ${bodyColumns} columns (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
      const w = world(['Yes', 'Sonnet'])
      mockAll(on, w)
      on('ui.toast', async () => ({ value: undefined }) as never)
      const clock = mock.clock(on, { now: Date.UTC(2026, 11, 7, 12) })
      await $.session.start({ source: 'startup', cwd: '/Users/test/project', surface, isInteractive: true } as never)
      const first = await $.ui.mount({ plugin: 'context-distiller', surface, component: 'Pane', requestId: 'haiku', props: { maxRows: 20, bodyColumns } as never })
      await ($.tool.call as unknown as Call)({ tool: 'Read', tool_use_id: 't1', file_path: PATH })
      await clock.settle()
      await first.unmount()
      const v = await $.ui.mount({ plugin: 'context-distiller', surface, component: 'Pane', requestId: 'haiku', props: { maxRows: 20, bodyColumns } as never })
      expect(await v.find({ text: /big-report\.md/ }), 'the file name shows').toBeDefined()
      expect(await v.find({ key: 'hide' }), 'Hide is still there').toBeDefined()
    })
  }
}
