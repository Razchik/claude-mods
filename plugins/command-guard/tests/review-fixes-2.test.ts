// Review round 2 (2026-12-06): script blocks run with & or ., and ForEach-Object member calls and git --output.

import { expect, test } from 'claude-code/testing'

import { classifyPowerShell } from '../hooks/powershell'
import { isPsReadOnly } from '../hooks/pslex'

test('a script block run with & or . that only reads is not held', () => {
  for (const command of ['& { Get-ChildItem }', '& { git status }', '. { gci }', 'Get-Process | & { process { $_ } }', '1..3 | . { process { $_ } }']) {
    expect({ command, risks: classifyPowerShell(command) }).toEqual({ command, risks: [] })
  }
  expect(isPsReadOnly('& { Get-ChildItem }')).toBe(true)
})

test('a script block that deletes is held once, for what it deletes', () => {
  expect(classifyPowerShell('& { Remove-Item src -Recurse -Force }')).toMatchObject([{ kind: 'rm', targets: ['src'] }])
  expect(classifyPowerShell('& { Remove-Item src -Recurse -Force }')).toHaveLength(1)
  // An expression after & is still a command only known at run time.
  expect(classifyPowerShell("& ('Remove'+'-Item') src -Recurse -Force")).toMatchObject([{ kind: 'tool', tool: 'powershell' }])
})

test('ForEach-Object calling a member is held; with script blocks it is read as they are', () => {
  for (const command of ['Get-ChildItem *.tmp | ForEach-Object Delete', 'gci *.tmp | % Delete', 'Get-Item a.txt | ForEach-Object -MemberName MoveTo -ArgumentList b.txt']) {
    expect({ command, risk: classifyPowerShell(command)[0] ?? null }).toMatchObject({ command, risk: { kind: 'tool', tool: 'powershell' } })
    expect({ command, read: isPsReadOnly(command) }).toEqual({ command, read: false })
  }
  expect(classifyPowerShell('gci | % { $_.Name }')).toEqual([])
  expect(classifyPowerShell('Get-ChildItem | ForEach-Object -Process { $_.Length }')).toEqual([])
})

test('git --output writes the file it names', () => {
  expect(classifyPowerShell('git log --output=x.txt')).toMatchObject([{ kind: 'overwrite', paths: ['x.txt'] }])
  expect(classifyPowerShell('git diff --output x.txt')).toMatchObject([{ kind: 'overwrite', paths: ['x.txt'] }])
  expect(isPsReadOnly('git log --output=x.txt')).toBe(false)
  expect(classifyPowerShell('git log --oneline -5')).toEqual([])
})
