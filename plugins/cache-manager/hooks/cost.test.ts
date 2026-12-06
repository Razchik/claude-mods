import { expect, test } from 'claude-code/testing'
import { costLabel, coldUsd, writePrice } from './cost'

test('prices match the exact model, not a neighbour', async () => {
  expect(writePrice('claude-sonnet-5-5')).toBe(4)
  expect(writePrice('claude-opus-5-5[1m]')).toBe(8)
  expect(writePrice('claude-opus-5-20271201')).toBe(10)
  expect(writePrice('claude-opus-5-9'), 'a release not in the table has no price').toBeNull()
  expect(writePrice('claude-opus-4-1-20250805')).toBe(30)
  expect(writePrice('claude-opus-4-5')).toBe(10)
  expect(writePrice(null)).toBeNull()
  expect(writePrice('something-else')).toBeNull()
})

test('a 5 minute cache writes at 5/8 of the 1 hour price', async () => {
  expect(Math.round((coldUsd(200_000, 'claude-sonnet-5-5', 3_600_000) ?? 0) * 100)).toBe(80)
  expect(Math.round((coldUsd(200_000, 'claude-sonnet-5-5', 300_000) ?? 0) * 100)).toBe(50)
  expect(coldUsd(0, 'claude-sonnet-5-5', 300_000)).toBeNull()
  expect(coldUsd(200_000, 'nope', 300_000)).toBeNull()
})

test('the label says "about", and says nothing without a price', async () => {
  expect(costLabel(0.5)).toBe('about $0.50')
  expect(costLabel(12.4)).toBe('about $12')
  expect(costLabel(0.001)).toBe('under 1¢')
  expect(costLabel(null)).toBe('')
})
