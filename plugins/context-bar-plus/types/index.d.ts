export type Category = { name: string; tokens: number; color: string }

/** One plan-limit window (`five_hour`, `seven_day`), as the engine reports it. */
export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

/** What the context window holds now: the values the bar settles on. */
export type Snapshot = {
  categories: Category[]
  used: number
  max: number
  free: number
  /** Tokens held back at the end of the window: for autocompaction, or a smaller reserve for a manual /compact when it is off. */
  buffer: number
  /** Where autocompaction starts; null when it is off. Absent from a snapshot an earlier version stored. */
  compactsAt?: number | null
  /** Plan-limit windows; empty off a subscription. Absent from a snapshot an earlier version stored. */
  limits?: Limit[]
  isLight: boolean
}

/**
 * What the bar draws this frame, on its way to the snapshot. `dim` runs from 0
 * to 1 as the messages darken for a compaction.
 */
export type Frame = { tokens: Record<string, number>; used: number; dim: number }

declare module 'claude-code' {
  interface PluginState {
    'context-bar-plus': { isShown: boolean; snapshot: Snapshot | null; frame: Frame | null }
  }
}
