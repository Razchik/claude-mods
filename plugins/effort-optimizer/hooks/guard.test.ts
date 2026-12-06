import { expect, test } from 'claude-code/testing'
import { capLevel, highestUsage, isShortReply } from './guard'

test('short replies are not judged', () => {
  for (const t of ['ok', 'OK.', 'Yes!', 'go ahead', 'do it', 'thanks', 'ok thanks', 'yes, go ahead', 'lgtm', ' sounds good ']) {
    expect(isShortReply(t), t).toBe(true)
  }
})

test('prompts with real content are still judged', () => {
  for (const t of ['', 'ok, now rewrite the parser', 'refactor the auth module', 'yes and also add tests for it', 'option 2', 'why']) {
    expect(isShortReply(t), t).toBe(false)
  }
})

test('the pick is capped at medium from 80% used, and only lowered', () => {
  expect(capLevel('xhigh', 80)).toEqual({ level: 'medium', capped: true })
  expect(capLevel('max', 95)).toEqual({ level: 'medium', capped: true })
  expect(capLevel('high', 80)).toEqual({ level: 'medium', capped: true })
  expect(capLevel('xhigh', 79.9)).toEqual({ level: 'xhigh', capped: false })
  expect(capLevel('low', 99)).toEqual({ level: 'low', capped: false })
  expect(capLevel('medium', 99)).toEqual({ level: 'medium', capped: false })
  expect(capLevel('max', null)).toEqual({ level: 'max', capped: false })
})

test('the highest usage window counts', () => {
  expect(highestUsage([{ percentUsed: 20 }, { percentUsed: 85 }])).toBe(85)
  expect(highestUsage([])).toBeNull()
  expect(highestUsage(undefined)).toBeNull()
  expect(highestUsage([{ percentUsed: 'x' }])).toBeNull()
})
