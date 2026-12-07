import { expect, test } from 'claude-code/testing'

import { costumeOf, tierOf } from './draw'

test('a plain subagent is dressed for its model; savvy tiers and Explore keep theirs', () => {
  expect(costumeOf('general-purpose', 'claude-haiku-5-5')).toBe('light')
  expect(tierOf('general-purpose', 'claude-sonnet-5-5')).toBe('medium')
  expect(tierOf('Plan', 'claude-opus-5-5')).toBe('careful')
  expect(tierOf('general-purpose', 'claude-fable-5-2')).toBe('fable')
  expect(tierOf('general-purpose', '')).toBe('other')
  expect(tierOf('savvy-heavy', 'claude-haiku-5-5')).toBe('heavy')
  expect(costumeOf('Explore', 'claude-haiku-5-5')).toBe('explore')
})
