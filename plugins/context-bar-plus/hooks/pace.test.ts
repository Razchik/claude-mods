import { expect, test } from 'claude-code/testing'
import { barParts, barWidth, evenPace, markerCell } from './pace'

const H = 3_600_000
const NOW = 1_000_000_000_000
const resetIn = (ms: number) => new Date(NOW + ms).toISOString()

test('halfway through a 5 hour window marks 50%', () => {
  expect(evenPace('five_hour', resetIn(2.5 * H), NOW)).toBe(50)
})

test('a week is paced over seven days; a fresh window is at 0 and a spent one at 100', () => {
  expect(evenPace('seven_day', resetIn(3.5 * 24 * H), NOW)).toBe(50)
  expect(evenPace('five_hour', resetIn(5 * H), NOW)).toBe(0)
  expect(evenPace('five_hour', resetIn(0), NOW)).toBe(100)
  expect(evenPace('five_hour', resetIn(-H), NOW)).toBe(100)
})

test('no pace without a known window or a reset time', () => {
  expect(evenPace('five_hour', undefined, NOW)).toBeNull()
  expect(evenPace('five_hour', 'not a date', NOW)).toBeNull()
  expect(evenPace('opus_only', resetIn(H), NOW)).toBeNull()
})

test('the marker sits on the boundary nearest the pace, among 6 cells', () => {
  expect(markerCell(50, 6)).toBe(3)
  expect(markerCell(0, 6)).toBe(0)
  expect(markerCell(100, 6)).toBe(6)
  expect(markerCell(null, 6)).toBeNull()
})

test('the bar keeps its filled cells and puts the marker between cells', () => {
  // 50% used, pace 50%: 3 filled, marker, 3 free
  expect(barParts(3, 6, 3)).toEqual([
    { kind: 'used', n: 3 },
    { kind: 'marker', n: 1 },
    { kind: 'free', n: 3 },
  ])
  // ahead of pace: 5 filled, marker after 2 of them
  expect(barParts(5, 6, 2)).toEqual([
    { kind: 'used', n: 2 },
    { kind: 'marker', n: 1 },
    { kind: 'used', n: 3 },
    { kind: 'free', n: 1 },
  ])
  // behind pace: 1 filled, marker after 4 cells
  expect(barParts(1, 6, 4)).toEqual([
    { kind: 'used', n: 1 },
    { kind: 'free', n: 3 },
    { kind: 'marker', n: 1 },
    { kind: 'free', n: 2 },
  ])
  // marker at either end, and no marker at all
  expect(barParts(0, 6, 0)).toEqual([{ kind: 'marker', n: 1 }, { kind: 'free', n: 6 }])
  expect(barParts(6, 6, 6)).toEqual([{ kind: 'used', n: 6 }, { kind: 'marker', n: 1 }])
  expect(barParts(2, 6, null)).toEqual([{ kind: 'used', n: 2 }, { kind: 'free', n: 4 }])
})

test('every layout is 6 cells, plus one when the marker shows', () => {
  for (let used = 0; used <= 6; used++) {
    for (const m of [null, 0, 1, 2, 3, 4, 5, 6]) {
      const total = barParts(used, 6, m).reduce((n, p) => n + p.n, 0)
      expect(total).toBe(barWidth(6, m))
      expect(total).toBe(m === null ? 6 : 7)
    }
  }
})
