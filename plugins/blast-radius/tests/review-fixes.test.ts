// Review round 1 (2026-12-06): each input the review found running unheld.

import { expect, test } from 'claude-code/testing'

import { WRITE_SCRIPT } from '../hooks/measure-ps'
import { classifyCmd, classifyPowerShell } from '../hooks/powershell'
import { parseParams, psSegments } from '../hooks/pslex'

const first = (command: string) => classifyPowerShell(command)[0] ?? null

test('1. a lone . is a path, not dot-sourcing, after the command; a value never swallows the next parameter', () => {
  expect(first('Remove-Item -Path . -Recurse')).toMatchObject({ kind: 'rm', targets: ['.'] })
  expect(first('ri -Path . -r')).toMatchObject({ kind: 'rm', targets: ['.'] })
  expect(first('Remove-Item -LiteralPath . -Recurse')).toMatchObject({ kind: 'rm', targets: ['.'] })
  expect(first('Remove-Item src -Include . -Recurse')).toMatchObject({ kind: 'rm', targets: ['src'] })
  expect(first('Remove-Item -Path -Recurse')).toMatchObject({ kind: 'rm' })
  expect(parseParams(psSegments('x -Path -Force')[0]!.words.slice(1), { valued: ['path'], switches: ['force'] }).named.get('force')).toBe(true)
  // Dot-sourcing at the command's own place still reads the script's name as what runs.
  expect(psSegments('. ./build.ps1')[0]?.words.map(word => word.text)).toEqual(['./build.ps1'])
})

test('2. a wildcard write is measured on what the wildcard matches', () => {
  expect(first('Set-Content *.md x')).toMatchObject({ kind: 'overwrite', paths: ['*.md'] })
  expect(first('Clear-Content src\\*.ts')).toMatchObject({ kind: 'overwrite', paths: ['src\\*.ts'] })
  expect(first('Add-Content *.txt x')).toMatchObject({ kind: 'overwrite', paths: ['*.txt'] })
  // The write scan tries the literal path, then the wildcard, as the files scan does.
  const own = WRITE_SCRIPT.slice(WRITE_SCRIPT.indexOf('foreach ($p in $list)'))
  expect(own).toContain('Find-Items')
  expect(own).not.toContain('Get-Item -LiteralPath $q')
})

test('3. a pipe into Remove-Item is held whatever its switches', () => {
  for (const command of ['Get-ChildItem -Recurse | Remove-Item', 'gci *.ts | ri', 'ls -r | rm', 'dir | del']) {
    expect({ command, risk: first(command) }).toMatchObject({ command, risk: { kind: 'rm', isFromInput: true } })
  }
})

test('4. a target in the registry or another non-file provider is held unmeasured', () => {
  for (const command of ['Remove-Item HKCU:\\Software\\Foo -Recurse', 'Remove-Item -Path HKLM:\\SOFTWARE\\App -Recurse -Force', 'Remove-Item Env:\\PATH -Force', 'Remove-Item Cert:\\CurrentUser\\My\\ABC -Force', 'Remove-Item Function:\\prompt -Force', 'Set-Content Env:\\X y', 'Remove-Item Registry::HKEY_CURRENT_USER\\Foo -Recurse']) {
    expect({ command, risk: first(command) }).toMatchObject({ command, risk: { kind: 'tool', tool: 'powershell' } })
  }
  // A drive letter is a file path.
  expect(first('Remove-Item C:\\work\\out -Recurse')).toMatchObject({ kind: 'rm' })
})

test('5. a command built at run time after & or ., and splatting, are held', () => {
  for (const command of ["& ('Remove'+'-Item') src -Recurse -Force", '& (gcm Remove-Item) src -Recurse -Force', '& $cmd src -Recurse -Force', '. $cmd src', "$p=@{Path='src';Recurse=$true;Force=$true}; Remove-Item @p", 'Set-Content @args', 'git @gitArgs']) {
    expect({ command, risk: first(command) }).toMatchObject({ command, risk: { kind: 'tool', tool: 'powershell' } })
  }
  expect(first('& git status')).toBeNull()
  expect(first('Write-Output @list')).toBeNull()
})

test('6. robocopy /mir and /purge, .NET deletes and writes, Start-Process and wsl are read', () => {
  expect(first('robocopy src dst /MIR')).toMatchObject({ kind: 'tool', tool: 'powershell' })
  expect(first('robocopy.exe C:\\a D:\\b /purge /e')).toMatchObject({ kind: 'tool', tool: 'powershell' })
  expect(classifyCmd('robocopy a b /mir')).toMatchObject([{ kind: 'tool', tool: 'powershell' }])
  expect(first('robocopy src dst /e')).toBeNull()
  for (const command of ["[System.IO.File]::Delete('a.txt')", "[IO.Directory]::Delete('out', $true)", "[System.IO.File]::WriteAllText('a.txt', 'x')", "[IO.File]::Move('a', 'b')", "(Get-Item a.txt).Delete()", "$f.Delete()"]) {
    expect({ command, risk: first(command) }).toMatchObject({ command, risk: { kind: 'tool', tool: 'powershell' } })
  }
  expect(first("[System.IO.File]::ReadAllText('a.txt')")).toBeNull()
  expect(first("Start-Process cmd -ArgumentList '/c rd /s /q build'")).toMatchObject({ kind: 'rm', targets: ['build'] })
  expect(first("Start-Process -FilePath powershell -ArgumentList '-Command','Remove-Item build -Recurse -Force' -Wait")).toMatchObject({ kind: 'rm', targets: ['build'] })
  expect(first("saps pwsh '-c git reset --hard'")).toMatchObject({ kind: 'git-reset' })
  expect(first('Start-Process notepad a.txt')).toBeNull()
  expect(first('wsl rm -rf build')).toMatchObject({ kind: 'rm', targets: ['build'] })
  expect(first('wsl -d Ubuntu -- git reset --hard')).toMatchObject({ kind: 'git-reset' })
  expect(first('wsl.exe --exec rm -rf /tmp/x')).toMatchObject({ kind: 'rm' })
  expect(first('wsl ls -la')).toBeNull()
})
