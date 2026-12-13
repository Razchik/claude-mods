import { expect, mock, test } from 'claude-code/testing'

// Every $ call the mod makes, answered here, so no real file or model is touched.
function mockAll(on: any, w: { judged: number; ran: (string | undefined)[] }) {
  on('env.get', async () => ({ value: undefined }))
  on('session.id', async () => ({ value: 's1' }))
  on('fs.exists', async () => ({ value: false }))
  on('fs.read', async () => ({ value: '' }))
  on('fs.write', async () => ({ value: undefined }))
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

type World = { asked: string[]; options: string[][]; answers: (string | undefined)[]; judged: number; ran: (string | undefined)[]; mode: string | undefined }
const world = (answers: (string | undefined)[], mode?: string): World => ({ asked: [], options: [], answers: [...answers], judged: 0, ran: [], mode })

// The same stand-ins as above, plus the mod's store (the mode) and the question dialog.
function mockModes(on: any, w: World) {
  mockAll(on, w)
  on('store.get', async (_: unknown, e: { key: string }) => ({ value: e.key === 'mode' ? w.mode : undefined }))
  on('store.set', async (_: unknown, e: { key: string; value?: unknown }) => {
    if (e.key === 'mode') w.mode = String(e.value)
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
    expect(w.mode, 'saved for the next chat').toBe('suggest')
    await spawn('t1')
    expect(w.asked, 'suggest asks').toHaveLength(1)
    expect(await run('off')).toMatch(/off/)
    expect(w.mode).toBe('off')
    await spawn('t2')
    expect(w.judged, 'off judges nothing more').toBe(1)
    expect(await run('on'), 'on brings it back from off to the default').toMatch(/auto/)
    expect(w.mode).toBe('auto')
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
}
