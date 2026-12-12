/**
 * Splits `width` cells among `tokens` in proportion (largest remainder). An entry
 * too small for a cell gets none; the legend still lists it.
 */
export const allocate = (tokens: readonly number[], width: number): number[] => {
  const total = tokens.reduce((sum, t) => sum + t, 0)

  if (total <= 0 || width <= 0) {
    return tokens.map(() => 0)
  }

  const ideal = tokens.map(t => (t / total) * width)
  const cells = ideal.map(x => Math.floor(x))
  let spare = width - cells.reduce((sum, c) => sum + c, 0)

  while (spare > 0) {
    let pick = 0

    cells.forEach((c, i) => {
      if ((ideal[i] ?? 0) - c > (ideal[pick] ?? 0) - (cells[pick] ?? 0)) {
        pick = i
      }
    })

    cells[pick] = (cells[pick] ?? 0) + 1
    spare -= 1
  }

  return cells
}

/**
 * Cells for each category, then for the free space. The coloured length comes
 * from the total, so it matches the printed percent; anything used at all shows
 * one cell. `reserve` cells at the right end belong to the autocompact buffer.
 */
export const contextCells = (tokens: readonly number[], max: number, width: number, reserve: number): number[] => {
  const room = Math.max(0, width - reserve)
  const total = tokens.reduce((sum, t) => sum + t, 0)
  const used = total > 0 && max > 0 ? Math.min(room, Math.max(1, Math.round((total / max) * width))) : 0

  return [...allocate(tokens, used), room - used]
}

export type Run = { text: string; backgroundColor: string }

/**
 * Turns one colour per cell into runs of spaces on that background. A background
 * fills its whole cell; block characters come from the terminal's font and can
 * leave seams and uneven edges.
 */
export const paint = (cells: readonly string[]): Run[] => {
  const runs: Run[] = []

  for (const color of cells) {
    const last = runs[runs.length - 1]

    if (last && last.backgroundColor === color) {
      last.text += ' '
    } else {
      runs.push({ text: ' ', backgroundColor: color })
    }
  }

  return runs
}

const trim = (n: number, digits: number): string => n.toFixed(digits).replace(/\.0$/, '')

export const compact = (n: number): string => {
  if (n >= 1_000_000) {
    return `${trim(n / 1_000_000, 1)}M`
  }

  if (n >= 10_000) {
    return `${Math.round(n / 1000)}k`
  }

  return n >= 1000 ? `${trim(n / 1000, 1)}k` : `${Math.round(n)}`
}

export const percent = (part: number, whole: number): string => {
  const p = whole > 0 ? (part / whole) * 100 : 0

  return `${p > 0 && p < 1 ? trim(Math.max(0.1, p), 1) : Math.round(p)}%`
}

const channels = (hex: string): number[] | undefined => {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)

  return match ? match.slice(1).map(pair => parseInt(pair, 16)) : undefined
}

/** The colour `t` of the way from `from` to `to`, both `#rrggbb`; `from` as it is when either is not. */
export const blend = (from: string, to: string, t: number): string => {
  const a = channels(from)
  const b = channels(to)

  if (!a || !b) {
    return from
  }

  return `#${a.map((x, i) => Math.round(x + ((b[i] ?? x) - x) * t).toString(16).padStart(2, '0')).join('')}`
}

/** Fast at first, settling at the end. */
export const easeOut = (t: number): number => 1 - (1 - t) ** 3

/** Rows a wrapping row of items takes: `widths` laid left to right, `gap` cells apart. */
export const wrapRows = (widths: readonly number[], gap: number, width: number): number => {
  let rows = 0
  let used = 0

  for (const w of widths) {
    if (rows === 0 || used + gap + w > width) {
      rows += 1
      used = w
    } else {
      used += gap + w
    }
  }

  return rows
}

// Claude Code gives everything at the bottom half the terminal's rows, the
// prompt's four included, and clips what does not fit. Two of the rest are
// left for a status line and the mode line.
const OTHER_ROWS = 6
// The box's border, the header and the bar.
const BOX_ROWS = 4

/**
 * How much of the drawing a terminal of `rows` rows has room for: the whole
 * box, the box without its legend, or the header and bar alone.
 */
export const fit = (rows: number, legendRows: number): 'full' | 'boxed' | 'bare' => {
  const room = Math.floor(rows / 2) - OTHER_ROWS

  if (BOX_ROWS + legendRows <= room) {
    return 'full'
  }

  return BOX_ROWS <= room ? 'boxed' : 'bare'
}
