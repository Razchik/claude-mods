// The pace marker on the 5-hour and weekly limit bars: where the usage would stand if it were spent evenly over the
// window. Idea from partalemre's hud-pro (MIT); this is own code, with no model call, process or network.

const HOUR_MS = 3_600_000
const WINDOW_MS: Readonly<Record<string, number>> = {
  five_hour: 5 * HOUR_MS,
  seven_day: 7 * 24 * HOUR_MS,
}

/** Percent of the window that has passed, 0 to 100; null for a window with no known length or no reset time. */
export const evenPace = (kind: string, resetsAt: string | undefined | null, nowMs: number): number | null => {
  const windowMs = WINDOW_MS[kind]
  const resetMs = resetsAt ? Date.parse(resetsAt) : Number.NaN

  if (windowMs === undefined || !Number.isFinite(resetMs)) {
    return null
  }

  const left = Math.max(0, Math.min(windowMs, resetMs - nowMs))

  return ((windowMs - left) / windowMs) * 100
}

/** The cell boundary (0 to `cells`) nearest the pace; null without one. */
export const markerCell = (pace: number | null, cells: number): number | null =>
  pace === null ? null : Math.max(0, Math.min(cells, Math.round((pace / 100) * cells)))

export type BarPart = { kind: 'used' | 'free' | 'marker'; n: number }

/**
 * The bar left to right: `used` filled cells out of `cells`, with a one-cell marker inserted after
 * `marker` cells. Without a marker it is the plain bar.
 */
export const barParts = (used: number, cells: number, marker: number | null): BarPart[] => {
  const parts: BarPart[] = []
  const push = (kind: BarPart['kind'], n: number) => {
    if (n > 0) {
      parts.push({ kind, n })
    }
  }
  const stop = marker ?? cells + 1

  push('used', Math.min(used, stop))
  push('free', Math.max(0, Math.min(cells, stop) - used))

  if (marker !== null) {
    push('marker', 1)
    push('used', Math.max(0, used - marker))
    push('free', Math.max(0, cells - Math.max(used, marker)))
  }

  return parts
}

/** Cells the bar takes: the marker adds one. */
export const barWidth = (cells: number, marker: number | null): number => cells + (marker === null ? 0 : 1)
