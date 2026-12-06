import { expect, test } from 'claude-code/testing'

import { isTooBroad, sameForm } from '../hooks/git'
import { isPsReadOnly } from '../hooks/pslex'
import { setLang } from '../hooks/lang'
import { prompt, savedAt, start, stub, tool, world } from './world'

const WRITES = [
  "Set-Content -Path 'C:\\Users\\me\\My Work\\app\\notes.txt' -Value x",
  "'x' > notes.txt",
  'Remove-Item -Recurse -Force build',
  'npm install',
  'git checkout -- .',
  "Copy-Item a.txt 'b c.txt'",
]

test('PowerShell read-only detection: reads are reads, anything that may write is not', () => {
  for (const command of ['Get-ChildItem -Recurse', 'Get-Content notes.txt', 'Select-String -Path *.ts -Pattern x', 'gci | Select-Object -First 3', 'git status; git log -3']) {
    expect({ command, read: isPsReadOnly(command) }).toEqual({ command, read: true })
  }
  for (const command of WRITES) expect({ command, read: isPsReadOnly(command) }).toEqual({ command, read: false })
})

for (const command of WRITES) {
  test(`a PowerShell write takes the snapshot first: ${command}`, async ($, on) => {
    const w = world()
    stub(on, w)
    await start($)
    await prompt($)
    await tool($, { tool: 'PowerShell', command })

    expect(savedAt(w)).toBeGreaterThan(-1)
    expect(savedAt(w)).toBeLessThan(w.log.indexOf('tool:PowerShell'))
  })
}

test('a read-only PowerShell command takes no snapshot; the next write does', async ($, on) => {
  const w = world()
  stub(on, w)
  await start($)
  await prompt($)
  await tool($, { tool: 'PowerShell', command: 'Get-ChildItem -Recurse' })
  expect(savedAt(w)).toBe(-1)
  await tool($, { tool: 'PowerShell', command: 'Set-Content notes.txt x' })
  expect(savedAt(w)).toBeLessThan(w.log.lastIndexOf('tool:PowerShell'))
  expect(w.log.filter(line => line === 'run:update-ref')).toHaveLength(1)
})

test('Bash writes and file tools still snapshot first, once per turn', async ($, on) => {
  const w = world({ cwd: '/work/app', env: { HOME: '/home/me' }, answers: { ...world().answers, 'rev-parse --show-toplevel': { stdout: '/work/app\n/work/app/.git\n' } } })
  stub(on, w)
  await start($)
  await prompt($)
  await tool($, { tool: 'Bash', command: 'ls' })
  expect(savedAt(w)).toBe(-1)
  await tool($, { tool: 'Edit', file_path: '/work/app/a.ts', old_string: 'a', new_string: 'b' })
  await tool($, { tool: 'Bash', command: 'rm a.txt' })
  expect(savedAt(w)).toBeLessThan(w.log.indexOf('tool:Edit'))
  expect(w.log.filter(line => line === 'run:update-ref')).toHaveLength(1)
  // Off Windows the file jobs stay rm and cp, never PowerShell.
  expect(w.runs.some(run => run.key.startsWith('ps:'))).toBe(false)
})

test('on Windows the file jobs run as PowerShell, paths with spaces passed as data', async ($, on) => {
  const w = world()
  stub(on, w)
  await start($)
  await prompt($)
  await tool($, { tool: 'PowerShell', command: 'Set-Content notes.txt x' })

  expect(w.runs.some(run => ['rm', 'cp', 'sh', 'find'].includes(run.argv[0] ?? ''))).toBe(false)
  const copy = w.runs.find(run => run.key === 'ps:copy')
  expect(copy?.argv.slice(0, 6)).toEqual(['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand'])
  const data = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(copy?.init?.stdin ?? ''), c => c.charCodeAt(0))))
  expect(data.from).toBe('C:/Users/me/My Work/app/.git/index')
  expect(w.runs.find(run => run.key === 'ps:remove')).toBeDefined()
})

test('outside a repo on Windows the shadow repo lives under %LOCALAPPDATA%\\claude-checkpoint', async ($, on) => {
  const w = world({ answers: { ...world().answers, 'rev-parse --show-toplevel': { exitCode: 128 }, 'rev-parse --git-dir': { exitCode: 128 } } })
  stub(on, w)
  await start($)
  await prompt($)
  await tool($, { tool: 'PowerShell', command: 'Set-Content notes.txt x' })

  const init = w.runs.find(run => run.key === 'init')
  expect(init?.argv.at(-1)).toMatch(/^C:\/Users\/me\/AppData\/Local\/claude-checkpoint\/.+\.git$/)
  expect(w.runs.find(run => run.key === 'ps:write')).toBeDefined()
  expect(savedAt(w)).toBeLessThan(w.log.indexOf('tool:PowerShell'))
})

test('Windows folders too broad for a shadow copy are known with backslashes and in any case', () => {
  const home = 'C:\\Users\\me'
  for (const cwd of ['C:\\Users\\me', 'c:\\users\\ME\\', 'C:\\Users\\me\\Downloads', 'C:\\Users\\me\\OneDrive\\Documents', 'C:\\', 'D:/', '\\\\server\\share']) {
    expect({ cwd, broad: isTooBroad(cwd, home, true) }).toEqual({ cwd, broad: true })
  }
  expect(isTooBroad('C:\\Users\\me\\My Work\\app', home, true)).toBe(false)
  expect(isTooBroad('/home/me/Downloads', '/home/me', false)).toBe(true)
  expect(isTooBroad('/home/me/code/app', '/home/me', false)).toBe(false)
  expect(sameForm('C:\\Users\\Me\\My Work\\', true)).toBe('c:/users/me/my work')
})

test('a failed snapshot says so in a toast, and the write still runs', async ($, on) => {
  setLang('en')
  const w = world({ failing: ['commit-tree'] })
  stub(on, w)
  await start($)
  await prompt($)
  const result = await tool($, { tool: 'PowerShell', command: 'Set-Content notes.txt x' })

  expect(result.deny).toBeUndefined()
  const toast = w.log.findIndex(line => line.startsWith('toast:Couldn\'t save a restore point'))
  expect(toast).toBeGreaterThan(-1)
  expect(toast).toBeLessThan(w.log.indexOf('tool:PowerShell'))
})

test('a state store that fails on read still takes the snapshot before the write', async ($, on) => {
  const w = world()
  stub(on, w)
  // switches.json that throws on read breaks nothing; a store that throws on read breaks the hook's own read.
  on('state.get', (_: any, e: any, next: any) => {
    if (e.key === 'isEnabled') throw new Error('state broke')

    return next(e)
  })
  await start($)
  await prompt($)
  await tool($, { tool: 'PowerShell', command: 'Set-Content notes.txt x' })

  expect(savedAt(w)).toBeGreaterThan(-1)
  expect(savedAt(w)).toBeLessThan(w.log.indexOf('tool:PowerShell'))
})

test('switched off in /mods: no snapshot; a broken switches.json leaves it on', async ($, on) => {
  const path = 'C:/Users/me/.claude/mods/switches.json'
  const w = world({ files: { [path]: JSON.stringify({ checkpoint: false }) } })
  stub(on, w)
  await start($)
  await prompt($)
  await tool($, { tool: 'PowerShell', command: 'Set-Content notes.txt x' })
  expect(savedAt(w)).toBe(-1)

  w.files[path] = '{ broken'
  await prompt($)
  await tool($, { tool: 'PowerShell', command: 'Set-Content notes.txt y' })
  expect(savedAt(w)).toBeGreaterThan(-1)
})

// Two turns' restore points, newest first, as for-each-ref prints them; the second has a long prompt.
const REFS = [
  'refs/checkpoints/k/chat-a/2\tcommit2\t1796558000\tmake the settings page read its values from the shared store and drop the old cache',
  'refs/checkpoints/k/chat-a/1\tcommit1\t1796557000\ttidy the notes',
].join('\n')

for (const surface of ['terminal', 'desktop'] as const) {
  test(`the restore points pane and its confirm card fit a narrow pane (${surface})`, async ($, on) => {
    setLang('en')
    const w = world({ answers: { ...world().answers, 'for-each-ref': { stdout: `${REFS}\n` }, 'diff --name-status': { stdout: 'M\0src/settings page.ts\0A\0src/new file.ts\0' }, 'diff --numstat': { stdout: '3\t1\tsrc/settings page.ts\0' }, 'rev-list': { stdout: '0\n' } } })
    stub(on, w)
    await start($, surface)
    await $.command.run({ command: 'checkpoints', args: '' } as never)
    for (const columns of [36, 80]) {
      const ui = await ($ as any).ui.mount({
        plugin: 'checkpoint', component: 'Pane', requestId: 'checkpoints', surface,
        viewport: { columns: columns + 4, rows: 40 },
        props: { title: 'Restore points', isFocused: true, bodyColumns: columns, placement: 'dock', scroll: { top: 0, bodyRows: 30, rows: 30 }, view: {} },
      })
      const text = JSON.stringify(await ui.drawn())
      expect(text).toContain('tidy the notes')
      expect(await ui.findAll({ type: 'Button' })).toHaveLength(2)
      if (surface === 'desktop') {
        const widths = [...text.matchAll(/"width":(\d+)/g)].map(match => Number(match[1]))
        // A drawing never asks for more than the pane has, past the 240 px floor.
        expect(Math.max(...widths)).toBeLessThanOrEqual(Math.max(240, columns * 9))
      }
      await ui.press({ key: 'cp-undo-refs/checkpoints/k/chat-a/1' })
      const card = JSON.stringify(await ui.drawn())
      expect(card).toContain('Restore files')
      expect(await ui.find({ key: 'cp-confirm' })).toBeDefined()
      expect(await ui.find({ key: 'cp-cancel' })).toBeDefined()
      await ui.press({ key: 'cp-cancel' })
      await ui.unmount()
    }
  })
}
