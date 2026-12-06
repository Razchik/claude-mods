// Changed for claude-mods (2026-12-06): new file. The file jobs a snapshot and an undo need beside
// git: remove files, copy the index, write the shadow repo's exclude list, find untracked files over
// 5 MB, and drop old shadow stores.
//
// On macOS and Linux they run as before (rm, cp, sh, find). On Windows those are not there, and
// `find` is another program, so each job runs as one PowerShell script: the script goes in as
// -EncodedCommand (no quoting for Windows to get wrong) and the paths as base64 JSON on stdin, never
// as source, so paths with spaces, backslashes, brackets, quotes or any letters are only data.

import type { ProcessRunInit, ProcessRunResult } from 'claude-code'

type Run = (argv: readonly string[], init?: ProcessRunInit) => Promise<ProcessRunResult>

// Set from state.ts once per session: whether this is Windows (`OS` is `Windows_NT`).
let windows = false
export const setWindows = (isWindows: boolean): void => {
  windows = isWindows
}
export const isWindowsNow = (): boolean => windows

const BIG_BYTES = 5 * 1024 * 1024
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Base64 of UTF-16LE, as -EncodedCommand reads a script. */
export function encodeCommand(script: string): string {
  const bytes: number[] = []
  for (let i = 0; i < script.length; i += 1) {
    const code = script.charCodeAt(i)
    bytes.push(code & 0xff, code >> 8)
  }

  return toBase64(bytes)
}

/** Base64 of the text's UTF-8 bytes: ASCII only, so stdin's code page can't change a path. */
export function base64Utf8(text: string): string {
  return toBase64([...new TextEncoder().encode(text)])
}

function toBase64(bytes: number[]): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const [a = 0, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]]
    const n = (a << 16) | (b << 8) | c
    out += (B64[(n >> 18) & 63] ?? '') + (B64[(n >> 12) & 63] ?? '') + (i + 1 < bytes.length ? (B64[(n >> 6) & 63] ?? '') : '=') + (i + 2 < bytes.length ? (B64[n & 63] ?? '') : '=')
  }

  return out
}

// Every script reads its data as base64 JSON on stdin (no size limit, unlike an environment variable) and writes UTF-8.
const HEAD = `$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$d = ConvertFrom-Json -InputObject ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())))
`

// Review round 1: Windows PowerShell exits 1 whenever the last command failed, even one told to SilentlyContinue,
// so a missing path made every snapshot fail. Each script checks a path before it acts, lets a real failure stop it
// (ErrorActionPreference Stop: a locked file is exit 1, never hidden), and ends with an explicit exit 0.
export const PS = {
  remove: `${HEAD}foreach ($p in @($d.paths | ForEach-Object { $_ })) {
  $q = [string]$p
  if (Test-Path -LiteralPath $q) { Remove-Item -LiteralPath $q -Force }
}
exit 0
`,
  copy: `${HEAD}if (Test-Path -LiteralPath $d.to) { Remove-Item -LiteralPath $d.to -Force }
if (-not (Test-Path -LiteralPath $d.from -PathType Leaf)) { exit 3 }
Copy-Item -LiteralPath $d.from -Destination $d.to -Force
exit 0
`,
  write: `${HEAD}$dir = Split-Path -Parent $d.path
if ($dir -and -not (Test-Path -LiteralPath $dir)) { $null = New-Item -ItemType Directory -Path $dir -Force }
[IO.File]::WriteAllText($d.path, [string]$d.text, (New-Object Text.UTF8Encoding $false))
exit 0
`,
  big: `${HEAD}Set-Location -LiteralPath $d.cwd
foreach ($p in @($d.paths | ForEach-Object { $_ })) {
  $q = [string]$p
  if (-not (Test-Path -LiteralPath $q -PathType Leaf)) { continue }
  $f = Get-Item -LiteralPath $q -Force
  if ($f.Length -gt [int64]$d.bytes) { $q }
}
exit 0
`,
  // Of these paths (relative to cwd), the ones there now, file or folder.
  exists: `${HEAD}Set-Location -LiteralPath $d.cwd
foreach ($p in @($d.paths | ForEach-Object { $_ })) { $q = [string]$p; if (Test-Path -LiteralPath $q) { $q } }
exit 0
`,
  // Only folders named *.git directly in the store, and only a store named claude-checkpoint. A store that can't
  // be dropped now (a file in use) is tried again at the next session's start.
  drop: `${HEAD}$store = [string]$d.store
if (-not $store.TrimEnd('/', '\\').EndsWith('claude-checkpoint') -or -not (Test-Path -LiteralPath $store)) { exit 0 }
$limit = (Get-Date).AddDays(-[int]$d.days)
Get-ChildItem -LiteralPath $store -Directory -Filter '*.git' | Where-Object { $_.LastWriteTime -lt $limit } | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
exit 0
`,
}

const TIMEOUT_MS = 60_000

async function ps(run: Run, script: string, data: unknown, cwd?: string): Promise<ProcessRunResult> {
  const argv = ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodeCommand(script)]

  return run(argv, { ...(cwd === undefined ? {} : { cwd }), timeoutMs: TIMEOUT_MS, stdin: base64Utf8(JSON.stringify(data)) })
}

const failed = (what: string, out: ProcessRunResult): Error => new Error(`${what} failed (${out.exitCode}): ${out.stderr.trim().slice(0, 200)}`)

/** Removes files; a missing one is no error. */
export async function removeFiles(run: Run, paths: string[], cwd: string): Promise<void> {
  if (paths.length === 0) return
  const out = windows ? await ps(run, PS.remove, { paths }, cwd) : await run(['rm', '-f', '--', ...paths], { cwd })
  if (out.exitCode !== 0) throw failed('removing files', out)
}

/** Copies a file over `to` (cleared first); false when `from` is not there or the copy failed. */
export async function copyFile(run: Run, from: string, to: string, cwd: string): Promise<boolean> {
  if (windows) return (await ps(run, PS.copy, { from, to }, cwd)).exitCode === 0
  await run(['rm', '-f', to], { cwd })

  return (await run(['cp', from, to], { cwd })).exitCode === 0
}

/** Writes a text file, making its folder first. */
export async function writeText(run: Run, path: string, text: string, cwd: string): Promise<void> {
  const out = windows ? await ps(run, PS.write, { path, text }, cwd) : await run(['sh', '-c', 'mkdir -p "$(dirname "$1")" && cat > "$1"', 'sh', path], { cwd, stdin: text })
  if (out.exitCode !== 0) throw failed('writing a file', out)
}

/** Of these paths (relative to `cwd`), the files over 5 MB. */
export async function filesOver(run: Run, paths: string[], cwd: string): Promise<string[]> {
  if (windows) {
    const out = await ps(run, PS.big, { cwd, paths, bytes: BIG_BYTES }, cwd)
    if (out.exitCode !== 0) throw failed('sizing files', out)

    return out.stdout.replace(/\r/g, '').split('\n').filter(line => line !== '')
  }
  const big: string[] = []
  for (let i = 0; i < paths.length; i += 200) {
    const part = paths.slice(i, i + 200)
    const out = await run(['find', ...part.map(path => `./${path}`), '-maxdepth', '0', '-type', 'f', '-size', '+5M', '-print'], { cwd })
    big.push(...out.stdout.split('\n').filter(line => line !== '').map(line => line.replace(/^\.\//, '')))
  }

  return big
}

/** Of these paths (relative to `cwd`), the ones that exist now. */
export async function existing(run: Run, paths: string[], cwd: string): Promise<string[]> {
  if (paths.length === 0) return []
  const out = windows
    ? await ps(run, PS.exists, { cwd, paths }, cwd)
    : await run(['sh', '-c', 'for p; do [ -e "$p" ] || [ -L "$p" ] && printf "%s\\n" "$p"; done; exit 0', 'sh', ...paths], { cwd })
  if (out.exitCode !== 0) throw failed('checking files', out)

  return out.stdout.replace(/\r/g, '').split('\n').filter(line => line !== '')
}

/** Drops the folders named *.git in `store` not written for `days` days. */
export async function dropOld(run: Run, store: string, days: number): Promise<void> {
  if (windows) {
    await ps(run, PS.drop, { store, days })

    return
  }
  await run(['find', store, '-mindepth', '1', '-maxdepth', '1', '-type', 'd', '-name', '*.git', '-mtime', `+${days}`, '-exec', 'rm', '-rf', '{}', '+'])
}
