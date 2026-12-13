import { expect, mock, test } from 'claude-code/testing'

// Search commentary well over the 800-token bar, so Haiku would be called.
const LONG = Array.from({ length: 200 }, (_, i) => `Finding ${i}: the figure rose again this quarter in the north.`).join('\n')
const QUESTION = 'Shorten big search results with Haiku in this chat?'

type World = { asked: string[]; answers: string[]; models: number; mode: string | undefined; state: Record<string, unknown> }

// Every $ call the mod makes, answered here, so no real search, file or model is touched.
function mockAll(on: any, w: World) {
  const addr = (e: any) => `${(e.ref ?? e).plugin}/${(e.ref ?? e).key}`
  on('state.get', async (_: unknown, e: unknown) => ({ value: { value: w.state[addr(e)] } }))
  on('state.set', async (_: unknown, e: { value?: unknown }) => {
    w.state[addr(e)] = e.value
    return { value: { isSet: true } }
  })
  // The mod's own store keeps the mode for every chat.
  on('store.get', async (_: unknown, e: { key: string }) => ({ value: e.key === 'autoMode' ? w.mode : undefined }))
  on('store.set', async (_: unknown, e: { key: string; value?: unknown }) => {
    if (e.key === 'autoMode') w.mode = String(e.value)
    return { value: undefined }
  })
  on('env.get', async () => ({ value: undefined }))
  on('session.id', async () => ({ value: 's1' }))
  on('fs.exists', async () => ({ value: false }))
  on('fs.read', async () => ({ value: '' }))
  on('fs.write', async () => ({ value: undefined }))
  on('process.run', async () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }))
  on('ui.open', async () => ({ value: { isPlaced: false } }))
  on('session.start', async (_: unknown, e: { cwd?: string }) => ({ cwd: e.cwd }))
  on('command.register', async () => ({ value: undefined }))
  on('command.run', async () => ({ text: '' }))
  on('model.complete', async () => {
    w.models += 1
    return { value: { isAnswered: true, text: '- The north figure rose.', usage: { input_tokens: 3000, output_tokens: 20 } } }
  })
  on('tool.call', { tool: 'AskUserQuestion' }, async (_: unknown, e: { questions: { question: string }[] }) => {
    const q = e.questions[0]?.question ?? ''
    w.asked.push(q)
    const answer = w.answers[w.asked.length - 1]
    if (answer === undefined) throw new Error('dismissed')
    return { result: { questions: e.questions, answers: { [q]: answer } } }
  })
  on('tool.call', { tool: 'WebSearch' }, async (_: unknown, e: { query: string }) => ({
    result: { query: e.query, results: [LONG], durationSeconds: 1 },
  }))
}

const world = (answers: string[], mode?: string): World => ({ asked: [], answers: [...answers], models: 0, mode, state: {} })

for (const surface of ['desktop', 'terminal'] as const) {
  const start = async ($: any, on: any, w: World) => {
    mockAll(on, w)
    mock.clock(on, { now: 1_000_000_000_000 })
    await $.session.start({ source: 'startup', cwd: '/Users/test/project', surface, isInteractive: true } as never)
    return (query: string, id: string) =>
      ($.tool.call as unknown as (e: object) => Promise<unknown>)({ tool: 'WebSearch', tool_use_id: id, query })
  }
  const command = ($: any) => async (args: string) =>
    (await ($.command.run({ command: 'search-distiller', args } as never) as unknown as Promise<{ text?: string }>))?.text ?? ''

  for (const [name, answers, asked, models] of [
    ['"No" holds for the chat, with no Haiku call', ['No'], 1, 0],
    ['"Yes" holds for the chat, and each big search is shortened', ['Yes'], 1, 2],
    ['a dismissed question keeps the result and asks again', [], 2, 0],
  ] as const) {
    test(`suggest mode (the default): ${name} (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
      const w = world([...answers])
      const search = await start($, on, w)
      await search('north figures', 'w1')
      await search('south figures', 'w2')
      expect(w.asked).toEqual(Array.from({ length: asked }, () => QUESTION))
      expect(w.models).toBe(models)
    })
  }

  test(`auto mode shortens every big search with no question (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([], 'auto')
    const search = await start($, on, w)
    await search('north figures', 'w1')
    await search('south figures', 'w2')
    expect(w.asked, 'auto never asks').toEqual([])
    expect(w.models, 'Haiku shortened both').toBe(2)
  })

  test(`off mode leaves every search as it ran, with no question and no Haiku call (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['Yes'], 'off')
    const search = await start($, on, w)
    const out = await search('north figures', 'w1')
    await search('south figures', 'w2')
    expect(w.asked).toEqual([])
    expect(w.models).toBe(0)
    expect(JSON.stringify(out)).toContain('Finding 199')
  })

  test(`/search-distiller suggest, auto, off and on set the mode, keep it for the next chat and say so (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['No'])
    const search = await start($, on, w)
    const run = command($)
    expect(await run('mode')).toMatch(/Mode: suggest/)
    expect(await run('auto')).toMatch(/auto/)
    expect(w.mode, 'saved for the next chat').toBe('auto')
    await search('north figures', 'w1')
    expect(w.asked, 'auto does not ask').toEqual([])
    expect(w.models).toBe(1)
    expect(await run('off')).toMatch(/off/)
    expect(w.mode).toBe('off')
    await search('south figures', 'w2')
    expect(w.models, 'off makes no call').toBe(1)
    expect(await run('on'), 'on brings it back from off to suggest').toMatch(/suggest/)
    expect(w.mode).toBe('suggest')
    await search('east figures', 'w3')
    expect(w.asked, 'suggest asks again').toEqual([QUESTION])
    expect(w.models, 'the no was kept').toBe(1)
    // The research command itself is not a mode word: only the exact word is.
    expect(await run('')).toMatch(/Mode: suggest/)
  })

  test(`a mode change forgets the chat's earlier yes or no (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['No', 'Yes'])
    const search = await start($, on, w)
    const run = command($)
    await search('north figures', 'w1')
    expect(w.asked).toEqual([QUESTION])
    await run('off')
    await run('suggest')
    await search('south figures', 'w2')
    expect(w.asked, 'asked again after the change').toEqual([QUESTION, QUESTION])
    expect(w.models).toBe(1)
  })

  test(`the saved mode is read when a chat starts (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([], 'auto')
    await start($, on, w)
    expect(await command($)('mode')).toMatch(/Mode: auto/)
  })
}
