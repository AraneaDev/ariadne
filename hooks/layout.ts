import type { AriadneScope, ReportModel, ServerSummary } from '../types'

/**
 * The colours, as Claude Code theme keys, so the pane follows the person's theme
 * the way the Knossos pane does. Colour marks what matters: a title, a status, the
 * part of a bar that is filled. Everything secondary stays grey.
 */
const TITLE = 'claude'
const SECONDARY = 'inactive'
const FAINT = 'subtle'
const ACCENT = 'suggestion'
const GOOD = 'success'
const WARN = 'warning'
const BAD = 'error'

/** The theme keys a segment can carry. */
export type Colour = typeof TITLE | typeof SECONDARY | typeof FAINT | typeof ACCENT | typeof GOOD | typeof WARN | typeof BAD

/** What pressing a segment does. */
export type Press = { kind: 'scope'; scope: AriadneScope } | { kind: 'open'; server: string } | { kind: 'back' }

/** A run of text in one style. */
export interface Segment {
  text: string
  color?: Colour
  bold?: boolean
  press?: Press
}

/** One line of the pane. */
export type Row = Segment[]

const BYTES_PER_TOKEN = 3.6
const BLANK: Row = [{ text: ' ' }]

/**
 * A token estimate, short enough for a column.
 * @param bytes The exact byte count.
 * @returns Such as `~7.5k`.
 */
export function tokens(bytes: number): string {
  const t = Math.round(bytes / BYTES_PER_TOKEN)
  return t < 1000 ? `~${t}` : `~${(t / 1000).toFixed(1)}k`
}

/**
 * Text cut or padded to an exact width.
 * @param text The text.
 * @param width The columns it gets.
 * @returns Exactly that many characters.
 */
export function fit(text: string, width: number): string {
  if (text.length <= width) return text.padEnd(width)
  return width < 2 ? text.slice(0, width) : `${text.slice(0, width - 1)}…`
}

/**
 * A bar with its empty part still visible.
 * @param part How much is filled.
 * @param whole What a full bar stands for.
 * @param width Its length in columns.
 * @param color The colour of the filled part.
 * @returns Two segments. Anything above zero fills at least one column.
 */
export function bar(part: number, whole: number, width: number, color: Colour): Segment[] {
  const share = whole > 0 ? Math.min(1, part / whole) : 0
  const filled = part > 0 ? Math.max(1, Math.round(share * width)) : 0
  const parts: Segment[] = [
    { text: '━'.repeat(filled), color },
    { text: '─'.repeat(width - filled), color: FAINT },
  ]
  return parts.filter((s) => s.text !== '')
}

/**
 * Cut a row at the pane's edge, with a sign that something is missing.
 * @param row The row.
 * @param width The pane's width.
 * @returns The row, never wider than the pane.
 */
function clip(row: Row, width: number): Row {
  let left = width
  const total = row.reduce((sum, s) => sum + s.text.length, 0)
  if (total <= width) return row
  const out: Row = []
  for (const s of row) {
    if (left <= 0) break
    out.push(s.text.length < left ? s : { ...s, text: fit(`${s.text} `, left) })
    left -= s.text.length
  }
  return out
}

const count = (value: number, one: string, many = `${one}s`): string => `${value.toLocaleString('en-US')} ${value === 1 ? one : many}`

/**
 * A card's title, with an aside in grey.
 * @param text The title.
 * @param aside What stands behind it.
 * @returns The row.
 */
function title(text: string, aside = ''): Row {
  return [{ text, color: TITLE, bold: true }, ...(aside ? [{ text: `  ${aside}`, color: SECONDARY } as Segment] : [])]
}

/**
 * Break text into lines at spaces.
 * @param text The text.
 * @param width The columns a line gets.
 * @returns The lines.
 */
export function wrap(text: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    if (line !== '' && line.length + 1 + word.length > width) {
      lines.push(line)
      line = word
    } else {
      line = line === '' ? word : `${line} ${word}`
    }
  }
  return [...lines, line].map((l) => fit(l, Math.min(width, l.length)))
}

const paragraph = (text: string, width: number, color: Colour = SECONDARY): Row[] =>
  wrap(text, Math.max(10, width - 2)).map((l) => [{ text: `  ${l}`, color }])

/**
 * The answer to the question the pane is opened with.
 * @param model The report.
 * @param width The pane's width.
 * @returns The card.
 */
function dropCard(model: ReportModel, width: number): Row[] {
  const rows: Row[] = [title('What can I drop?')]
  const unused = model.servers.filter((s) => s.status === 'unused')
  const failing = model.servers.filter((s) => s.status === 'failing')
  for (const s of unused) {
    rows.push([
      { text: '  ● ', color: WARN },
      { text: fit(s.name, Math.min(s.name.length, width - 30)), press: { kind: 'open', server: s.key } },
      { text: `  ${tokens(s.loaded?.upfront_bytes ?? 0)} a request, unused`, color: SECONDARY },
    ])
  }
  for (const s of failing) {
    rows.push([
      { text: '  ● ', color: BAD },
      { text: fit(s.name, Math.min(s.name.length, width - 30)), press: { kind: 'open', server: s.key } },
      { text: '  keeps failing to connect', color: SECONDARY },
    ])
  }
  if (unused.length + failing.length > 0) return rows

  const undecided = model.servers.some((s) => s.status === 'unknown')
  if (undecided) return [...rows, ...paragraph('Nothing stands out yet, but some servers have too little recorded to judge.', width)]
  return [...rows, [{ text: '  ✓ ', color: GOOD }, { text: 'Nothing. Every server that costs you something gets used.' }]]
}

/**
 * One server as a line: its name, a bar and two figures.
 * @param s The server.
 * @param width The pane's width.
 * @param nameWidth The columns every name in the list gets.
 * @param heaviest The most any server sends up front, or null to draw reach instead.
 * @returns The row.
 */
function serverRow(s: ServerSummary, width: number, nameWidth: number, heaviest: number | null): Row {
  const reach = `${s.reached}/${s.tools ?? '?'}`.padStart(7)
  const calls = count(s.calls, 'call').padStart(13)
  // Left blank in the other lists, so the columns after it line up.
  const figure = (heaviest === null ? '' : tokens(s.loaded?.upfront_bytes ?? 0)).padStart(8)
  const room = Math.min(20, width - 2 - nameWidth - 1 - figure.length - reach.length - calls.length)
  const drawn = room < 4 ? [] : heaviest === null
    ? bar(s.reached, s.tools ?? 0, room, GOOD)
    : bar(s.loaded?.upfront_bytes ?? 0, heaviest, room, ACCENT)
  return [
    { text: '  ' },
    { text: fit(s.name, nameWidth), press: { kind: 'open', server: s.key } },
    { text: ' ' },
    ...drawn,
    { text: figure },
    { text: reach, color: SECONDARY },
    ...(room < 0 ? [] : [{ text: calls, color: SECONDARY } as Segment]),
  ]
}

/**
 * What stands out, one line per kind of finding.
 * @param model The report.
 * @returns The lines, without what the drop card already says.
 */
function notes(model: ReportModel): string[] {
  const of = (id: string): number => model.findings.filter((f) => f.id === id).length
  const larger = of('larger-than-advertised')
  const twice = of('twice-over')
  const low = of('low-reach')
  return [
    ...(larger > 0 ? [`${count(larger, 'tool')} ${larger === 1 ? 'returns' : 'return'} far more than described.`] : []),
    ...(twice > 0 ? [`${count(twice, 'pair')} of servers overlap.`] : []),
    ...(low > 0 ? [`${count(low, 'large server')} ${low === 1 ? 'is' : 'are'} used for one or two tools.`] : []),
  ]
}

/**
 * The overview.
 * @param model The report.
 * @param scope Which sessions it covers.
 * @param width The pane's width.
 * @returns The rows.
 */
export function overview(model: ReportModel, scope: AriadneScope, width: number): Row[] {
  const tab = (own: AriadneScope, text: string): Segment =>
    own === scope ? { text, color: ACCENT, bold: true } : { text, color: SECONDARY, press: { kind: 'scope', scope: own } }
  const rows: Row[] = [
    [tab('all', 'All sessions'), { text: '  ' }, tab('session', 'This session')],
    [{ text: scope === 'all' ? `${count(model.sessions, 'session')}, ${count(model.calls, 'tool call')}` : count(model.calls, 'tool call'), color: SECONDARY }],
    BLANK,
  ]
  if (model.servers.length === 0) return [...rows, [{ text: 'No MCP servers recorded yet.', color: SECONDARY }]]

  rows.push(...dropCard(model, width), BLANK)

  const sent = model.servers.filter((s) => (s.loaded?.upfront_bytes ?? 0) > 0)
  const quiet = model.servers.filter((s) => s.loaded?.upfront_bytes === 0)
  const unknown = model.servers.filter((s) => s.loaded === null)
  const nameWidth = Math.min(Math.max(...model.servers.map((s) => s.name.length)), Math.max(10, Math.floor(width * 0.4)))
  const list = (heading: Row, servers: ServerSummary[], heaviest: number | null): void => {
    if (servers.length > 0) rows.push(heading, ...servers.map((s) => serverRow(s, width, nameWidth, heaviest)), BLANK)
  }
  const total = sent.reduce((sum, s) => sum + (s.loaded?.upfront_bytes ?? 0), 0)
  list(title('Sent with every request', `${tokens(total)} tokens`), sent, sent[0]?.loaded?.upfront_bytes ?? 0)
  list(title('Deferred until used', 'costs only the names'), quiet, null)
  list(title('Not recorded', 'what was sent is unknown'), unknown, null)

  const worth = notes(model)
  if (worth.length > 0) rows.push(title('Worth knowing'), ...worth.flatMap((t) => paragraph(t, width)), BLANK)
  if (model.removed.length > 0) rows.push(...paragraph(`No longer configured: ${model.removed.join(', ')}`, width, FAINT))
  while (rows.at(-1) === BLANK) rows.pop()
  return rows.map((r) => clip(r, width))
}

/**
 * Everything about one server.
 * @param model The report it is part of.
 * @param s The server.
 * @param width The pane's width.
 * @returns The rows.
 */
export function detail(model: ReportModel, s: ServerSummary, width: number): Row[] {
  const line = (label: string, value: string, color?: Colour): Row =>
    [{ text: `  ${label.padEnd(12)}`, color: SECONDARY }, { text: value, ...(color ? { color } : {}) }]
  const bytes = (value: number): string => `${tokens(value)} tokens, ${value.toLocaleString('en-US')} bytes`
  const failed = s.errors ? s.errors.failed : 0
  const rows: Row[] = [
    [{ text: '‹ All servers', color: ACCENT, press: { kind: 'back' } }],
    BLANK,
    [{ text: s.name, color: TITLE, bold: true }],
    line('up front', s.loaded ? `${bytes(s.loaded.upfront_bytes)}, ${count(s.loaded.upfront_tools, 'tool')}` : 'not recorded'),
    line('deferred', s.loaded ? `${count(s.loaded.deferred_tools, 'tool')}, ${s.loaded.fetched_tools} fetched` : 'not recorded'),
    line('defined', s.defined_bytes === null ? `unmeasured (${s.unmeasured})` : bytes(s.defined_bytes)),
    [{ text: `  ${'reach'.padEnd(12)}`, color: SECONDARY }, ...bar(s.reached, s.tools ?? 0, 16, GOOD), { text: ` ${s.reached} of ${s.tools ?? '?'} tools` }],
    line('calls', s.calls.toLocaleString('en-US')),
    line('errors', s.errors ? `${failed} of ${s.errors.counted}` : s.calls === 0 ? 'no calls' : 'not recorded', failed > 0 ? BAD : undefined),
    line('returned', bytes(s.returned_bytes)),
    ...(s.largest ? [line('largest', `${bytes(s.largest.bytes)}, ${s.largest.tool}`)] : []),
    ...(s.p50_ms === null ? [] : [line('latency', `${s.p50_ms} ms median, ${s.p95_ms} ms p95`)]),
  ]
  const own = model.findings.filter((f) => f.servers.includes(s.key))
  if (own.length > 0) rows.push(BLANK, title('Findings'))
  for (const f of own) {
    rows.push(...wrap(f.title, width - 2).map((l): Row => [{ text: `  ${l}` }]))
    for (const e of f.evidence) rows.push(...paragraph(e, width))
  }
  return rows.map((r) => clip(r, width))
}
