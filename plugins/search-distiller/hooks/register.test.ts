import { expect, mock, test } from 'claude-code/testing'

// Search commentary well over the 800-token bar, so Haiku would be called.
const LONG = Array.from({ length: 200 }, (_, i) => `Finding ${i}: the figure rose again this quarter in the north.`).join('\n')
const QUESTION = 'Shorten big search results with Haiku in this chat?'

type World = { asked: string[]; answers: string[]; models: number; mode: string | undefined; state: Record<string, unknown>; files: Record<string, string> }

const SW = '/Users/test/.claude/mods/switches.json'
const BROKEN = 'Not saved: switches.json is not valid JSON. Fix or delete it, then try again.'
// A test on Windows may hand back C:\\Users\\... for /Users/...
const norm = (p: string) => p.replace(/^[A-Za-z]:/, '').split('\\').join('/')

// Every $ call the mod makes, answered here, so no real search, file or model is touched.
function mockAll(on: any, w: World) {
  const addr = (e: any) => `${(e.ref ?? e).plugin}/${(e.ref ?? e).key}`
  on('state.get', async (_: unknown, e: unknown) => ({ value: { value: w.state[addr(e)] } }))
  on('state.set', async (_: unknown, e: { value?: unknown }) => {
    w.state[addr(e)] = e.value
    return { value: { isSet: true } }
  })
  // Before 0.7.0 the mod kept the mode in its own store.
  on('store.get', async (_: unknown, e: { key: string }) => ({ value: e.key === 'autoMode' ? w.mode : undefined }))
  on('store.set', async (_: unknown, e: { key: string; value?: unknown }) => {
    if (e.key === 'autoMode') w.mode = String(e.value)
    return { value: undefined }
  })
  on('store.delete', async (_: unknown, e: { key: string }) => {
    if (e.key === 'autoMode') w.mode = undefined
    return { value: undefined }
  })
  mock.env(on, { HOME: '/Users/test' })
  on('session.id', async () => ({ value: 's1' }))
  on('fs.exists', async (_: unknown, e: { path: string }) => ({ value: norm(e.path) in w.files }))
  on('fs.read', async (_: unknown, e: { path: string }) => ({ value: w.files[norm(e.path)] ?? '' }))
  on('fs.write', async (_: unknown, e: { path: string; text: string }) => {
    w.files[norm(e.path)] = e.text
    return { value: undefined }
  })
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

const world = (answers: string[], mode?: string): World => ({ asked: [], answers: [...answers], models: 0, mode, state: {}, files: {} })

const saved = (w: World) => (JSON.parse(w.files[SW] ?? '{}') as Record<string, unknown>)['search-distiller:mode']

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
    expect(saved(w), 'saved for the next chat').toBe('auto')
    await search('north figures', 'w1')
    expect(w.asked, 'auto does not ask').toEqual([])
    expect(w.models).toBe(1)
    expect(await run('off')).toMatch(/off/)
    expect(saved(w)).toBe('off')
    await search('south figures', 'w2')
    expect(w.models, 'off makes no call').toBe(1)
    expect(await run('on'), 'on brings it back from off to suggest').toMatch(/suggest/)
    expect(saved(w)).toBe('suggest')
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

  // ---- the shared mode: "search-distiller:mode" in switches.json, which the /mods pane also writes ----
  const shared = async ($: any, on: any, w: World, file?: string) => {
    mockAll(on, w)
    const clock = mock.clock(on, { now: 1_000_000_000_000 })
    if (file !== undefined) w.files[SW] = file
    await $.session.start({ source: 'startup', cwd: '/Users/test/project', surface, isInteractive: true } as never)
    await clock.settle()
    return {
      search: (query: string, id: string) =>
        ($.tool.call as unknown as (e: object) => Promise<unknown>)({ tool: 'WebSearch', tool_use_id: id, query }),
      run: command($),
      // One poll.
      tick: async () => {
        await clock.advance(3000)
        await clock.settle()
      },
      json: () => JSON.parse(w.files[SW] ?? '{}') as Record<string, unknown>,
    }
  }

  test(`a key changed in switches.json applies within 3 seconds (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['No', 'Yes'])
    const s = await shared($, on, w)
    await s.search('north figures', 'w1')
    expect(w.files[SW], 'the default is not written').toBeUndefined()
    w.files[SW] = JSON.stringify({ 'search-distiller:mode': 'off' })
    await s.tick()
    expect(await s.run('mode')).toMatch(/Mode: off/)
    w.files[SW] = JSON.stringify({ 'search-distiller:mode': 'suggest' })
    await s.tick()
    await s.search('south figures', 'w2')
    expect(w.asked, 'the change forgot the no').toEqual([QUESTION, QUESTION])
    w.files[SW] = JSON.stringify({ 'search-distiller:mode': 'auto' })
    await s.tick()
    await s.search('east figures', 'w3')
    expect(w.asked, 'auto does not ask').toHaveLength(2)
    expect(w.models).toBe(2)
  })

  test(`a saved mode moves to switches.json and survives (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([], 'off')
    const s = await shared($, on, w)
    expect(s.json()).toEqual({ 'search-distiller:mode': 'off' })
    expect(w.mode, 'the old key stays until the file is seen to hold it').toBe('off')
    await s.tick()
    expect(w.mode).toBeUndefined()
    expect(await s.run('mode')).toMatch(/Mode: off/)
  })

  test(`a lost write is retried (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([], 'auto')
    const s = await shared($, on, w)
    w.files[SW] = '{}'
    await s.tick()
    expect(s.json()).toEqual({ 'search-distiller:mode': 'auto' })
    expect(w.mode).toBe('auto')
    await s.tick()
    expect(w.mode).toBeUndefined()
  })

  test(`the command writes the shared key and leaves the others (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([])
    const s = await shared($, on, w, JSON.stringify({ handoff: false, 'search-distiller:hidden': true }))
    await s.run('auto')
    expect(s.json()).toEqual({ handoff: false, 'search-distiller:hidden': true, 'search-distiller:mode': 'auto' })
    await s.tick()
    expect(await s.run('mode')).toMatch(/Mode: auto/)
  })

  test(`a broken switches.json is left alone (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world([], 'auto')
    const s = await shared($, on, w, '{oops')
    await s.tick()
    expect(await s.run('off')).toBe(BROKEN)
    expect(w.files[SW]).toBe('{oops')
    expect(w.mode, 'the saved mode is not dropped').toBe('auto')
    expect(await s.run('mode'), 'the mode did not change').not.toMatch(/Mode: off/)
  })

  test(`an unknown value in switches.json means suggest (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const w = world(['No'], 'auto')
    const s = await shared($, on, w, JSON.stringify({ 'search-distiller:mode': 'turbo' }))
    await s.tick()
    expect(w.mode, 'the shared key wins over the old one').toBeUndefined()
    expect(await s.run('mode')).toMatch(/Mode: suggest/)
    await s.search('north figures', 'w1')
    expect(w.asked).toEqual([QUESTION])
    expect(s.json(), 'and the file is not rewritten').toEqual({ 'search-distiller:mode': 'turbo' })
  })
}
