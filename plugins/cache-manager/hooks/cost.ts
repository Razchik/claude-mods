// What a cold send costs: the whole chat is written to the cache again instead of read from it.
// Idea and price table from MODZ's cache-tax mod; its guard that holds the send is not copied.
// Prices are list prices in dollars per million tokens: [cache write for a 1 hour cache, input]. A 5 minute
// cache writes at 5/8 of the 1 hour price (1.25x input against 2x). They are an estimate and say so.

type Row = [family: string, write1h: number]

// Claude 5 and later, matched on family and exact version, so a release not listed has no price
// rather than a neighbour's. Order matters: "opus-5-5" before "opus-5".
const ROWS_5: Row[] = [
  ['fable-5-2', 16],
  ['mythos-5-2', 16],
  ['fable-5-1', 20],
  ['mythos-5-1', 20],
  ['fable-5', 20],
  ['mythos-5', 20],
  ['opus-5-5', 8],
  ['opus-5', 10],
  ['sonnet-5-5', 4],
  ['sonnet-5', 4],
  ['haiku-5-5', 0.2],
]

// "opus-5-5" in claude-opus-5-5, claude-opus-5-5[1m] or us.anthropic.claude-opus-5-5-v1:0; a date is not a minor.
const GEN_5 = /(fable|mythos|opus|sonnet|haiku)-((?:[5-9]|\d{2,})(?:-\d{1,2})?)(?!\d)/

// Earlier models, most specific first. Opus 4 and 4.1 are the dear ones, never 4.5 and later.
const ROWS_OLD: Array<[RegExp, number]> = [
  [/opus-4(?:-[01])?(?:$|[^-\d]|-20\d{6})/, 30],
  [/opus-4/, 10],
  [/haiku-3-5|3-5-haiku/, 1.6],
  [/sonnet/, 6],
  [/haiku/, 2],
]

/** Dollars per million tokens to write a 1 hour cache, or null for a model with no price here. */
export function writePrice(model: string | null | undefined): number | null {
  if (!model) return null
  const id = model.toLowerCase()
  const gen = GEN_5.exec(id)
  if (gen) return ROWS_5.find(([family]) => family === `${gen[1]}-${gen[2]}`)?.[1] ?? null
  return ROWS_OLD.find(([re]) => re.test(id))?.[1] ?? null
}

/** The estimate for re-writing `tokens` of chat, in dollars, or null when the model has no price. */
export function coldUsd(tokens: number, model: string | null | undefined, ttlMs: number): number | null {
  const price = writePrice(model)
  if (price === null || !(tokens > 0)) return null
  return (tokens * price * (ttlMs > 5 * 60_000 ? 1 : 0.625)) / 1e6
}

/** "about $0.73" for the cold line; "under 1¢" for a tiny one; '' when there is nothing honest to say. */
export function costLabel(usd: number | null): string {
  if (usd === null) return ''
  if (usd < 0.01) return 'under 1¢'
  return `about $${usd < 10 ? usd.toFixed(2) : Math.round(usd)}`
}
