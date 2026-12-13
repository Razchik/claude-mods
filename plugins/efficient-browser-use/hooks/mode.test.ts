import { expect, mock, test } from 'claude-code/testing'

// The shared mode: "efficient-browser-use:mode" in switches.json, which the /mods pane also writes.

type TestBody = Parameters<typeof test>[2] & {}
type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const KEY = 'efficient-browser-use:mode'
const BROKEN = 'Not saved: switches.json is not valid JSON. Fix or delete it, then try again.'

type World = { file: string | undefined; settings: unknown; agents: string[] }

/** A disk that holds only switches.json, the mod's store, and the subagents it registers. */
async function start($: Engine, on: On, surface: 'desktop' | 'terminal', init: { file?: string; settings?: unknown } = {}) {
  const w: World = { file: init.file, settings: init.settings, agents: [] }
  const isSwitches = (e: unknown) => (e as { path: string }).path.replace(/\\/g, '/').endsWith('/mods/switches.json')
  const clock = mock.clock(on, { now: 5_000_000 })
  on('session.start', async (_$, e) => ({ cwd: e.cwd }) as never)
  on('session.id', async () => ({ value: 'sess1' }) as never)
  on('command.register', async () => ({ value: undefined }) as never)
  on('agent.register', async (_$, e) => {
    w.agents.push((e as unknown as { name: string }).name)
    return { value: undefined } as never
  })
  on('ui.open', async () => ({ value: { isPlaced: true } }) as never)
  on('ui.close', async () => ({ value: undefined }) as never)
  on('ui.status', async () => ({ value: undefined }) as never)
  on('ui.toast', async () => ({ value: undefined }) as never)
  on('env.get', async (_$, e) => ({ value: (e as { name: string }).name === 'OS' ? 'Windows_NT' : (e as { name: string }).name === 'USERPROFILE' ? 'C:\\Users\\test' : undefined }) as never)
  on('store.get', async (_$, e) => ({ value: (e as unknown as { key: string }).key === 'settings' ? w.settings : undefined }) as never)
  on('store.set', async (_$, e) => {
    const x = e as unknown as { key: string; value: unknown }
    if (x.key === 'settings') w.settings = x.value
    return { value: undefined } as never
  })
  on('fs.exists', async (_$, e) => ({ value: isSwitches(e) && w.file !== undefined }) as never)
  on('fs.read', async (_$, e) => ({ value: isSwitches(e) ? (w.file ?? '') : '' }) as never)
  on('fs.write', async (_$, e) => {
    if (isSwitches(e)) w.file = (e as unknown as { text: string }).text
    return { value: undefined } as never
  })
  on('process.run', async () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }) as never)

  await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
  await clock.settle()
  return {
    w,
    run: async (args: string) => (await ($.command.run({ command: 'efficient-browser-use', args } as never) as unknown as Promise<{ text?: string }>))?.text ?? '',
    // One poll.
    tick: async () => {
      await clock.advance(3000)
      await clock.settle()
    },
    json: () => JSON.parse(w.file ?? '{}') as Record<string, unknown>,
  }
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`a key changed in switches.json applies within 3 seconds (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const s = await start($, on, surface)
    expect(await s.run('')).toMatch(/mode: shrink/)
    expect(s.w.file, 'the default is not written').toBeUndefined()
    s.w.file = JSON.stringify({ [KEY]: 'describe' })
    await s.tick()
    expect(await s.run('')).toMatch(/mode: describe/)
    await s.tick()
    expect(s.w.agents, 'the describer is registered, once').toEqual(['describer'])
  })

  test(`a saved mode moves to switches.json and survives (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const s = await start($, on, surface, { settings: { mode: 'describe', scale: 0.4, min: 600 } })
    expect(s.json()).toEqual({ [KEY]: 'describe' })
    expect(s.w.settings, 'the old mode stays until the file is seen to hold it').toEqual({ mode: 'describe', scale: 0.4, min: 600 })
    await s.tick()
    expect(s.w.settings).toEqual({ scale: 0.4, min: 600 })
    expect(await s.run('')).toMatch(/mode: describe, scale 0\.4, never under 600 px/)
    expect(s.w.agents).toEqual(['describer'])
  })

  test(`a lost write is retried (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const s = await start($, on, surface, { settings: { mode: 'describe', scale: 0.5, min: 512 } })
    s.w.file = '{}'
    await s.tick()
    expect(s.json()).toEqual({ [KEY]: 'describe' })
    expect(s.w.settings).toEqual({ mode: 'describe', scale: 0.5, min: 512 })
    await s.tick()
    expect(s.w.settings).toEqual({ scale: 0.5, min: 512 })
  })

  test(`the command writes the shared key and leaves the others (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const others = { handoff: false, 'efficient-browser-use:hidden': true }
    const s = await start($, on, surface, { file: JSON.stringify(others) })
    expect(await s.run('describe')).toMatch(/describe\./)
    expect(s.json()).toEqual({ ...others, [KEY]: 'describe' })
    expect(s.w.agents).toEqual(['describer'])
    await s.tick()
    expect(await s.run('')).toMatch(/mode: describe/)
    await s.run('shrink')
    expect(s.json()).toEqual({ ...others, [KEY]: 'shrink' })
    expect(await s.run('')).toMatch(/mode: shrink/)
  })

  test(`a broken switches.json is left alone (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const s = await start($, on, surface, { file: '{oops', settings: { mode: 'describe', scale: 0.5, min: 512 } })
    await s.tick()
    expect(await s.run('shrink')).toBe(BROKEN)
    expect(s.w.file).toBe('{oops')
    expect(s.w.settings, 'the saved mode is not dropped').toEqual({ mode: 'describe', scale: 0.5, min: 512 })
    expect(await s.run(''), 'the mode did not change').toMatch(/mode: describe/)
  })

  test(`describe saved while the mod is off registers the describer once it is on (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const s = await start($, on, surface, { file: JSON.stringify({ 'efficient-browser-use': false, [KEY]: 'describe' }) })
    await s.tick()
    expect(s.w.agents).toEqual([])
    s.w.file = JSON.stringify({ [KEY]: 'describe' })
    await s.tick()
    expect(s.w.agents).toEqual(['describer'])
  })

  test(`an unknown value in switches.json means shrink (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const file = JSON.stringify({ [KEY]: 'turbo' })
    const s = await start($, on, surface, { file, settings: { mode: 'describe', scale: 0.5, min: 512 } })
    await s.tick()
    expect(await s.run('')).toMatch(/mode: shrink/)
    expect(s.w.settings, 'the shared key wins over the old one').toEqual({ scale: 0.5, min: 512 })
    expect(s.w.file, 'and the file is not rewritten').toBe(file)
  })

  test(`changing the scale neither loses nor brings back the old mode (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const s = await start($, on, surface, { settings: { mode: 'describe', scale: 0.5, min: 512 } })
    await s.run('scale 0.4')
    expect(s.w.settings, 'before the move is seen, the old mode is kept').toEqual({ mode: 'describe', scale: 0.4, min: 512 })
    await s.tick()
    await s.run('min 600')
    expect(s.w.settings).toEqual({ scale: 0.4, min: 600 })
  })
}
