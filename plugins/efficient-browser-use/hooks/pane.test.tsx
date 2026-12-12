import { expect, mock, test } from 'claude-code/testing'

/** The `on` a test body is handed. */
type On = Parameters<NonNullable<Parameters<typeof test>[2]>>[1]

const BROWSER = 'mcp__Claude_Browser__computer'
const PANE = 'efficient-browser-use'

type Ran = { argv: string[]; env: Record<string, string>; stdin: string }

/** Stands in for the engine: a browser that answers with one picture, and a disk that keeps nothing. */
function rig(on: On, opts: { ledger?: string[]; copies?: string } = {}) {
  const ran: Ran[] = []
  const clock = mock.clock(on, { now: 5_000_000 })
  on('session.start', async (_$, e) => ({ cwd: e.cwd }) as never)
  on('session.id', async () => ({ value: 'sess1' }) as never)
  on('command.register', async () => ({ value: undefined }) as never)
  on('ui.open', async () => ({ value: { isPlaced: true } }) as never)
  on('ui.close', async () => ({ value: undefined }) as never)
  on('ui.status', async () => ({ value: undefined }) as never)
  on('ui.toast', async () => ({ value: undefined }) as never)
  on('env.get', async (_$, e) => ({ value: (e as { name: string }).name === 'OS' ? 'Windows_NT' : (e as { name: string }).name === 'USERPROFILE' ? 'C:\\Users\\test' : undefined }) as never)
  on('store.get', async () => ({ value: undefined }) as never)
  on('fs.exists', async () => ({ value: false }) as never)
  on('fs.read', async () => ({ value: '' }) as never)
  on('fs.write', async () => ({ value: undefined }) as never)
  on('process.run', async (_$, e) => {
    const x = e as unknown as { argv: string[]; init?: { env?: Record<string, string>; stdin?: string } }
    const r: Ran = { argv: x.argv, env: x.init?.env ?? {}, stdin: x.init?.stdin ?? '' }
    ran.push(r)
    // The shrink script: the old size, then the new size and the picture.
    if (r.env.MODS_IN) return { value: { exitCode: 0, stdout: 'IN 1280 800\nOUT 640 400\nSHRUNK', stderr: '' } } as never
    // The ledger read back.
    if (r.env.MODS_NEEDLE) return { value: { exitCode: 0, stdout: (opts.ledger ?? []).join('\n'), stderr: '' } } as never
    // The ledger write, and every other helper script.
    if (r.env.MODS_PATH) return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
    // The two small copies: 160 px, then 480 px.
    return { value: { exitCode: 0, stdout: opts.copies ?? 'SMALLJPEG|BIGJPEG', stderr: '' } } as never
  })
  let n = 0
  // The browser: every call answers with the page's title and one picture.
  on('tool.call', async () => {
    n += 1
    return {
      result: [
        { type: 'text', text: `Page title: Log in to Example\nURL: https://example.com/login` },
        { type: 'image', data: 'iVBORw0KGgoAAAANSUhEUg', mimeType: 'image/png' },
        { type: 'text', text: 'Screenshot size: 1280x800' },
      ],
    } as never
  })
  return { ran, clock, calls: () => n }
}

const startOn = (surface: 'desktop' | 'terminal') => ({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true }) as never
const props = (bodyColumns: number) => ({ title: 'Efficient Browser Use', isFocused: false, bodyColumns, placement: 'dock', scroll: {}, view: {} }) as never

type Mounted = Awaited<ReturnType<Parameters<Parameters<typeof test>[2]>[0]['ui']['mount']>>

async function take($: Parameters<Parameters<typeof test>[2]>[0], clock: { settle: () => Promise<void> }, count: number) {
  for (let i = 1; i <= count; i += 1) {
    await $.tool.call({ tool: BROWSER, tool_use_id: `t${i}`, action: 'left_click', coordinate: [10 + i, 20] } as never)
    await clock.settle()
  }
}

const alts = async (v: Mounted, start: string) => (await v.findAll({ type: 'Svg' })).map(s => String(s.props.alt)).filter(a => a.startsWith(start))

for (const surface of ['desktop', 'terminal'] as const) {
  for (const cols of [90, 36]) {
    test(`a card says what its picture is of, ${surface} at ${cols} columns`, { timeoutMs: 30000 }, async ($, on) => {
      const { clock } = rig(on)
      await $.session.start(startOn(surface))
      await take($, clock, 1)
      const v = await $.ui.mount({ plugin: PANE, surface, component: 'Pane', requestId: PANE, props: props(cols) })
      const caption = await v.find({ type: 'Text', text: /after click at 11,20 - Log in to Example/ })
      expect(caption, 'the caption sits on the card').toBeDefined()
      if (surface === 'terminal') {
        expect(await v.findAll({ type: 'Svg' }), 'no picture on the terminal').toHaveLength(0)
        expect(await v.find({ type: 'Button', text: /Enlarge/ }), 'no Enlarge on the terminal').toBeUndefined()
        for (const b of await v.findAll({})) if (typeof b.props.width === 'number') expect(b.props.width as number, `width at ${cols}`).toBeLessThanOrEqual(cols)
      }
      await v.unmount()
    })
  }
}

test('every picture gets a small copy, the newest 30 keep it', { timeoutMs: 60000 }, async ($, on) => {
  const { clock } = rig(on)
  await $.session.start(startOn('desktop'))
  await take($, clock, 34)
  const v = await $.ui.mount({ plugin: PANE, surface: 'desktop', component: 'Pane', requestId: PANE, props: props(90) })
  expect(await alts(v, 'Small copy'), '34 cards, 30 small copies').toHaveLength(30)
  await v.unmount()
})

test('a small copy opens a 480 px one, and a second press closes it', { timeoutMs: 60000 }, async ($, on) => {
  const { clock } = rig(on)
  await $.session.start(startOn('desktop'))
  await take($, clock, 10)
  const v = await $.ui.mount({ plugin: PANE, surface: 'desktop', component: 'Pane', requestId: PANE, props: props(90) })
  // The newest 8 keep a bigger copy, so 8 of the 10 cards have the button.
  expect(await v.findAll({ type: 'Button', text: /Enlarge/ }), 'Enlarge on the newest 8').toHaveLength(8)
  expect(await alts(v, 'Bigger copy')).toHaveLength(0)

  await v.press({ key: 'pic-10' })
  const big = (await v.findAll({ type: 'Svg' })).filter(s => String(s.props.alt).startsWith('Bigger copy'))
  expect(big, 'one bigger picture').toHaveLength(1)
  expect(big[0]!.props.width, 'about 480 px').toBe(480)
  expect(String(big[0]!.props.alt), 'it keeps the caption').toContain('after click at 20,20')
  expect(await v.find({ type: 'Button', text: /Smaller/ })).toBeDefined()

  await v.press({ key: 'pic-10' })
  expect(await alts(v, 'Bigger copy'), 'closed again').toHaveLength(0)
  await v.unmount()
})

test('the bigger picture is no wider than the pane has room for', { timeoutMs: 30000 }, async ($, on) => {
  const { clock } = rig(on)
  await $.session.start(startOn('desktop'))
  await take($, clock, 1)
  const v = await $.ui.mount({ plugin: PANE, surface: 'desktop', component: 'Pane', requestId: PANE, props: props(36) })
  await v.press({ key: 'pic-1' })
  const big = (await v.findAll({ type: 'Svg' })).find(s => String(s.props.alt).startsWith('Bigger copy'))
  expect(big, 'opens at a narrow width').toBeDefined()
  expect(big!.props.width as number).toBeLessThan(480)
  expect(big!.props.width as number).toBeGreaterThan(100)
  await v.unmount()
})

test('a picture that is too heavy is left out, the card stays', { timeoutMs: 30000 }, async ($, on) => {
  const { clock } = rig(on, { copies: `${'A'.repeat(70_000)}|${'B'.repeat(130_000)}` })
  await $.session.start(startOn('desktop'))
  await take($, clock, 1)
  const v = await $.ui.mount({ plugin: PANE, surface: 'desktop', component: 'Pane', requestId: PANE, props: props(90) })
  expect(await v.find({ type: 'Text', text: /after click at 11,20/ })).toBeDefined()
  expect(await alts(v, 'Small copy')).toHaveLength(0)
  expect(await v.find({ type: 'Button', text: /Enlarge/ })).toBeUndefined()
  await v.unmount()
})

test('a card rebuilt from the ledger keeps its caption', { timeoutMs: 30000 }, async ($, on) => {
  const line = JSON.stringify({ ts: '2026-12-12T10:00:00Z', session: 'sess1', tool_use_id: 'old1', mod: PANE, action: `shrank ${BROWSER} picture 1280x800 to 640x400`, before: 1365, after: 341, helper: null, caption: "after click on 'Sign in' - example.com/login" })
  const { clock } = rig(on, { ledger: [line] })
  await $.session.start(startOn('terminal'))
  await $.command.run({ command: PANE, args: 'pane' } as never)
  await clock.settle()
  const v = await $.ui.mount({ plugin: PANE, surface: 'terminal', component: 'Pane', requestId: PANE, props: props(60) })
  expect(await v.find({ type: 'Text', text: /after click on 'Sign in' - example.com\/login/ })).toBeDefined()
  await v.unmount()
})
