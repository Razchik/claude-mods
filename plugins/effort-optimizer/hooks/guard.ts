// Two cheap guards around the effort pick, so the mod spends less when spending buys nothing.
// 1. A short reply such as "ok" or "go ahead" is not judged: no model call, the effort stays as it is.
// 2. Near the usage limit the pick is capped at medium. Idea from HeyCubit/effortless (own code).
import type { Level } from '../types'

const ORDER: readonly Level[] = ['low', 'medium', 'high', 'xhigh', 'max']
export const CAP_AT_PERCENT = 80
export const CAP_LEVEL: Level = 'medium'

// Whole-prompt matches only. Anything with real content ("ok, now rewrite the parser") is judged as before.
const FILLER = new Set([
  'ok', 'okay', 'k', 'kk', 'yes', 'yep', 'yeah', 'y', 'yup', 'sure', 'go', 'go on', 'go ahead', 'do it', 'proceed',
  'continue', 'carry on', 'keep going', 'thanks', 'thank you', 'thx', 'ty', 'great', 'good', 'nice', 'cool',
  'perfect', 'fine', 'alright', 'sounds good', 'looks good', 'lgtm', 'no', 'nope', 'stop', 'done', 'got it',
  'next', 'more', 'again', 'retry', 'approved', 'agreed', 'right', 'correct',
])

export function isShortReply(text: string): boolean {
  const t = text
    .toLowerCase()
    .replace(/[\s]+/g, ' ')
    .replace(/^[\s"'`]+|[\s"'`.!,;:)(]+$/g, '')
    .trim()
  if (!t) return false
  if (FILLER.has(t)) return true
  // "ok thanks", "yes, go ahead": the whole prompt is made of filler words or two-word filler phrases.
  const w = t.split(/[\s,]+/).filter(Boolean)
  if (w.length > 5) return false
  for (let i = 0; i < w.length; ) {
    if (i + 1 < w.length && FILLER.has(`${w[i]} ${w[i + 1]}`)) i += 2
    else if (FILLER.has(w[i]!)) i += 1
    else return false
  }
  return true
}

// The highest percent used across the usage windows, or null when none is known.
export function highestUsage(limits: readonly { percentUsed?: unknown }[] | undefined): number | null {
  let top: number | null = null
  for (const l of limits ?? []) {
    const n = typeof l.percentUsed === 'number' && Number.isFinite(l.percentUsed) ? l.percentUsed : null
    if (n !== null && (top === null || n > top)) top = n
  }
  return top
}

// Only ever lowers a level: a pick at or under the cap stays.
export function capLevel(level: Level, percentUsed: number | null): { level: Level; capped: boolean } {
  if (percentUsed === null || percentUsed < CAP_AT_PERCENT) return { level, capped: false }
  if (ORDER.indexOf(level) <= ORDER.indexOf(CAP_LEVEL)) return { level, capped: false }
  return { level: CAP_LEVEL, capped: true }
}
