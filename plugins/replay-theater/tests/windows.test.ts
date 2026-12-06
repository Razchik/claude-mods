import { expect, test } from 'claude-code/testing'
import { pieceArgv } from '../hooks/archive'

const MIB = 1024 * 1024
const WIN_PATH = String.raw`C:\Users\Ann Lee\s.jsonl`
const ODD_PATH = String.raw`C:\x\it's $(calc).jsonl`

test('off Windows the dd read is left as it is', () => {
  const argv = ['dd', 'if=/home/a/s.jsonl', `bs=${MIB}`, 'skip=2']
  expect(pieceArgv(argv, false)).toEqual(argv)
})

test('on Windows the read goes through powershell.exe from the same block', () => {
  const argv = pieceArgv(['dd', `if=${WIN_PATH}`, `bs=${MIB}`, 'skip=2'], true)
  expect(argv.slice(0, 5)).toEqual(['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'])
  expect(argv[5]).toBe('-Command')
  expect(argv[6]).toContain(`OpenRead('${WIN_PATH}')`)
  expect(argv[6]).toContain('[int64]2 * 1048576')
})

test('a path with quotes or $() stays one literal string', () => {
  const script = pieceArgv(['dd', `if=${ODD_PATH}`, `bs=${MIB}`, 'skip=0'], true)[6] as string
  expect(script).toContain(`OpenRead('${ODD_PATH.replace(/'/g, "''")}')`)
})

test('a skip that is not a number reads from the start', () => {
  expect(pieceArgv(['dd', `if=${WIN_PATH}`, `bs=${MIB}`, 'skip=x'], true)[6]).toContain('[int64]0 * 1048576')
})
