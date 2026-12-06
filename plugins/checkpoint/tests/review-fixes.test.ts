// Review round 1 for checkpoint (2026-12-06): each finding as a test. The scripts themselves are run by the real
// powershell.exe in windows-scripts.check.mjs; here the stub answers as that script does (world.ts psJob).

import { expect, test } from 'claude-code/testing'

import { isPsReadOnly } from '../hooks/pslex'
import { setLang } from '../hooks/lang'
import { jobData, prompt, savedAt, start, stub, tool, world } from './world'

test('C1. a snapshot outside a repo on Windows succeeds although the private index is never there first', async ($, on) => {
  setLang('en')
  const w = world({ answers: { ...world().answers, 'rev-parse --show-toplevel': { exitCode: 128 } } })
  stub(on, w)
  await start($)
  await prompt($)
  await tool($, { tool: 'PowerShell', command: 'Set-Content notes.txt x' })

  expect(w.log.some(line => line.startsWith('toast:'))).toBe(false)
  expect(savedAt(w)).toBeGreaterThan(-1)
  expect(savedAt(w)).toBeLessThan(w.log.indexOf('tool:PowerShell'))
})

test('I2. a PowerShell line that calls a method or writes through git --output is a write', () => {
  for (const command of ['Get-ChildItem *.tmp | ForEach-Object Delete', 'gci *.tmp | % Delete', 'Get-Item a.txt | ForEach-Object -MemberName MoveTo -ArgumentList b.txt', 'git log --output=x.txt', 'git diff --output x.txt', 'gci | % -Process { $_.Delete() }']) {
    expect({ command, read: isPsReadOnly(command) }).toEqual({ command, read: false })
  }
  for (const command of ['gci | % { $_.Name }', 'Get-ChildItem | ForEach-Object -Process { $_.Length }', 'git log -3', 'git diff --stat']) {
    expect({ command, read: isPsReadOnly(command) }).toEqual({ command, read: true })
  }
})

test('I4. the shadow repo leaves .env files out', async ($, on) => {
  const w = world({ answers: { ...world().answers, 'rev-parse --show-toplevel': { exitCode: 128 }, 'rev-parse --git-dir': { exitCode: 128 } } })
  stub(on, w)
  await start($)
  await prompt($)
  await tool($, { tool: 'PowerShell', command: 'Set-Content notes.txt x' })
  const write = w.runs.find(run => run.key === 'ps:write')

  expect(jobData(write?.init).text.split('\n')).toContain('.env*')
})

const REF = 'refs/checkpoints/k/chat-a/1'
const LIST = { stdout: `${REF}\tcommit1\t1796557000\ttidy the notes\n` }

for (const surface of ['terminal', 'desktop'] as const) {
  test(`I3. undo leaves a file it did not save this time (grown past 5 MB, now ignored) and says so (${surface})`, async ($, on) => {
    setLang('en')
    const w = world({
      disk: ['C:/Users/me/My Work/app/data.csv'],
      answers: { ...world().answers, 'for-each-ref': LIST, 'diff --name-status': { stdout: 'D\0data.csv\0M\0src/a.ts\0' }, 'diff --numstat': { stdout: '2\t1\tsrc/a.ts\0' }, 'rev-list': { stdout: '0\n' } },
    })
    stub(on, w)
    await start($, surface)
    await $.command.run({ command: 'checkpoints', args: '' } as never)
    const ui = await ($ as any).ui.mount({ plugin: 'checkpoint', component: 'Pane', requestId: 'checkpoints', surface, viewport: { columns: 44, rows: 40 }, props: { title: 'Restore points', isFocused: true, bodyColumns: 40, placement: 'dock', scroll: { top: 0, bodyRows: 30, rows: 30 }, view: {} } })
    await ui.press({ key: `cp-undo-${REF}` })
    const card = JSON.stringify(await ui.drawn())
    expect(card).toContain('data.csv')
    expect(card).toContain('left as it is')
    expect(card).toContain('1 file will change')
    await ui.press({ key: 'cp-confirm' })
    const restored = w.runs.filter(run => run.key === 'restore').flatMap(run => run.argv)

    expect(restored).toContain(':(literal)src/a.ts')
    expect(restored).not.toContain(':(literal)data.csv')
  })
}

test('I1. an undo that cannot remove a file (held open) says it stopped partway, never that it worked', async ($, on) => {
  setLang('en')
  const w = world({
    disk: ['C:/Users/me/My Work/app/new.txt'],
    locked: ['C:/Users/me/My Work/app/new.txt'],
    answers: { ...world().answers, 'for-each-ref': LIST, 'diff --name-status': { stdout: 'A\0new.txt\0' }, 'diff --numstat': { stdout: '0\t3\tnew.txt\0' }, 'rev-list': { stdout: '0\n' } },
  })
  stub(on, w)
  await start($)
  await $.command.run({ command: 'checkpoints', args: '' } as never)
  const ui = await ($ as any).ui.mount({ plugin: 'checkpoint', component: 'Pane', requestId: 'checkpoints', surface: 'terminal', viewport: { columns: 84, rows: 40 }, props: { title: 'Restore points', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { top: 0, bodyRows: 30, rows: 30 }, view: {} } })
  await ui.press({ key: `cp-undo-${REF}` })
  await ui.press({ key: 'cp-confirm' })
  const after = JSON.stringify(await ui.drawn())

  expect(after).toContain('stopped partway')
  expect(after).not.toContain('Restored')
})

