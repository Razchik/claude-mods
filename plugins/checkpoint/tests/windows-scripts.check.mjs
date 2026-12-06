// The Windows file jobs (hooks/files.ts) run by the real powershell.exe against scratch files in the
// OS temp folder: `claude plugin test` stubs every process, so this is the check that the scripts work
// in Windows PowerShell 5.1 itself. Windows only; elsewhere it says so and passes.
//
//   node plugins/checkpoint/tests/windows-scripts.check.mjs
//
// Exit code 0 when every check passes; each failure is printed.

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { PS, base64Utf8, encodeCommand } from '../hooks/files.ts'

if (process.platform !== 'win32') {
  console.log('skipped: Windows only')
  process.exit(0)
}

const root = mkdtempSync(join(tmpdir(), 'checkpoint scripts ü '))
const failures = []
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failures.push(name)
}

function run(job, data, cwd = root) {
  const argv = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodeCommand(PS[job])]
  const out = spawnSync('powershell.exe', argv, { cwd, input: base64Utf8(JSON.stringify(data)), encoding: 'utf8' })

  return { code: out.status, stdout: (out.stdout ?? '').replace(/\r/g, ''), stderr: out.stderr ?? '' }
}

try {
  // remove: a missing path is no error; real files (spaces, non-ASCII) go; a locked file is an error and stays.
  const missing = run('remove', { paths: [join(root, 'never there.index')] })
  check('remove: a missing path exits 0', missing.code === 0, `exit ${missing.code} ${missing.stderr.trim().slice(0, 200)}`)
  const a = join(root, 'my notes.txt')
  const b = join(root, 'naïve ü.txt')
  writeFileSync(a, 'a')
  writeFileSync(b, 'b')
  const removed = run('remove', { paths: [a, join(root, 'gone.txt'), b] })
  check('remove: files with spaces and accents are removed, exit 0', removed.code === 0 && !existsSync(a) && !existsSync(b), `exit ${removed.code} ${removed.stderr.trim().slice(0, 200)}`)

  const locked = join(root, 'locked file.txt')
  writeFileSync(locked, 'keep')
  const holder = spawn('powershell.exe', ['-NoProfile', '-Command', `$f = [IO.File]::Open('${locked.replace(/'/g, "''")}', 'Open', 'Read', 'None'); 'held'; Start-Sleep -Seconds 20; $f.Close()`], { stdio: ['ignore', 'pipe', 'ignore'] })
  await new Promise(resolve => holder.stdout.once('data', resolve))
  const blocked = run('remove', { paths: [locked] })
  // Followed by a file that can go: a later success must not hide the failure.
  const after = join(root, 'after.txt')
  writeFileSync(after, 'x')
  const hidden = run('remove', { paths: [locked, after] })
  holder.kill()
  check('remove: a file held open without sharing fails (exit not 0) and stays', blocked.code !== 0 && existsSync(locked), `exit ${blocked.code}, exists ${existsSync(locked)}`)
  check('remove: a locked file before one that goes still fails the job', hidden.code !== 0 && existsSync(locked), `exit ${hidden.code}`)

  // copy: a missing source is exit 3; a real one is copied over the target.
  const index = join(root, 'repo dir', '.git', 'index')
  mkdirSync(join(root, 'repo dir', '.git'), { recursive: true })
  const noSource = run('copy', { from: index, to: join(root, 'private.index') })
  check('copy: a missing source exits 3', noSource.code === 3, `exit ${noSource.code}`)
  writeFileSync(index, 'INDEX')
  const copied = run('copy', { from: index, to: join(root, 'private.index') })
  check('copy: the index is copied, exit 0', copied.code === 0 && readFileSync(join(root, 'private.index'), 'utf8') === 'INDEX', `exit ${copied.code} ${copied.stderr.trim().slice(0, 200)}`)

  // write: makes the folder and writes UTF-8 with no BOM.
  const exclude = join(root, 'store dir', 'k.git', 'info', 'exclude')
  const wrote = run('write', { path: exclude, text: 'node_modules/\n.env*\n' })
  check('write: folder made, text written without a BOM', wrote.code === 0 && readFileSync(exclude, 'utf8') === 'node_modules/\n.env*\n', `exit ${wrote.code} ${wrote.stderr.trim().slice(0, 200)}`)

  // big: the files over the limit, a missing last path no error.
  writeFileSync(join(root, 'big file.bin'), Buffer.alloc(6 * 1024 * 1024))
  writeFileSync(join(root, 'small.txt'), 'x')
  const big = run('big', { cwd: root, paths: ['big file.bin', 'small.txt', 'missing.txt'], bytes: 5 * 1024 * 1024 })
  check('big: lists only the file over 5 MB; a missing last path exits 0', big.code === 0 && big.stdout === 'big file.bin\n', `exit ${big.code} stdout ${JSON.stringify(big.stdout)} ${big.stderr.trim().slice(0, 200)}`)

  // drop: an old *.git folder in a store named claude-checkpoint goes; a recent one stays.
  const store = join(root, 'claude-checkpoint')
  mkdirSync(join(store, 'old.git'), { recursive: true })
  mkdirSync(join(store, 'new.git'), { recursive: true })
  const old = new Date(Date.now() - 40 * 24 * 3600 * 1000)
  utimesSync(join(store, 'old.git'), old, old)
  const dropped = run('drop', { store, days: 30 })
  check('drop: the old store goes, the recent one stays, exit 0', dropped.code === 0 && !existsSync(join(store, 'old.git')) && existsSync(join(store, 'new.git')), `exit ${dropped.code} ${dropped.stderr.trim().slice(0, 200)}`)
} finally {
  rmSync(root, { recursive: true, force: true })
}

console.log(failures.length === 0 ? 'all passed' : `${failures.length} failed`)
process.exit(failures.length === 0 ? 0 : 1)
