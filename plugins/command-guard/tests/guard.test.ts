import { expect, test } from 'claude-code/testing'

import { setLang } from '../hooks/lang'
import { BUILD_SCAN, NOTES_WRITE, RESET_NUMSTAT, RESET_STATUS, SURFACES, keyOf, mountBand, pass, start, stub, world } from './world'
import type { World } from './world'

const call = ($: any, tool: string, command: string) => $.tool.call({ tool, command }) as Promise<any>

// What each risky form needs measured so the card has something to show.
const SCANS: Record<string, string> = {
  'ps-files': BUILD_SCAN,
  'ps-write': NOTES_WRITE,
  'git status --porcelain': RESET_STATUS,
  'git diff --numstat HEAD': RESET_NUMSTAT,
  'git rev-parse --abbrev-ref HEAD': 'main\n',
  'git rev-parse --verify --quiet origin/main': 'abc\n',
  'git log --oneline --no-decorate HEAD..origin/main': 'abc123 their work\n',
  'git clean -n -dx --': 'Would remove scratch.txt\n',
  "git clean -n -dx -- ": 'Would remove scratch.txt\n',
}

/** Starts the call, draws the band, presses Keep my work, and answers what Claude was told and what the band showed. */
async function heldThenKept($: any, w: World, input: { tool: string; command: string; surface: string; columns?: number }) {
  const pending = call($, input.tool, input.command)
  await pass(w, 0)
  const ui = await mountBand($, input.surface, input.columns)
  const drawn = JSON.stringify(await ui.drawn())
  await ui.press({ key: 'cancel' })
  await pass(w)

  return { result: await pending, drawn }
}

const HELD_FORMS = [
  'Remove-Item -Recurse -Force build',
  'rm -r -fo build',
  'del -Recurse -Force build',
  'rd build -Recurse -Force',
  'cmd /c rd /s /q build',
  'Set-Content -Path notes.txt -Value x',
  "'x' | Out-File notes.txt",
  "'x' > notes.txt",
  "'x' >> notes.txt",
  'Add-Content notes.txt x',
  'Clear-Content notes.txt',
  'Move-Item draft.txt notes.txt',
  'git reset --hard',
  'git.exe reset --hard',
  '& git reset --hard',
  'git push --force',
  'git push -f',
  'git push --force-with-lease',
  'git push origin +main',
  'git clean -fdx',
  'Set-Location .; Remove-Item build `\n -Recurse -Force',
  'Remove-ItemProperty -Path HKCU:\\Software\\App -Name Key',
  'Format-Volume -DriveLetter D',
]

for (const command of HELD_FORMS) {
  test(`PowerShell: held, and Keep my work refuses it: ${command.replace(/\n/g, '\\n')}`, { timeoutMs: 30000 }, async ($, on) => {
    setLang('en')
    const w = world({ answers: SCANS, folders: ['C:/Users/me/My Work/app/.'] })
    stub(on, w)
    await start($)
    const { result, drawn } = await heldThenKept($, w, { tool: 'PowerShell', command, surface: 'desktop' })

    expect(drawn).toContain('Keep my work')
    expect(result.deny).toMatch(/Command Guard held this command and did not run it: the user pressed Keep my work/)
    expect(w.ran).toHaveLength(0)
    // Measured with PowerShell or git, never bash.
    expect(w.runs.some(run => run.argv[0] === 'bash')).toBe(false)
  })
}

for (const surface of SURFACES) {
  test(`PowerShell Remove-Item: the card lists the files, measured by powershell.exe with the path as data (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    setLang('en')
    const w = world({ answers: SCANS })
    stub(on, w)
    await start($, surface)
    const { result, drawn } = await heldThenKept($, w, { tool: 'PowerShell', command: "Remove-Item -LiteralPath 'C:\\My Work\\build dir' -Recurse -Force", surface })

    expect(drawn).toContain('Run anyway')
    expect(drawn).toContain('app.js')
    const scan = w.runs.find(run => keyOf(run.argv) === 'ps-files')
    expect(scan?.argv.slice(0, 6)).toEqual(['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand'])
    expect(JSON.parse(scan?.env?.BR_PATHS ?? '[]')).toEqual(['C:\\My Work\\build dir'])
    expect(scan?.cwd).toBe('C:\\Users\\me\\My Work\\app')
    expect(result.deny).toMatch(/delete 3 files/)
  })

  test(`PowerShell Run anyway lets the command run (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    setLang('en')
    const w = world({ answers: SCANS })
    stub(on, w)
    await start($, surface)
    const pending = call($, 'PowerShell', 'Remove-Item -Recurse -Force build')
    await pass(w, 0)
    const ui = await mountBand($, surface)
    await ui.press({ key: 'run' })
    await pass(w, 2000)
    const result = await pending

    expect(result.deny).toBeUndefined()
    expect(w.ran).toMatchObject([{ tool: 'PowerShell', command: 'Remove-Item -Recurse -Force build' }])
  })

  test(`the card sits above another mod's row, with both buttons, in a narrow band (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    setLang('en')
    const w = world({ answers: SCANS })
    stub(on, w)
    await start($, surface)
    const pending = call($, 'PowerShell', "'x' > notes.txt")
    await pass(w, 0)
    for (const columns of [40, 80]) {
      const ui = await mountBand($, surface, columns)
      const tree: any = await ui.drawn()
      const text = JSON.stringify(tree)
      expect(text).toContain('another mod')
      expect(text.indexOf('Keep my work')).toBeLessThan(text.indexOf('another mod'))
      expect(await ui.find({ key: 'run' })).toBeDefined()
      expect(await ui.find({ key: 'cancel' })).toBeDefined()
      if (surface === 'desktop') {
        // Svg parts never ask for more than the band has (300 px is the card's floor).
        const widths = [...text.matchAll(/"width":(\d+)/g)].map(match => Number(match[1]))
        expect(Math.max(...widths)).toBeLessThanOrEqual(Math.max(300, (columns - 6) * 8))
      }
    }
    const ui = await mountBand($, surface)
    await ui.press({ key: 'cancel' })
    await pass(w)
    await pending
  })
}

test('read-only PowerShell runs with no card and no measuring', async ($, on) => {
  const w = world({ answers: SCANS })
  stub(on, w)
  await start($)
  for (const command of ['Get-ChildItem -Recurse', 'Get-Content notes.txt', "Select-String -Path *.ts -Pattern 'Remove-Item -Recurse -Force'", 'git status']) {
    const result = await call($, 'PowerShell', command)
    expect(result.deny).toBeUndefined()
  }
  expect(w.ran).toHaveLength(4)
  expect(w.runs.filter(run => run.argv[0] !== 'sleep')).toHaveLength(0)
})

test('a PowerShell delete that would lose nothing runs with no card', async ($, on) => {
  const w = world({ answers: { 'ps-files': 'H 0 0 0\r\n' } })
  stub(on, w)
  await start($)
  const result = await call($, 'PowerShell', 'Remove-Item -Recurse -Force missing')

  expect(result.deny).toBeUndefined()
  expect(w.ran).toHaveLength(1)
})

test('fail closed: a PowerShell scan that cannot run holds the command (no PowerShell, a crash)', { timeoutMs: 30000 }, async ($, on) => {
  setLang('en')
  const w = world({ failing: ['throw:ps-files'] })
  stub(on, w)
  await start($)
  const { result, drawn } = await heldThenKept($, w, { tool: 'PowerShell', command: 'Remove-Item -Recurse -Force build', surface: 'terminal' })

  expect(drawn).toContain('Keep my work')
  expect(result.deny).toBeDefined()
  expect(w.ran).toHaveLength(0)
})

test('fail closed: a guard that throws refuses a risky PowerShell command and lets a read through', async ($, on) => {
  const w = world({ cwd: '' })
  stub(on, w)
  await start($)
  const risky = await call($, 'PowerShell', 'Remove-Item -Recurse -Force build')
  const read = await call($, 'PowerShell', 'Get-ChildItem')

  expect(risky.deny).toMatch(/could not finish checking/)
  expect(read.deny).toBeUndefined()
  expect(w.ran).toMatchObject([{ command: 'Get-ChildItem' }])
})

test('nobody to answer: a risky PowerShell command is refused at once', async ($, on) => {
  const w = world({ answers: SCANS, surfaces: [] })
  stub(on, w)
  await start($)
  const result = await call($, 'PowerShell', 'git reset --hard')

  expect(result.deny).toMatch(/refused this command without running it/)
  expect(w.ran).toHaveLength(0)
})

test('switched off in /mods: nothing is held, Bash or PowerShell', async ($, on) => {
  const w = world({ answers: SCANS, files: { 'C:/Users/me/.claude/mods/switches.json': JSON.stringify({ 'command-guard': false }) } })
  stub(on, w)
  await start($)
  const ps = await call($, 'PowerShell', 'Remove-Item -Recurse -Force build')
  const bash = await call($, 'Bash', 'rm -rf build')

  expect([ps.deny, bash.deny]).toEqual([undefined, undefined])
  expect(w.ran).toHaveLength(2)
})

test('a broken switches.json leaves the guard on', { timeoutMs: 30000 }, async ($, on) => {
  setLang('en')
  const w = world({ answers: SCANS, files: { 'C:/Users/me/.claude/mods/switches.json': '{ not json' } })
  stub(on, w)
  await start($)
  const { result } = await heldThenKept($, w, { tool: 'PowerShell', command: 'Remove-Item -Recurse -Force build', surface: 'desktop' })

  expect(result.deny).toBeDefined()
})

test('Bash is still held, and measured with bash', { timeoutMs: 30000 }, async ($, on) => {
  setLang('en')
  const w = world({ cwd: '/work/app', env: { HOME: '/home/me' }, answers: { 'bash-files': BUILD_SCAN.replace(/\r/g, '') } })
  stub(on, w)
  await start($)
  const { result, drawn } = await heldThenKept($, w, { tool: 'Bash', command: 'rm -rf build', surface: 'terminal' })

  expect(drawn).toContain('Keep my work')
  expect(result.deny).toMatch(/delete 3 files/)
  expect(w.runs.some(run => run.argv[0] === 'bash')).toBe(true)
})
