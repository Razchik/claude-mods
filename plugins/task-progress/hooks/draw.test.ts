import { expect, test } from 'claude-code/testing'

import { costumeOf, crab, tierOf } from './draw'
import { avatarRows } from './pane'

test('a plain subagent is dressed for its model; savvy tiers and Explore keep theirs', () => {
  expect(costumeOf('general-purpose', 'claude-haiku-5-5')).toBe('light')
  expect(tierOf('general-purpose', 'claude-sonnet-5-5')).toBe('medium')
  expect(tierOf('Plan', 'claude-opus-5-5')).toBe('planner')
  expect(tierOf('general-purpose', 'claude-opus-5-5', 'Think hard')).toBe('careful')
  expect(tierOf('general-purpose', 'claude-fable-5-2')).toBe('fable')
  expect(tierOf('general-purpose', '')).toBe('other')
  expect(tierOf('savvy-heavy', 'claude-haiku-5-5')).toBe('heavy')
  expect(costumeOf('Explore', 'claude-haiku-5-5')).toBe('explore')
})

test('the costume follows the job in the description, and each of the six has one', async () => {
  const jobs: [string, string][] = [
    ['Add a login endpoint', 'coder'],
    ['Bundle and deploy the app', 'builder'],
    ['Redesign the settings layout', 'designer'],
    ['Review the diff for bugs', 'reviewer'],
    ['Outline the migration plan', 'planner'],
    ['Run the tests and verify', 'tester'],
  ]
  for (const [text, role] of jobs) {
    expect({ text, tier: tierOf('general-purpose', 'claude-haiku-5-5', text) }).toEqual({ text, tier: role })
    expect(crab(0, 0, role)).toContain(`c-${role}`)
    expect(crab(0, 0, role).length, role).toBeGreaterThan(crab(0, 0, 'other').length)
  }
  expect(tierOf('Explore', 'claude-haiku-5-5', 'Review everything')).toBe('light')
})

test('the terminal avatar is three rows of one width, and its legs step', async () => {
  for (const step of [0, 1]) expect(avatarRows(step).map(r => r.length)).toEqual([9, 9, 9])
  expect(avatarRows(0)[2]).not.toBe(avatarRows(1)[2])
})
