// Two small text helpers for the pane's step words. (The plan itself, and the bar above the prompt,
// moved to the overview mod.)

export const oneLine = (t: string) => t.replace(/\s+/g, ' ').trim()
export const cut = (t: string, n: number) => (n <= 0 ? '' : t.length > n ? `${t.slice(0, Math.max(0, n - 1))}…` : t)
