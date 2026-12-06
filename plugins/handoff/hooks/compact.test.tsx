import { expect, mock, test } from 'claude-code/testing'

const posix = (p: string) => p.split(String.fromCharCode(92)).join('/')

for (const surface of ['desktop', 'terminal'] as const) {
  test(`session.compact writes notes first, with no model call (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const files: Record<string, string> = {}
    let forks = 0
    let wroteBeforeCore = false
    on('session.start', async (_$, e) => ({ cwd: e.cwd }) as never)
    on('command.register', async () => ({ value: undefined }) as never)
    on('tool.register', async () => ({ value: { tool: 'mcp__handoff__refresh' } }) as never)
    mock.clock(on, { now: 1_000_000 })
    on('session.id', async () => ({ value: 'sid' }) as never)
    on('session.cwd', async () => ({ value: '/Users/test/vault' }) as never)
    on('session.usage', async () => ({ value: { context: { tokens: 100_000, window: 1_000_000 } } }) as never)
    on('model.fork', async () => {
      forks++
      return { value: { isAnswered: false, reason: 'refused' } } as never
    })
    on('fs.exists', async (_$, e) => ({ value: posix((e as { path: string }).path) in files }) as never)
    on('fs.write', async (_$, e) => {
      const { path, text } = e as { path: string; text: string }
      files[posix(path)] = text
      return { value: undefined } as never
    })
    on('fs.read', async (_$, e) => ({ value: files[posix((e as { path: string }).path)] ?? '' }) as never)
    on('process.run', async () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }) as never)
    on('store.get', async () => ({ value: undefined }) as never)
    on('store.set', async () => ({ value: undefined }) as never)
    on('session.compact', async () => {
      wroteBeforeCore = Object.keys(files).some(k => k.includes('/.claude/handoffs/') && k.endsWith('-precompact.md'))
      return { messages: [{ role: 'user', text: 'summary', toolUses: [] }] } as never
    })

    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    const messages = [
      { role: 'user', text: 'Build a refresh mod with key sk-abcdefghijklmnopqrstuvwxyz', toolUses: [] },
      { role: 'assistant', text: 'See https://claude.ai/artifact/abc', toolUses: [] },
    ]

    await $.session.compact({ trigger: 'auto', messages } as never)
    const note = Object.entries(files).find(([k]) => k.endsWith('-precompact.md'))
    expect(note?.[1] ?? '', 'notes saved').toContain('Build a refresh mod')
    expect(note?.[1] ?? '', 'link kept').toContain('https://claude.ai/artifact/abc')
    expect(note?.[1] ?? '', 'secret removed').not.toContain('sk-abcdefghij')
    expect(wroteBeforeCore, 'notes written before compaction runs').toBe(true)
    expect(forks, 'no model call').toBe(0)
  })
}
