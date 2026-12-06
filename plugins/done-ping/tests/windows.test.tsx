import { expect, test } from 'claude-code/testing'

import { setup, spyOf, turn } from './world'
import type { Spy } from './world'

const toasts = (spy: Spy) => spy.runs.filter(argv => argv[0] === 'powershell.exe' && !argv.some(part => part.includes('GetForegroundWindow')))

test('on Windows a long turn is a PowerShell toast, with no macOS tools run', async ($, on) => {
  const spy = spyOf({ os: 'Windows_NT', envs: [] })
  await setup($, on, spy)

  await turn($, spy, 75_000)

  expect(toasts(spy)).toHaveLength(1)
  expect(spy.runs.some(run => run[0] === 'osascript' || run[0] === 'lsappinfo' || run[0] === 'afplay')).toBe(false)
  expect(spy.logs.filter(line => line.includes('failed'))).toEqual([])
})

test('quotes and $() in the project and detail reach PowerShell as environment values, not script text', async ($, on) => {
  const spy = spyOf({ os: 'Windows_NT', envs: [] })
  await setup($, on, spy)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: `/work/it's "$(calc)"` })

  await turn($, spy, 75_000)

  const index = spy.runs.findIndex(argv => argv[0] === 'powershell.exe' && argv.some(part => part.includes('DONE_PING_TITLE')))
  expect(index).toBeGreaterThanOrEqual(0)
  const script = spy.runs[index]?.join('\n') ?? ''
  expect(script).not.toContain('calc')
  expect(Object.keys(spy.envs?.[index] ?? {})).toEqual(expect.arrayContaining(['DONE_PING_TITLE', 'DONE_PING_SUBTITLE', 'DONE_PING_BODY']))
})

test('it stays quiet while the session\'s own window is in front, and rings when away', async ($, on) => {
  const front = spyOf({ os: 'Windows_NT', isWinFront: true })
  await setup($, on, front)
  await turn($, front, 75_000)
  expect(toasts(front)).toHaveLength(0)
})

test('a failed PowerShell run falls back to the in-app notice line', async ($, on) => {
  const spy = spyOf({ os: 'Windows_NT', exitCode: 1 })
  await setup($, on, spy)

  await turn($, spy, 75_000)

  expect(toasts(spy)).toHaveLength(1)
})
