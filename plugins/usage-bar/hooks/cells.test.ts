import { expect, test } from 'claude-code/testing'

import { contextCells } from './cells'

const sum = (cells: readonly number[]): number => cells.reduce((n, c) => n + c, 0)

// System prompt, tools, MCP tools, MCP instructions, agents, memory, skills, messages: 47.5k of 1M.
const SMALL = [4_900, 30_000, 357, 31, 262, 98, 9_900, 2_000]

test('the coloured part is as long as the real total, however many small categories there are', () => {
  const cells = contextCells(SMALL, 1_000_000, 89, 3)
  expect(sum(cells.slice(0, -1))).toBe(4)
  expect(sum(cells)).toBe(86)
  expect(cells[1], 'the largest category keeps the most cells').toBe(3)
})

test('a context that is barely used still shows one cell', () => {
  expect(contextCells([500, 300], 1_000_000, 89, 3)).toEqual([1, 0, 85])
})

test('nothing used paints no category, and a full window stops at the reserve', () => {
  expect(contextCells([0, 0], 1_000_000, 89, 3)).toEqual([0, 0, 86])
  expect(contextCells([900_000, 200_000], 1_000_000, 89, 3).at(-1)).toBe(0)
  expect(sum(contextCells([900_000, 200_000], 1_000_000, 89, 3))).toBe(86)
})
