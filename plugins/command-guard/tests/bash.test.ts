// Added 2026-12-07 (T17): a bare `bash` is not on the PATH of a Windows host, so the scans found no shell and a
// plain `rm` or `> file` was held as "could not measure it". The guard now looks for Git Bash.

import { expect, test } from 'claude-code/testing'

import { bashCandidates } from '../hooks/bash'
import { setLang } from '../hooks/lang'
import { BUILD_SCAN, mountBand, pass, start, stub, world } from './world'
import type { World } from './world'

const GIT_BASH = 'C:\\Program Files\\Git\\bin\\bash.exe'
const WINDOWS = { OS: 'Windows_NT', USERPROFILE: 'C:\\Users\\me', ProgramFiles: 'C:\\Program Files' }
const SCAN = { 'bash-files': BUILD_SCAN.replace(/\r/g, '') }

const call = ($: any, command: string) => $.tool.call({ tool: 'Bash', command }) as Promise<any>

/** Holds `rm -rf build`, presses Keep my work, and answers what Claude was told, the band, and the shells that ran. */
async function heldBash($: any, w: World) {
  const pending = call($, 'rm -rf build')
  await pass(w, 0)
  const ui = await mountBand($, 'terminal')
  const drawn = JSON.stringify(await ui.drawn())
  await ui.press({ key: 'cancel' })
  await pass(w)

  return { result: await pending, drawn, bashes: w.runs.map(run => run.argv[0]).filter(exe => /bash/i.test(exe ?? '')) }
}

test('Windows: with bash off the PATH, the scan runs in Git Bash from Program Files', { timeoutMs: 30000 }, async ($, on) => {
  setLang('en')
  const w = world({ env: WINDOWS, files: { 'C:/Program Files/Git/bin/bash.exe': '' }, isBashOffPath: true, answers: SCAN })
  stub(on, w)
  await start($)
  const { result, bashes } = await heldBash($, w)

  expect(result.deny).toMatch(/delete 3 files/)
  expect(result.deny).not.toMatch(/could not|bash/i)
  expect(bashes).toEqual([GIT_BASH])
})

test('Windows: CLAUDE_CODE_GIT_BASH_PATH is the first place looked', { timeoutMs: 30000 }, async ($, on) => {
  setLang('en')
  const mine = 'D:\\tools\\git\\bin\\bash.exe'
  const w = world({
    env: { ...WINDOWS, CLAUDE_CODE_GIT_BASH_PATH: mine },
    files: { 'D:/tools/git/bin/bash.exe': '', 'C:/Program Files/Git/bin/bash.exe': '' },
    isBashOffPath: true,
    answers: SCAN,
  })
  stub(on, w)
  await start($)
  const { bashes } = await heldBash($, w)

  expect(bashes).toEqual([mine])
})

test('Windows: Git installed elsewhere is found from where git.exe is', { timeoutMs: 30000 }, async ($, on) => {
  setLang('en')
  const w = world({ env: WINDOWS, gitAt: 'D:\\Apps\\Git\\cmd\\git.exe\r\n', files: { 'D:/Apps/Git/bin/bash.exe': '' }, isBashOffPath: true, answers: SCAN })
  stub(on, w)
  await start($)
  const { result, bashes } = await heldBash($, w)

  expect(result.deny).toMatch(/delete 3 files/)
  expect(bashes).toEqual(['D:\\Apps\\Git\\bin\\bash.exe'])
})

test('Windows with no Git Bash anywhere: held as unmeasured, said in words, never run or crashed', { timeoutMs: 30000 }, async ($, on) => {
  setLang('en')
  const w = world({ env: WINDOWS, isBashOffPath: true })
  stub(on, w)
  await start($)
  const { result, drawn } = await heldBash($, w)

  expect(w.ran).toHaveLength(0)
  expect(result.deny).toBeDefined()
  expect(drawn).toContain('Keep my work')
  expect(drawn).toContain('Git for Windows')
})

test('macOS and Linux: the plain bash is used and nothing is searched for', { timeoutMs: 30000 }, async ($, on) => {
  setLang('en')
  const w = world({ cwd: '/work/app', env: { HOME: '/home/me' }, answers: SCAN })
  stub(on, w)
  await start($)
  const { bashes } = await heldBash($, w)

  expect(bashes).toEqual(['bash'])
  expect(w.runs.some(run => run.argv[0] === 'where.exe')).toBe(false)
})

test('a plain command is never held or measured, whatever bash is', async ($, on) => {
  const w = world({ env: WINDOWS, isBashOffPath: true })
  stub(on, w)
  await start($)
  const ls = await call($, 'ls -la && git status')
  const ps = await $.tool.call({ tool: 'PowerShell', command: 'Get-ChildItem | Select-Object -First 3' })

  expect([ls.deny, ps.deny]).toEqual([undefined, undefined])
  expect(w.ran).toHaveLength(2)
  expect(w.runs.some(run => /bash/i.test(run.argv[0] ?? ''))).toBe(false)
})

test('candidates: the git folder first, then the usual install folders, bin before usr\\bin', () => {
  const env = { ProgramFiles: 'C:\\Program Files\\', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }

  expect(bashCandidates(env, 'D:\\Apps\\Git\\cmd\\git.exe')).toEqual([
    'D:\\Apps\\Git\\bin\\bash.exe',
    'D:\\Apps\\Git\\usr\\bin\\bash.exe',
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
    'C:\\Users\\me\\AppData\\Local\\Programs\\Git\\bin\\bash.exe',
    'C:\\Users\\me\\AppData\\Local\\Programs\\Git\\usr\\bin\\bash.exe',
  ])
  expect(bashCandidates({}, 'C:\\Windows\\System32\\git.exe')).toEqual([])
})
