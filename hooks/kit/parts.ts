// AraneaDev UI kit 0.1.0, a copy from aranea-marketplace/ui-kit. Do not edit it here.
import { cells, clean, fit } from './cells'
import type { Tone } from './colours'
import { TOKENS } from './tokens'

/**
 * The parts every AraneaDev pane and terminal app is built from. Each takes
 * data and a width and gives back rows of text. A segment names what its
 * colour is for; paint.ts and ansi.ts turn that into a colour.
 */

/**
 * A run of text in one style. `press` is whatever the tool wants back when it
 * is pressed, `key` its address, and `hotkey` the key that presses it too.
 * Neighbours with the same `key` are one button; see `groups`.
 */
export interface Segment<P = never> {
  text: string
  tone?: Tone
  bold?: boolean
  fill?: Tone
  press?: P
  key?: string
  hotkey?: string
}

/** One line. */
export type Row<P = never> = Segment<P>[]

/** How something stands. It has one colour and one sign everywhere. */
export type State = 'neutral' | 'fine' | 'look' | 'wrong'

/** The mark of each tool, two cells wide. */
export const MARKS = TOKENS.marks

/** The sign that says a state without colour. */
export const SIGNS: Readonly<Record<State, string>> = TOKENS.signs

/** The colour of a state. */
export const STATE_TONES: Readonly<Record<State, Tone>> = { neutral: 'second', fine: 'good', look: 'look', wrong: 'wrong' }

/** From this width four tiles stand on a row, below it two. */
const WIDE_ENOUGH_FOR_FOUR = 64
/** A context shorter than this says nothing, so it is left out. */
const SHORTEST_CONTEXT = 6

/** Below this there is no room for a chip and the signs beside it. */
const NARROWEST_TABS = 8

export const BLANK: Row = [{ text: ' ' }]

/** How many cells a row takes. */
export const sizeOf = (row: readonly Segment<unknown>[]): number => row.reduce((sum, s) => sum + cells(s.text), 0)

/** A row cut at `width`, with a sign that something is missing. */
export function clip<P>(row: Row<P>, width: number): Row<P> {
  const safe = row.map((s) => ({ ...s, text: clean(s.text) }))
  if (sizeOf(safe) <= width) return safe
  const out: Row<P> = []
  let left = width
  for (const [i, s] of safe.entries()) {
    if (left <= 0) break
    const size = cells(s.text)
    const isLast = sizeOf(safe.slice(i + 1)) === 0
    const fits = size < left || (size === left && isLast)
    // A space more than there is room for makes `fit` show the cut.
    out.push(fits ? s : { ...s, text: fit(s.text + ' '.repeat(left + 1), left) })
    left -= size
  }
  return out
}

/** What is drawn as one element: a run of plain text, or a button with all its pieces. */
export interface Group<P = never> {
  segments: Row<P>
  press?: P
  key?: string
  hotkey?: string
}

/** A row as the elements to draw. The pieces of one button come together, so a press lands anywhere on it. */
export function groups<P>(row: Row<P>): Group<P>[] {
  const out: Group<P>[] = []
  for (const s of row) {
    const last = out.at(-1)
    if (s.press !== undefined && s.key !== undefined && last?.press !== undefined && last.key === s.key) {
      last.segments.push(s)
      continue
    }
    out.push({
      segments: [s],
      ...(s.press === undefined ? {} : { press: s.press }),
      ...(s.key === undefined ? {} : { key: s.key }),
      ...(s.hotkey === undefined ? {} : { hotkey: s.hotkey }),
    })
  }
  return out
}

/** Two rows as one, the second against the right edge. The first gives way. */
export function spread<P>(left: Row<P>, right: Row<P>, width: number): Row<P> {
  const end = clip(right, width)
  if (end.length === 0) return clip(left, width)
  const start = clip(left, Math.max(0, width - sizeOf(end) - 2))
  return [...start, { text: ' '.repeat(Math.max(0, width - sizeOf(start) - sizeOf(end))) }, ...end]
}

/** The top line: whose pane this is, what it is about, and the one thing to know. */
export function header(
  { mark, name, context, status }: { mark: string; name: string; context: string; status: { state: State; text: string } },
  width: number,
): Row {
  const own: Row = [{ text: mark, tone: 'accent' }, { text: '  ' }, { text: name, tone: 'text', bold: true }]
  const end = clip<never>([{ text: `${SIGNS[status.state]} ${status.text}`, tone: STATE_TONES[status.state] }], Math.max(0, width - sizeOf(own) - 2))
  const room = width - sizeOf(own) - 2 - sizeOf(end) - 2
  const about: Row = room >= SHORTEST_CONTEXT && context !== '' ? [{ text: '  ' }, ...clip<never>([{ text: context, tone: 'quiet' }], room)] : []
  return spread<never>([...own, ...about], end, width)
}

/** The views of a pane, the open one as a chip. When they do not all fit, those around the open one stay. */
export function tabs<P>(items: readonly { label: string; press: P; key?: string }[], active: number, width: number): Row<P> {
  const labels = items.map((item) => fit(clean(item.label), Math.min(cells(clean(item.label)), Math.max(1, width - 8))))
  const size = (from: number, to: number): number => labels.slice(from, to + 1).reduce((sum, l) => sum + cells(l) + 3, -1)
  const isAll = size(0, items.length - 1) <= width
  let [from, to] = isAll ? [0, items.length - 1] : [active, active]
  // Two cells on each side are kept for the sign that there is more.
  for (let isGrown = !isAll; isGrown; ) {
    isGrown = false
    if (to + 1 < items.length && size(from, to + 1) <= width - 4) [to, isGrown] = [to + 1, true]
    if (from > 0 && size(from - 1, to) <= width - 4) [from, isGrown] = [from - 1, true]
  }
  if (width < NARROWEST_TABS) return clip<P>([{ text: labels[active] ?? '', tone: 'accent', bold: true }], width)
  const row: Row<P> = from > 0 ? [{ text: '… ', tone: 'quiet' }] : []
  for (let i = from; i <= to; i++) {
    const item = items[i]!
    if (i > from) row.push({ text: ' ' })
    row.push(
      i === active
        ? { text: ` ${labels[i]!} `, tone: 'accent', fill: 'selected', bold: true }
        : { text: ` ${labels[i]!} `, tone: 'quiet', press: item.press, ...(item.key === undefined ? {} : { key: item.key }) },
    )
  }
  if (to < items.length - 1) row.push({ text: ' …', tone: 'quiet' })
  return row
}

export interface Tile {
  label: string
  figure: string
  remark?: string
  state: State
}

/** The figures a pane leads with. A remark that does not fit whole is left out. */
export function tiles(items: readonly Tile[], width: number): Row[] {
  const across = Math.min(items.length, width >= WIDE_ENOUGH_FOR_FOUR ? 4 : 2)
  const rows: Row[] = []
  for (let at = 0; at < items.length; at += across) {
    if (at > 0) rows.push(BLANK)
    const labels: Row = []
    const figures: Row = []
    for (const [i, tile] of items.slice(at, at + across).entries()) {
      const own = Math.floor((width - (across - 1)) / across) + (i < (width - (across - 1)) % across ? 1 : 0)
      const room = Math.max(0, own - 2)
      const edge: Row = [{ text: '▎', tone: STATE_TONES[tile.state], fill: 'panel' }, { text: ' ', fill: 'panel' }]
      const figure = clean(tile.figure)
      const remark = ` ${clean(tile.remark ?? '')}`
      const size = Math.min(cells(figure), room)
      const isRemarked = tile.remark !== undefined && cells(figure) + cells(remark) <= room
      if (i > 0) {
        labels.push({ text: ' ' })
        figures.push({ text: ' ' })
      }
      labels.push(...edge, { text: fit(clean(tile.label).toUpperCase(), room), tone: 'quiet', fill: 'panel' })
      figures.push(
        ...edge,
        { text: fit(figure, size), tone: 'text', bold: true, fill: 'panel' },
        { text: fit(isRemarked ? remark : '', room - size), tone: 'quiet', fill: 'panel' },
      )
    }
    rows.push(clip<never>(labels, width), clip<never>(figures, width))
  }
  return rows
}

export interface PanelRow<P = never> {
  cells: Row<P>
  selected?: boolean
}

/** The cells a panel's rows have for themselves, inside its edges. */
export const roomIn = (width: number): number => Math.max(1, width - 3)

/** A titled block. The selected row has an edge, its own fill and a bold first cell, so it shows without colour too. */
export function panel<P>({ title, note, rows }: { title: string; note?: string; rows: readonly PanelRow<P>[] }, width: number): Row<P>[] {
  const line = (content: Row<P>, fill: Tone, edge: Segment<P>): Row<P> => {
    const inside = clip(content, roomIn(width))
    const rest = Math.max(0, width - 2 - sizeOf(inside))
    if (width < 3) return clip<P>([{ ...edge, fill }, { text: ' ', fill }], width)
    return [{ ...edge, fill }, { text: ' ', fill }, ...inside.map((s) => ({ ...s, fill: s.fill ?? fill })), { text: ' '.repeat(rest), fill }]
  }
  const none: Segment<P> = { text: ' ' }
  const heading: Row<P> = [
    { text: title.toUpperCase(), tone: 'second', bold: true },
    ...(note === undefined ? [] : [{ text: `  ${note}`, tone: 'quiet' } as Segment<P>]),
  ]
  return [
    line(heading, 'panel', none),
    ...rows.map((row) => {
      if (!row.selected) return line(row.cells, 'panel', none)
      const pressed = row.cells.findIndex((s) => s.press !== undefined)
      const first = pressed >= 0 ? pressed : row.cells.findIndex((s) => s.text.trim() !== '')
      const content = row.cells.map((s, i): Segment<P> => ({
        ...s,
        ...(s.tone === 'quiet' ? { tone: 'quietSelected' } : {}),
        ...(i === first ? { bold: true } : {}),
      }))
      return line(content, 'selected', { text: '▎', tone: 'accent' })
    }),
  ]
}

/** A share as a line. Anything above zero fills at least one cell. */
export function bar(part: number, whole: number, width: number, state?: State): Row {
  const share = whole > 0 ? Math.min(1, part / whole) : 0
  if (width <= 0) return []
  const filled = part > 0 ? Math.min(width, Math.max(1, Math.round(share * width))) : 0
  const row: Row = [
    { text: '━'.repeat(filled), tone: state === undefined ? 'accent' : STATE_TONES[state] },
    { text: '─'.repeat(width - filled), tone: 'line' },
  ]
  return row.filter((s) => s.text !== '')
}

/**
 * The keys that work here. One that does not fit whole is left out, with those after it.
 *
 * With `press` the item is a button and its key a hotkey, which works only
 * while the button is drawn. Leave `press` out for a key Claude Code handles itself.
 */
export function footer<P = never>(keys: readonly { key: string; does: string; press?: P }[], width: number): Row<P> {
  const row: Row<P> = []
  for (const { key, does, press } of keys) {
    const button = press === undefined ? {} : { press, key: `key:${key}`, hotkey: key }
    const next: Row<P> = [
      ...(row.length > 0 ? [{ text: '  ' }] : []),
      { text: key, tone: 'accent', ...button },
      { text: ` ${clean(does)}`, tone: 'quiet', ...button },
    ]
    if (sizeOf(row) + sizeOf(next) > width) break
    row.push(...next)
  }
  return row
}
