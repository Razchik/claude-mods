import { expect, mock, test } from 'claude-code/testing'

const H = 3_600_000
const NOW = 1_000_000_000_000

// 5-hour window half spent (resets in 2.5 h), 20% used: behind pace. Week: nearly fresh, 90% used: ahead of pace.
const usage = {
  context: {
    breakdown: {
      categories: [
        { name: 'Messages', kind: 'used', tokens: 40_000, color: '#4f8bf0' },
        { name: 'Free space', kind: 'free', tokens: 150_000, color: '#333333' },
      ],
      totalTokens: 40_000,
      rawMaxTokens: 200_000,
      isAutoCompactEnabled: false,
    },
  },
  rateLimits: [
    { kind: 'five_hour', percentUsed: 20, resetsAt: new Date(NOW + 2.5 * H).toISOString() },
    { kind: 'seven_day', percentUsed: 90, resetsAt: new Date(NOW + 6.5 * 24 * H).toISOString() },
  ],
}

async function mountBar($: any, on: any, surface: 'desktop' | 'terminal', columns: number, data: unknown) {
  on('session.start', async ($, e) => ({ cwd: (e as { cwd: string }).cwd }) as never)
  on('command.register', async () => ({ value: undefined }) as never)
  mock.clock(on, { now: NOW })
  on('session.id', async () => ({ value: 'sid' }) as never)
  on('session.usage', async () => ({ value: data }) as never)
  on('config.list', async () => ({ value: [] }) as never)
  on('process.run', async () => ({ value: { exitCode: 1, stdout: '', stderr: 'no process in this test' } }) as never)
  on('fs.list', async () => ({ value: [] }) as never)
  on('fs.stat', async () => ({ value: { size: 0 } }) as never)
  on('fs.exists', async () => ({ value: false }) as never)
  on('fs.read', async () => ({ value: '' }) as never)
  on('fs.write', async () => ({ value: undefined }) as never)
  on('store.get', async () => ({ value: undefined }) as never)
  on('store.set', async () => ({ value: undefined }) as never)
  on('ui.render', { component: surface === 'terminal' ? 'PromptHint' : 'AbovePrompt' }, async ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>REST</Text>
  })
  await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)

  const mounted =
    surface === 'terminal'
      ? { component: 'PromptHint', props: {} }
      : { component: 'AbovePrompt', props: { isWorking: false, hasSurvey: false, maxRows: 10, bodyColumns: columns } }
  const v = await $.ui.mount({ plugin: 'usage-bar', surface, viewport: { columns, rows: 40 }, ...mounted } as never)
  return v
}

for (const surface of ['desktop', 'terminal'] as const) {
  for (const columns of [120, 70]) {
    test(`limit bars have no pace tick (${surface}, ${columns} columns)`, { timeoutMs: 30000 }, async ($, on) => {
      const v = await mountBar($, on, surface, columns, usage)
      expect(await v.find({ text: /5h/ }), 'the 5-hour label').toBeDefined()
      expect(await v.find({ text: /wk/ }), 'the weekly label').toBeDefined()
      const root = String(((await v.findAll({ text: /5h/ }))[0] as { text?: string } | undefined)?.text)
      // No pace tick on the limit bars; the percents stay at every width.
      expect(root).not.toContain('│')
      expect(root).toContain('20%')
      expect(root).toContain('90%')
      if (columns >= 100 && surface === 'terminal') {
        expect(root).toContain('5h ━───── 20%')
      }
    })
  }
}

// Six cells alone move in steps of 17%: half cells keep the line close to the printed percent.
test('terminal limit bars follow the percent to half a cell', { timeoutMs: 30000 }, async ($, on) => {
  const rateLimits = [
    { ...usage.rateLimits[0], percentUsed: 58 },
    { ...usage.rateLimits[1], percentUsed: 66 },
  ]
  const v = await mountBar($, on, 'terminal', 120, { ...usage, rateLimits })
  const root = String(((await v.findAll({ text: /5h/ }))[0] as { text?: string } | undefined)?.text)
  expect(root).toContain('5h ━━━╾── 58%')
  expect(root).toContain('wk ━━━━── 66%')
})
