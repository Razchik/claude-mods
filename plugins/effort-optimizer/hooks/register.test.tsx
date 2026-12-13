import { expect, mock, test } from 'claude-code/testing'

type World = {
  judged: number
  usage: number
  level: string
  used: string[]
  // switches.json (under the key SW), the mod's store and its state, the question dialog.
  files?: Record<string, string>
  store?: Record<string, unknown>
  state?: Record<string, unknown>
  asked?: string[]
  answer?: string
}

const SW = 'switches.json'
const swKey = (path: string) => (path.replace(/\\/g, '/').endsWith('/mods/switches.json') ? SW : path)

// Every $ call the mod makes, answered here, so no real file is read or written.
function mockAll(on: any, w: World, mode: string | null = 'auto') {
  const files = (w.files ??= {})
  const store = (w.store ??= {})
  const state = (w.state ??= {})
  const asked = (w.asked ??= [])
  if (mode !== null) store.mode = mode
  const addr = (e: any) => `${(e.ref ?? e).plugin}/${(e.ref ?? e).key}`
  on('session.start', async (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('command.register', async () => ({ value: undefined }))
  on('prompt.submit', async (_: unknown, e: { text: string }) => ({ text: e.text }))
  on('config.list', async () => ({ value: [] }))
  on('session.messages', async () => ({ value: [{ role: 'assistant', text: 'Done.', toolUses: [] }] }))
  on('session.usage', async () => ({ value: { context: {}, rateLimits: [{ kind: 'five_hour', percentUsed: w.usage, resetsAt: '2030-01-01T00:00:00Z' }] } }))
  on('model.complete', async (_: unknown, e: { model: string }) => {
    w.judged += 1
    // The pick is a small job: it goes to Haiku.
    expect(e.model).toBe('haiku')
    return { value: { isAnswered: true, text: '{"level": "max", "why": "big job"}', usage: {} } }
  })
  on('ui.status', async () => ({ value: undefined }))
  on('state.get', async (_: unknown, e: unknown) => ({ value: { value: state[addr(e)] ?? null } }))
  on('state.set', async (_: unknown, e: { value?: unknown }) => {
    state[addr(e)] = e.value
    return { value: undefined }
  })
  on('env.get', async () => ({ value: undefined }))
  // Only switches.json lives in the world's files; the mod's log is read back as empty and thrown away.
  on('fs.exists', async (_: unknown, e: { path: string }) => ({ value: swKey(e.path) in files }))
  on('fs.read', async (_: unknown, e: { path: string }) => ({ value: files[swKey(e.path)] ?? '' }))
  on('fs.write', async (_: unknown, e: { path: string; text: string }) => {
    if (swKey(e.path) === SW) files[SW] = e.text
    return { value: undefined }
  })
  on('store.get', async (_: unknown, e: { key: string }) => ({ value: store[e.key] }))
  on('store.set', async (_: unknown, e: { key: string; value?: unknown }) => {
    store[e.key] = e.value
    return { value: undefined }
  })
  on('store.delete', async (_: unknown, e: { key: string }) => {
    delete store[e.key]
    return { value: undefined }
  })
  on('tool.call', { tool: 'AskUserQuestion' }, async (_: unknown, e: { questions: { question: string }[] }) => {
    const q = e.questions[0]?.question ?? ''
    asked.push(q)
    if (w.answer === undefined) throw new Error('dismissed')
    return { result: { questions: e.questions, answers: { [q]: w.answer } } }
  })
}

// The person sets the level by hand (/effort or /model) after the mod took over a turn:
// the mod lets go, even when the level typed equals the one the picker already showed.
for (const [name, command, args] of [
  ['/effort back to the picker level is respected', 'effort', 'high'],
  ['/effort to another level is respected', 'effort', 'low'],
  ['/model is respected', 'model', 'sonnet'],
] as const) {
  test(name, { timeoutMs: 30000 }, async ($, on) => {
    const w: World = { judged: 0, usage: 10, level: '', used: [] }
    mockAll(on, w)
    mock.clock(on, { now: 1_000_000_000_000 })
    on('command.run', async () => ({ text: '' }) as never)
    on('turn.step', async function* (_: unknown, e: { effort?: string; index: number }) {
      w.used.push(String(e.effort))
      return { turnId: 't1', index: e.index, answer: '', toolUses: [] }
    } as never)
    const step = async (index: number, effort: string) => {
      for await (const _ of $.turn.step({ turnId: 't1', index, model: 'm', effort, messageCount: 1 } as never) as never as AsyncIterable<unknown>) void _
    }
    await $.session.start({ source: 'startup', cwd: '/Users/test/p', surface: 'terminal', isInteractive: true } as never)
    await $.prompt.submit({ text: 'build the whole importer', wait: false, origin: { kind: 'composer' } } as never)
    await step(0, 'high') // the mod raises this one to max
    await $.command.run({ command, args } as never)
    await step(1, command === 'effort' && args === 'low' ? 'low' : 'high') // the picker as the person left it
    await $.prompt.submit({ text: 'now build the exporter as well', wait: false, origin: { kind: 'composer' } } as never)
    await step(0, command === 'effort' && args === 'low' ? 'low' : 'high')
    expect(w.used).toEqual(['max', command === 'effort' && args === 'low' ? 'low' : 'high', command === 'effort' && args === 'low' ? 'low' : 'high'])
    // The mod did not judge the second prompt either: the person's choice stands.
    expect(w.judged).toBe(1)
  })
}

// Suggest mode lets go of the held level when you choose by hand, but keeps judging: the next prompt is judged again.
test('suggest mode lets go after /effort and still judges the next prompt', { timeoutMs: 30000 }, async ($, on) => {
  const w: World = { judged: 0, usage: 10, level: '', used: [] }
  mockAll(on, w, 'suggest')
  mock.clock(on, { now: 1_000_000_000_000 })
  on('command.run', async () => ({ text: '' }) as never)
  on('turn.step', async function* (_: unknown, e: { effort?: string; index: number }) {
    w.used.push(String(e.effort))
    return { turnId: 't1', index: e.index, answer: '', toolUses: [] }
  } as never)
  const step = async (index: number, effort: string) => {
    for await (const _ of $.turn.step({ turnId: 't1', index, model: 'm', effort, messageCount: 1 } as never) as never as AsyncIterable<unknown>) void _
  }
  await $.session.start({ source: 'startup', cwd: '/Users/test/p', surface: 'terminal', isInteractive: true } as never)
  await $.prompt.submit({ text: 'build the whole importer', wait: false, origin: { kind: 'composer' } } as never)
  await step(0, 'high')
  await $.command.run({ command: 'effort', args: 'low' } as never)
  await step(1, 'low')
  await $.prompt.submit({ text: 'now build the exporter as well', wait: false, origin: { kind: 'composer' } } as never)
  await step(0, 'low')
  expect(w.used[1]).toBe('low')
  expect(w.used[2]).toBe('low')
  expect(w.judged).toBe(2)
})

for (const [name, text, usage, judged, want] of [
  ['"ok" keeps the effort with no model call', 'ok', 10, 0, 'high'],
  ['a real prompt is judged and the pick applies', 'build the whole importer', 10, 1, 'max'],
  ['at 80% used the pick is capped at medium', 'build the whole importer', 80, 1, 'medium'],
] as const) {
  test(name, { timeoutMs: 30000 }, async ($, on) => {
    const w: World = { judged: 0, usage, level: '', used: [] }
    mockAll(on, w)
    mock.clock(on, { now: 1_000_000_000_000 })
    // The request itself: record the effort the mod left on it.
    on('turn.step', async function* (_: unknown, e: { effort?: string }) {
      w.used.push(String(e.effort))
      return { turnId: 't1', index: 0, answer: '', toolUses: [] }
    } as never)
    await $.session.start({ source: 'startup', cwd: '/Users/test/p', surface: 'terminal', isInteractive: true } as never)
    await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } } as never)
    for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'm', effort: 'high', messageCount: 1 } as never) as never as AsyncIterable<unknown>) void _
    expect(w.judged).toBe(judged)
    expect(w.used).toEqual([want])
  })
}

// ---- The mode shared with the /mods pane: <config>/mods/switches.json, "effort-optimizer:mode". ----

const BROKEN = 'Not saved: switches.json is not valid JSON. Fix or delete it, then try again.'
const KEY = 'effort-optimizer:mode'

for (const surface of ['desktop', 'terminal'] as const) {
  const shared = async ($: any, on: any, seed: { file?: string; store?: Record<string, unknown> } = {}) => {
    const w: World = { judged: 0, usage: 10, level: '', used: [], store: { ...seed.store }, files: {} }
    mockAll(on, w, null)
    const clock = mock.clock(on, { now: 1_000_000_000_000 })
    on('command.run', async () => ({ text: '' }) as never)
    on('turn.step', async function* (_: unknown, e: { effort?: string }) {
      w.used.push(String(e.effort))
      return { turnId: 't1', index: 0, answer: '', toolUses: [] }
    } as never)
    if (seed.file !== undefined) w.files![SW] = seed.file
    await $.session.start({ source: 'startup', cwd: '/Users/test/p', surface, isInteractive: true })
    await clock.settle()
    return {
      w,
      run: async (args: string) => String((await $.command.run({ command: 'effort-optimizer', args }))?.text ?? ''),
      // One prompt and its first request at High: answers the level the request went out with.
      send: async () => {
        await $.prompt.submit({ text: 'build the whole importer', wait: false, origin: { kind: 'composer' } })
        for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'm', effort: 'high', messageCount: 1 }) as AsyncIterable<unknown>) void _
        return w.used.at(-1)
      },
      // One poll.
      tick: async () => {
        await clock.advance(3000)
        await clock.settle()
      },
      settle: () => clock.settle(),
      json: () => JSON.parse(w.files![SW] ?? '{}') as Record<string, unknown>,
    }
  }

  test(`a key changed in switches.json applies within 3 seconds (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const s = await shared($, on)
    expect(await s.run('')).toMatch(/on, mode: suggest/)
    expect(s.w.files![SW], 'the default is not written').toBeUndefined()
    s.w.files![SW] = JSON.stringify({ [KEY]: 'auto' })
    await s.tick()
    expect(await s.send(), 'auto sets the level').toBe('max')
    expect(s.w.asked, 'auto asks nothing').toEqual([])
    s.w.files![SW] = JSON.stringify({ [KEY]: 'off' })
    await s.tick()
    expect(await s.send(), 'off leaves the level').toBe('high')
    expect(s.w.judged, 'off judges nothing').toBe(1)
    expect(await s.run('')).toMatch(/is off/)
    s.w.files![SW] = JSON.stringify({ [KEY]: 'suggest' })
    await s.tick()
    await s.send()
    expect(s.w.asked?.length, 'suggest asks').toBe(1)
  })

  test(`a saved mode moves to switches.json and survives (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const s = await shared($, on, { store: { mode: 'auto', enabled: true } })
    expect(s.json()[KEY]).toBe('auto')
    await s.tick()
    expect(s.w.store!.mode).toBeUndefined()
    expect(s.w.store!.enabled).toBeUndefined()
    expect(await s.run('')).toMatch(/on, mode: auto/)
  })

  test(`a saved "off" moves as off, and on brings back the old mode (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const s = await shared($, on, { store: { mode: 'auto', enabled: false } })
    expect(s.json()[KEY]).toBe('off')
    await s.tick()
    expect(s.w.store!.enabled).toBeUndefined()
    expect(await s.run('')).toMatch(/is off/)
    await s.run('on')
    expect(s.json()[KEY]).toBe('auto')
  })

  test(`a lost write is retried (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const s = await shared($, on, { store: { mode: 'auto' } })
    s.w.files![SW] = '{}'
    await s.tick()
    expect(s.json()[KEY]).toBe('auto')
  })

  test(`the command writes the shared key (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const s = await shared($, on, { file: JSON.stringify({ handoff: false, 'effort-optimizer:hidden': true }) })
    await s.run('auto')
    expect(s.json()).toEqual({ handoff: false, 'effort-optimizer:hidden': true, [KEY]: 'auto' })
    await s.run('off')
    expect(s.json()[KEY]).toBe('off')
    await s.tick()
    expect(await s.run('')).toMatch(/is off/)
    expect(await s.run('on')).toMatch(/is on \(auto\)/)
    expect(s.json()[KEY]).toBe('auto')
  })

  test(`on writes suggest when no mode was used before (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const s = await shared($, on, { file: JSON.stringify({ [KEY]: 'off' }) })
    await s.run('on')
    expect(s.json()[KEY]).toBe('suggest')
  })

  test(`a broken switches.json is left alone (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const s = await shared($, on, { file: '{oops' })
    for (const args of ['auto', 'off', 'on']) expect(await s.run(args)).toBe(BROKEN)
    expect(s.w.files![SW]).toBe('{oops')
    expect(await s.run('')).toMatch(/on, mode: suggest/)
  })

  test(`an unknown value means suggest and wins over the old store (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const s = await shared($, on, { file: JSON.stringify({ [KEY]: 'turbo' }), store: { mode: 'auto' } })
    expect(await s.run('')).toMatch(/on, mode: suggest/)
    expect(s.w.store!.mode).toBeUndefined()
  })

  test(`the dialog's auto answer writes the shared key (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const s = await shared($, on)
    s.w.answer = 'Switch, and auto-adjust from now'
    expect(await s.send()).toBe('max')
    expect(s.json()[KEY]).toBe('auto')
    await s.tick()
    expect(await s.run('')).toMatch(/on, mode: auto/)
  })

  test(`the dialog's auto answer with a broken file switches once and says it (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const toasts: string[] = []
    on('ui.toast', async (_: unknown, e: { text: string }) => {
      toasts.push(e.text)
      return { value: undefined }
    })
    const s = await shared($, on, { file: '{oops' })
    s.w.answer = 'Switch, and auto-adjust from now'
    expect(await s.send()).toBe('max')
    expect(toasts).toEqual([BROKEN])
    expect(await s.run('')).toMatch(/on, mode: suggest/)
    expect(s.w.files![SW]).toBe('{oops')
  })

  for (const [name, file, want] of [
    ['writes the key', '{}', 'auto'],
    ['says a broken file was not saved', '{oops', undefined],
  ] as const) {
    test(`the band's auto button ${name} (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
      on('ui.render', { component: 'AbovePrompt' }, async ($: any, e: any) => {
        const { Text } = $.ui.resolve(e)
        return <Text>REST</Text>
      })
      const s = await shared($, on, { file })
      for (const bodyColumns of [80, 40]) {
        s.w.state!['effort-optimizer/band'] = { phase: 'offer', id: 1, level: 'max', from: 'high', why: 'big job', note: '' }
        const props = { isWorking: false, hasSurvey: false, maxRows: 10, bodyColumns } as never
        const ui = await $.ui.mount({ plugin: 'effort-optimizer', surface, component: 'AbovePrompt', props })
        await ui.press({ key: 'auto' })
        await s.settle()
        await ui.unmount()
        const after = await $.ui.mount({ plugin: 'effort-optimizer', surface, component: 'AbovePrompt', props })
        expect(await after.find({ text: want ? /Effort set to/ : /Not saved: switches.json/ }), `${bodyColumns} columns`).toBeDefined()
        await after.unmount()
      }
      if (want) expect(s.json()[KEY]).toBe(want)
      else expect(s.w.files![SW]).toBe(file)
    })
  }
}
