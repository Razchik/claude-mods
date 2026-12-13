import { expect, mock, test } from 'claude-code/testing'

const SW = '/Users/test/.claude/mods/switches.json'
const BROKEN = 'Not saved: switches.json is not valid JSON. Fix or delete it, then try again.'
// A test on Windows may hand back C:\\Users\\... for /Users/...
const norm = (p: string) => p.replace(/^[A-Za-z]:/, '').split('\\').join('/')

// Every $ call the mod makes, answered here, so no real file or model is touched.
function mockAll(on: any, w: { judged: number; ran: (string | undefined)[]; files?: Record<string, string> }) {
  const files = w.files ?? {}
  on('env.get', async (_: unknown, e: { name: string }) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('session.id', async () => ({ value: 's1' }))
  on('fs.exists', async (_: unknown, e: { path: string }) => ({ value: norm(e.path) in files }))
  on('fs.read', async (_: unknown, e: { path: string }) => ({ value: files[norm(e.path)] ?? '' }))
  on('fs.write', async (_: unknown, e: { path: string; text: string }) => {
    files[norm(e.path)] = e.text
    return { value: undefined }
  })
  on('process.run', async () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }))
  on('state.get', async () => ({ value: { value: undefined } }))
  on('state.set', async () => ({ value: undefined }))
  on('ui.open', async () => ({ value: { isPlaced: false } }))
  on('ui.log', async () => ({ value: undefined }))
  on('ui.status', async () => ({ value: undefined }))
  on('model.complete', async () => {
    w.judged += 1
    return { value: { isAnswered: true, text: '{"tier": "fast", "confidence": 0.9, "effort": 0.2, "risky": 0.1}', usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }
  })
  // The engine beneath: record the model the subagent was started on.
  on('agent.spawn', async (_: unknown, e: { model?: string }) => {
    w.ran.push(e.model)
    return { model: e.model ?? 'inherit', agentId: 'a1' }
  })
}

for (const [name, model, parentModel, judged, ran] of [
  ['a task already asked on Haiku is not judged', 'haiku', 'claude-opus-5-5', 0, 'haiku'],
  ['a task inheriting Haiku is not judged', undefined, 'claude-haiku-5-5', 0, undefined],
  ['a task on Opus is judged and can move down', undefined, 'claude-opus-5-5', 1, 'claude-haiku-5-5'],
] as const) {
  test(name, { timeoutMs: 30000 }, async ($, on) => {
    const w = { judged: 0, ran: [] as (string | undefined)[] }
    mockAll(on, w)
    mock.clock(on, { now: 1_000_000_000_000 })
    await ($.agent.spawn as unknown as (e: object) => Promise<unknown>)({
      subagentType: 'general-purpose',
      description: 'list the files',
      prompt: 'List the files in this folder.',
      model,
      parentModel,
      tool_use_id: 't1',
    })
    expect(w.judged).toBe(judged)
    expect(w.ran).toEqual([ran])
  })
}

// ---- modes: suggest, auto and off ----

type World = { asked: string[]; options: string[][]; answers: (string | undefined)[]; judged: number; ran: (string | undefined)[]; mode: string | undefined; files: Record<string, string> }
const world = (answers: (string | undefined)[], mode?: string): World => ({ asked: [], options: [], answers: [...answers], judged: 0, ran: [], mode, files: {} })
const json = (w: World) => JSON.parse(w.files[SW] ?? '{}') as Record<string, unknown>
const saved = (w: World) => json(w)['model-picker:mode']

// The same stand-ins as above, plus the mod's store (the mode before 0.8.0) and the question dialog.
function mockModes(on: any, w: World) {
  mockAll(on, w)
  on('store.get', async (_: unknown, e: { key: string }) => ({ value: e.key === 'mode' ? w.mode : undefined }))
  on('store.set', async (_: unknown, e: { key: string; value?: unknown }) => {
    if (e.key === 'mode') w.mode = String(e.value)
    return { value: undefined }
  })
  on('store.delete', async (_: unknown, e: { key: string }) => {
    if (e.key === 'mode') w.mode = undefined
    return { value: undefined }
  })
  on('session.start', async (_: unknown, e: { cwd?: string }) => ({ cwd: e.cwd }))
  on('command.register', async () => ({ value: undefined }))
  on('tool.call', { tool: 'AskUserQuestion' }, async (_: unknown, e: { questions: { question: string; options: { label: string }[] }[] }) => {
    const q = e.questions[0]?.question ?? ''
    w.asked.push(q)
    w.options.push((e.questions[0]?.options ?? []).map(o => o.label))
    const answer = w.answers[w.asked.length - 1]
    if (answer === undefined) throw new Error('dismissed')
    return { result: { questions: e.questions, answers: { [q]: answer } } }
  })
}

for (const surface of ['desktop', 'terminal'] as const) {
  const start = async ($: any, on: any, w: World) => {
    mockModes(on, w)
    mock.clock(on, { now: 1_000_000_000_000 })
    await $.session.start({ source: 'startup', cwd: '/Users/test/project', surface, isInteractive: true } as never)
    // An Opus subagent that Haiku would move down to Haiku.
    return (id: string) =>
      ($.agent.spawn as unknown as (e: object) => Promise<unknown>)({
        subagentType: 'general-purpose',
        description: 'list the files',
        prompt: 'List the files in this folder.',
        parentModel: 'claude-opus-5-5',
        tool_use_id: id,
      })
  }
  const command = ($: any) => async (args: string) =>
    (await ($.command.run({ command: 'model-picker', args } as never) as unknown as Promise<{ text?: string }>))?.text ?? ''

  test(`auto mode (the default) sets the picked model with no question (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([])
    const spawn = await start($, on, w)
    await spawn('t1')
    expect(w.asked, 'auto never asks').toEqual([])
    expect(w.judged).toBe(1)
    expect(w.ran).toEqual(['claude-haiku-5-5'])
  })

  test(`suggest mode offers the model and "Use" sets it (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['Use Haiku'], 'suggest')
    const spawn = await start($, on, w)
    await spawn('t1')
    expect(w.asked).toHaveLength(1)
    expect(w.asked[0]).toMatch(/general-purpose.*list the files.*Haiku instead of Opus\?/)
    expect(w.options[0]).toEqual(['Use Haiku', 'Keep Opus'])
    expect(w.ran).toEqual(['claude-haiku-5-5'])
  })

  for (const [name, answer] of [
    ['"Keep" leaves the model alone', 'Keep Opus'],
    ['a dismissed question leaves the model alone', undefined],
  ] as const) {
    test(`suggest mode: ${name} (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
      const w = world([answer], 'suggest')
      const spawn = await start($, on, w)
      await spawn('t1')
      expect(w.asked).toHaveLength(1)
      expect(w.ran, 'the subagent keeps the model it inherits').toEqual([undefined])
    })
  }

  test(`suggest mode asks once per subagent, one at a time (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['Use Haiku', 'Keep Opus'], 'suggest')
    const spawn = await start($, on, w)
    await Promise.all([spawn('t1'), spawn('t2')])
    expect(w.asked).toHaveLength(2)
    expect([...w.ran].sort()).toEqual(['claude-haiku-5-5', undefined].sort())
  })

  test(`off mode makes no judge call, no question and no change (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['Use Haiku'], 'off')
    const spawn = await start($, on, w)
    await spawn('t1')
    expect(w.judged).toBe(0)
    expect(w.asked).toEqual([])
    expect(w.ran).toEqual([undefined])
  })

  test(`/model-picker suggest, auto, off and on set the mode, keep it and say so (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['Use Haiku'])
    const spawn = await start($, on, w)
    const run = command($)
    expect(await run('mode')).toMatch(/Mode: auto/)
    expect(await run('suggest')).toMatch(/suggest/)
    expect(saved(w), 'saved for the next chat').toBe('suggest')
    await spawn('t1')
    expect(w.asked, 'suggest asks').toHaveLength(1)
    expect(await run('off')).toMatch(/off/)
    expect(saved(w)).toBe('off')
    await spawn('t2')
    expect(w.judged, 'off judges nothing more').toBe(1)
    expect(await run('on'), 'on brings it back from off to the default').toMatch(/auto/)
    expect(saved(w)).toBe('auto')
    await spawn('t3')
    expect(w.asked, 'auto does not ask').toHaveLength(1)
    expect(w.judged).toBe(2)
    // Only the exact word sets a mode; the status text names the mode.
    expect(await run('')).toMatch(/Mode: auto/)
  })

  test(`a saved mode is read on the next chat, and a bad value falls back to auto (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([], 'nonsense')
    const spawn = await start($, on, w)
    await spawn('t1')
    expect(w.asked).toEqual([])
    expect(w.ran).toEqual(['claude-haiku-5-5'])
  })

  // ---- the shared mode: "model-picker:mode" in switches.json, which the /mods pane also writes ----
  const shared = async ($: any, on: any, w: World, file?: string) => {
    mockModes(on, w)
    const clock = mock.clock(on, { now: 1_000_000_000_000 })
    if (file !== undefined) w.files[SW] = file
    await $.session.start({ source: 'startup', cwd: '/Users/test/project', surface, isInteractive: true } as never)
    await clock.settle()
    return {
      spawn: (id: string) =>
        ($.agent.spawn as unknown as (e: object) => Promise<unknown>)({
          subagentType: 'general-purpose',
          description: 'list the files',
          prompt: 'List the files in this folder.',
          parentModel: 'claude-opus-5-5',
          tool_use_id: id,
        }),
      run: command($),
      // One poll.
      tick: async () => {
        await clock.advance(3000)
        await clock.settle()
      },
    }
  }

  test(`a key changed in switches.json applies within 3 seconds (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['Use Haiku'])
    const s = await shared($, on, w)
    expect(w.files[SW], 'the default is not written').toBeUndefined()
    w.files[SW] = JSON.stringify({ 'model-picker:mode': 'off' })
    await s.tick()
    await s.spawn('t1')
    expect(w.judged, 'off').toBe(0)
    w.files[SW] = JSON.stringify({ 'model-picker:mode': 'suggest' })
    await s.tick()
    await s.spawn('t2')
    expect(w.asked, 'suggest asks').toHaveLength(1)
    w.files[SW] = JSON.stringify({ 'model-picker:mode': 'auto' })
    await s.tick()
    await s.spawn('t3')
    expect(w.asked, 'auto does not ask').toHaveLength(1)
    expect(w.ran).toEqual([undefined, 'claude-haiku-5-5', 'claude-haiku-5-5'])
  })

  test(`a saved mode moves to switches.json and survives (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([], 'off')
    const s = await shared($, on, w)
    expect(json(w)).toEqual({ 'model-picker:mode': 'off' })
    expect(w.mode, 'the old key stays until the file is seen to hold it').toBe('off')
    await s.tick()
    expect(w.mode).toBeUndefined()
    expect(await s.run('mode')).toMatch(/Mode: off/)
  })

  test(`a lost write is retried (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([], 'suggest')
    const s = await shared($, on, w)
    w.files[SW] = '{}'
    await s.tick()
    expect(json(w)).toEqual({ 'model-picker:mode': 'suggest' })
    expect(w.mode).toBe('suggest')
    await s.tick()
    expect(w.mode).toBeUndefined()
  })

  test(`the command writes the shared key and leaves the others (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([])
    const s = await shared($, on, w, JSON.stringify({ handoff: false, 'model-picker:hidden': true }))
    await s.run('off')
    expect(json(w)).toEqual({ handoff: false, 'model-picker:hidden': true, 'model-picker:mode': 'off' })
    await s.tick()
    expect(await s.run('mode')).toMatch(/Mode: off/)
  })

  for (const file of ['{oops', '[1]']) {
    test(`a broken switches.json is left alone: ${file} (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
      const w = world([], 'suggest')
      const s = await shared($, on, w, file)
      await s.tick()
      expect(await s.run('off')).toBe(BROKEN)
      expect(w.files[SW]).toBe(file)
      expect(w.mode, 'the saved mode is not dropped').toBe('suggest')
      expect(await s.run('mode'), 'the mode did not change').not.toMatch(/Mode: off/)
    })
  }

  test(`a mode the mod does not know means auto (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([], 'off')
    const s = await shared($, on, w, JSON.stringify({ 'model-picker:mode': 'turbo' }))
    await s.spawn('t1')
    expect(w.ran).toEqual(['claude-haiku-5-5'])
    expect(w.mode, 'the shared key wins over the old one').toBeUndefined()
  })

  test(`subagents started before the first read already have the shared mode (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([])
    mockModes(on, w)
    mock.clock(on, { now: 1_000_000_000_000 })
    w.files[SW] = JSON.stringify({ 'model-picker:mode': 'off' })
    const spawn = (id: string) =>
      ($.agent.spawn as unknown as (e: object) => Promise<unknown>)({
        subagentType: 'general-purpose',
        description: 'list the files',
        prompt: 'List the files in this folder.',
        parentModel: 'claude-opus-5-5',
        tool_use_id: id,
      })
    await Promise.all([spawn('t1'), spawn('t2')])
    expect(w.judged).toBe(0)
    expect(w.ran).toEqual([undefined, undefined])
  })
}
