import { expect, mock, test } from 'claude-code/testing'

type World = { judged: number; usage: number; level: string; used: string[] }

// Every $ call the mod makes, answered here, so no real file is read or written.
function mockAll(on: any, w: World, mode = 'auto') {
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
  on('state.get', async () => ({ value: { value: null } }))
  on('state.set', async () => ({ value: undefined }))
  on('env.get', async () => ({ value: undefined }))
  on('fs.exists', async () => ({ value: false }))
  on('fs.read', async () => ({ value: '' }))
  on('fs.write', async () => ({ value: undefined }))
  on('store.get', async (_: unknown, e: { key: string }) => ({ value: e.key === 'mode' ? mode : undefined }))
  on('store.set', async () => ({ value: undefined }))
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
