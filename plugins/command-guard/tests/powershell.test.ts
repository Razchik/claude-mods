import { expect, test } from 'claude-code/testing'

import { classify, classifyAll } from '../hooks/classify'
import { classifyCmd, classifyPowerShell } from '../hooks/powershell'
import { isPsReadOnly, psSegments } from '../hooks/pslex'

const first = (command: string) => classifyPowerShell(command)[0] ?? null

test('Remove-Item and its aliases with -Recurse or -Force are held', () => {
  for (const command of [
    'Remove-Item -Recurse -Force build',
    'Remove-Item build -Recurse',
    'Remove-Item -Path build -Force',
    'rm -r -fo build',
    'rm -Recurse build',
    'del -Recurse -Force build',
    'ri build -r -fo',
    'rd build -Recurse -Force',
    'rmdir -r -fo build',
    'erase -fo build',
    'Microsoft.PowerShell.Management\\Remove-Item build -Recurse',
    'rm -rf build',
    'Remove-Item build –Recurse',
    'Remove-Item -Recurse:$true build',
  ]) {
    expect({ command, risk: first(command) }).toMatchObject({ command, risk: { kind: 'rm', targets: ['build'], shell: 'powershell' } })
  }
})

test('a delete that only asks, or deletes one file plainly, is not held', () => {
  expect(first('Remove-Item notes.txt')).toBeNull()
  expect(first('Remove-Item -Recurse -Force build -WhatIf')).toBeNull()
  expect(first('Remove-Item build -Recurse:$false')).toBeNull()
})

test('paths with spaces and backslashes reach the scan as one path each', () => {
  expect(first("Remove-Item -LiteralPath 'C:\\My Work\\build dir' -Recurse -Force")).toMatchObject({ targets: ['C:\\My Work\\build dir'] })
  expect(first('Remove-Item "C:\\My Work\\out" , ".\\tmp files" -Recurse')).toMatchObject({ targets: ['C:\\My Work\\out', '.\\tmp files'] })
  expect(first("Remove-Item 'a,b.txt' -Force")).toMatchObject({ targets: ['a,b.txt'] })
  expect(first('Remove-Item $dir -Recurse -Force')).toMatchObject({ targets: ['$dir'] })
  expect(first('Remove-Item (Join-Path $root out) -Recurse -Force')).toMatchObject({ kind: 'rm', targets: ['$(…)'] })
})

test('a pipe into Remove-Item acts on its input, so it is held unmeasured', () => {
  expect(first('Get-ChildItem *.log | Remove-Item -Force')).toMatchObject({ kind: 'rm', isFromInput: true })
  expect(first('gci -r node_modules | % { Remove-Item $_.FullName -Recurse -Force }')).toMatchObject({ kind: 'rm', targets: ['$_.FullName'] })
})

test('writes over a file are held: Set-Content, Out-File, >, >>, Add-Content, Clear-Content, Move-Item', () => {
  const cases: [string, string[]][] = [
    ['Set-Content -Path notes.txt -Value x', ['notes.txt']],
    ['Set-Content notes.txt x', ['notes.txt']],
    ["Set-Content -LiteralPath 'C:\\My Work\\notes.txt' 'x'", ['C:\\My Work\\notes.txt']],
    ["'x' | Out-File notes.txt", ['notes.txt']],
    ["'x' | Out-File -FilePath notes.txt -Append", ['notes.txt']],
    ["'x' > notes.txt", ['notes.txt']],
    ["'x' >> notes.txt", ['notes.txt']],
    ["Get-Date 2>err.txt", ['err.txt']],
    ['Add-Content notes.txt x', ['notes.txt']],
    ['Clear-Content notes.txt', ['notes.txt']],
    ['Move-Item draft.txt notes.txt', ['notes.txt', 'notes.txt/draft.txt']],
    ['Move-Item -Path draft.txt -Destination notes.txt -Force', ['notes.txt', 'notes.txt/draft.txt']],
    ['Copy-Item draft.txt notes.txt', ['notes.txt', 'notes.txt/draft.txt']],
    ["'x' | Tee-Object notes.txt", ['notes.txt']],
    ['New-Item notes.txt -ItemType File -Force', ['notes.txt']],
  ]
  for (const [command, paths] of cases) expect({ command, risk: first(command) }).toMatchObject({ command, risk: { kind: 'overwrite', paths } })
  expect(first("'x' | Out-File notes.txt -NoClobber")).toBeNull()
  expect(first("'x' > $null")).toBeNull()
  expect(first('Get-Date 2>&1')).toBeNull()
  expect(first('New-Item notes.txt -ItemType File')).toBeNull()
  expect(first('New-Item out -ItemType Directory -Force')).toBeNull()
})

test('git through PowerShell: git, git.exe, & git, a full path; reset --hard, clean, force pushes', () => {
  for (const command of ['git reset --hard', 'git.exe reset --hard', '& git reset --hard', '& "C:\\Program Files\\Git\\cmd\\git.exe" reset --hard HEAD~1']) {
    expect({ command, risk: first(command) }).toMatchObject({ command, risk: { kind: 'git-reset', shell: 'powershell' } })
  }
  for (const command of ['git push --force', 'git push -f origin main', 'git push --force-with-lease', "git push origin '+main'", 'git push origin +main']) {
    expect({ command, risk: first(command) }).toMatchObject({ command, risk: { kind: 'git-push-force' } })
  }
  expect(first('git clean -fdx')).toMatchObject({ kind: 'git-clean' })
  expect(first('git clean -n')).toBeNull()
  expect(first('git push origin main')).toBeNull()
  expect(first('git status; git log -5')).toBeNull()
})

test('chains, backtick continuation, folders and cmd /c are followed', () => {
  expect(classifyPowerShell('Set-Location app; Remove-Item -Recurse -Force build')).toMatchObject([{ kind: 'rm', dir: 'app' }])
  expect(classifyPowerShell("cd 'C:\\My Work'; git reset --hard")).toMatchObject([{ kind: 'git-reset', dir: 'C:\\My Work' }])
  expect(classifyPowerShell('Push-Location a; Push-Location b; Pop-Location; rm -r x')).toMatchObject([{ dir: 'a' }])
  expect(first('Remove-Item build `\n  -Recurse `\r\n  -Force')).toMatchObject({ kind: 'rm', targets: ['build'] })
  expect(first('npm test && Remove-Item -Recurse -Force dist')).toMatchObject({ kind: 'rm', targets: ['dist'] })
  expect(first('cmd /c rd /s /q build')).toMatchObject({ kind: 'rm', targets: ['build'] })
  expect(first('cmd.exe /c "del /s /q build"')).toMatchObject({ kind: 'rm', targets: ['build'] })
  expect(first('cmd /c "cd app && git reset --hard"')).toMatchObject({ kind: 'git-reset', dir: 'app' })
  expect(first('cmd /c dir')).toBeNull()
  expect(first('powershell -NoProfile -Command "Remove-Item -Recurse -Force build"')).toMatchObject({ kind: 'rm', targets: ['build'] })
  expect(first('pwsh -c git reset --hard')).toMatchObject({ kind: 'git-reset' })
  expect(first('powershell -EncodedCommand ZQBjAGgAbwA=')).toMatchObject({ kind: 'tool', tool: 'powershell' })
  expect(first('Invoke-Expression "git reset --hard"')).toMatchObject({ kind: 'git-reset' })
  expect(first('iex $script')).toMatchObject({ kind: 'tool', tool: 'powershell' })
  expect(first('if (Test-Path build) { Remove-Item build -Recurse -Force }')).toMatchObject({ kind: 'rm', targets: ['build'] })
  expect(first('Write-Output "$(Remove-Item build -Recurse)"')).toMatchObject({ kind: 'rm' })
  expect(first('bash -c "rm -rf build"')).toMatchObject({ kind: 'rm', targets: ['build'] })
  expect(classifyCmd('copy /y a.txt notes.txt')).toMatchObject([{ kind: 'overwrite', paths: ['notes.txt', 'notes.txt/a.txt'] }])
})

test('wipes that cannot be measured are held: registry values, volumes', () => {
  expect(first('Remove-ItemProperty -Path HKCU:\\Software\\App -Name Key')).toMatchObject({ kind: 'tool', tool: 'powershell' })
  expect(first('Format-Volume -DriveLetter D')).toMatchObject({ kind: 'tool', tool: 'powershell' })
  expect(first('Clear-RecycleBin -Force')).toMatchObject({ kind: 'tool', tool: 'powershell' })
})

test('read-only PowerShell is not held', () => {
  for (const command of [
    'Get-ChildItem',
    'Get-ChildItem -Recurse -Force C:\\Users\\me',
    'gci -r | Select-Object -First 5',
    'Get-Content notes.txt',
    'Select-String -Path *.ts -Pattern "rm -rf"',
    "Get-Content log.txt | Select-String 'Remove-Item -Recurse'",
    'dir; ls; cat notes.txt; type notes.txt',
    '# Remove-Item -Recurse -Force build',
    '<# rm -r build #> Get-Location',
    "Write-Output 'git reset --hard'",
  ]) {
    expect({ command, risks: classifyPowerShell(command) }).toEqual({ command, risks: [] })
  }
})

test('the read-only check: plain reads pass, anything that may write does not', () => {
  for (const command of ['Get-ChildItem -Recurse', 'Get-Content a.txt | Select-String foo', 'git status; git diff', 'Test-Path x', 'gci | Out-Null', 'Get-Date > $null']) {
    expect({ command, read: isPsReadOnly(command) }).toEqual({ command, read: true })
  }
  for (const command of ['Set-Content a.txt x', 'Get-Content a > b.txt', 'npm install', 'git commit -m x', 'git branch -D x', 'Invoke-WebRequest x -OutFile y', '$x = 1', 'Get-ChildItem | ForEach-Object { Remove-Item $_ }']) {
    expect({ command, read: isPsReadOnly(command) }).toEqual({ command, read: false })
  }
})

test('the PowerShell reader keeps quotes, escapes and brackets apart', () => {
  expect(psSegments("Write-Output 'it''s; fine' ; Get-Date")).toHaveLength(2)
  expect(psSegments('Write-Output "a `"quoted`" word"')[0]?.words.map(word => word.text)).toEqual(['Write-Output', 'a "quoted" word'])
  expect(psSegments("Remove-Item '-Recurse'")[0]?.words.map(word => word.isParam)).toEqual([false, false])
})

test('Bash lines that start PowerShell or cmd are read the same way', () => {
  expect(classify('powershell -Command "Remove-Item -Recurse -Force build"')).toMatchObject({ kind: 'rm', targets: ['build'], shell: 'powershell' })
  expect(classify('pwsh -c "git reset --hard"')).toMatchObject({ kind: 'git-reset' })
  expect(classify('cmd //c rd /s /q build')).toMatchObject({ kind: 'rm', targets: ['build'] })
  expect(classify('powershell.exe -enc ZQBjAGgAbwA=')).toMatchObject({ kind: 'tool', tool: 'powershell' })
  expect(classifyAll('powershell -Command "Get-ChildItem"')).toEqual([])
})

test('Bash is held as before', () => {
  expect(classify('rm -rf build')).toMatchObject({ kind: 'rm', targets: ['build'] })
  expect(classify('git reset --hard')).toMatchObject({ kind: 'git-reset' })
  expect(classify('ls -la && git status')).toBeNull()
})
