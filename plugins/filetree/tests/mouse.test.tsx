import { expect, test } from 'claude-code/testing'

import { usesPointer } from '../hooks/term'

const engine = (env: Record<string, string>) => ({ env: { get: async (name: string) => env[name] } }) as never

test('auto turns mouse listening off in the VS Code terminal only, where pixel positions drift', async () => {
  expect(await usesPointer(engine({ TERM_PROGRAM: 'vscode' }), 'auto')).toBe(false)
  expect(await usesPointer(engine({}), 'auto')).toBe(true)
  expect(await usesPointer(engine({ TERM_PROGRAM: 'ghostty' }), 'auto')).toBe(true)
})

test('auto keeps listening where Claude Code never asks for pixel positions', async () => {
  expect(await usesPointer(engine({ TERM_PROGRAM: 'vscode', STY: '1' }), 'auto')).toBe(true)
  expect(await usesPointer(engine({ TERM_PROGRAM: 'vscode', TMUX: '/tmp/t' }), 'auto')).toBe(true)
})

test('the setting overrides the guess both ways', async () => {
  expect(await usesPointer(engine({ TERM_PROGRAM: 'vscode' }), 'full')).toBe(true)
  expect(await usesPointer(engine({}), 'buttons')).toBe(false)
})
