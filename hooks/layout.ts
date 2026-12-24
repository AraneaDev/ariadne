import type { AriadneScope, ReportModel, ServerSummary } from '../types'
import { cells, clean, fit, wrap } from './kit/cells'
import { BLANK, MARKS, SIGNS, bar, footer, header, panel, roomIn, tabs, tiles } from './kit/parts'
import type { PanelRow, Row, State } from './kit/parts'

/*
 * What stands where in the pane, built from the AraneaDev UI kit. Nothing here
 * draws or knows a colour: pane.tsx does that.
 */

/** What pressing a segment does. */
export type Press = { kind: 'scope'; scope: AriadneScope } | { kind: 'open'; server: string } | { kind: 'back' }

/** One line of the pane. */
export type PaneRow = Row<Press>

/** What the pane is like now. */
export interface View {
  width: number
  /** The address of the button that has the keyboard, or null. */
  focused: string | null
  /** Whether there are keys to name. */
  isTerminal: boolean
}

const BYTES_PER_TOKEN = 3.6

/**
 * A token estimate, short enough for a column.
 * @param bytes The exact byte count.
 * @returns Such as `~7.5k`.
 */
export function tokens(bytes: number): string {
  const t = Math.round(bytes / BYTES_PER_TOKEN)
  return t < 1000 ? `~${t}` : `~${(t / 1000).toFixed(1)}k`
}

const count = (value: number, one: string, many = `${one}s`): string => `${value.toLocaleString('en-US')} ${value === 1 ? one : many}`

const top = (context: string, state: State, status: string, width: number): PaneRow =>
  header({ mark: MARKS.ariadne, name: 'ariadne', context, status: { state, text: status } }, width)

const paragraph = (text: string, width: number): PanelRow<Press>[] =>
  wrap(clean(text), roomIn(width)).map((l) => ({ cells: [{ text: l, tone: 'quiet' }] }))

const keys = (view: View, enter: string): PaneRow[] =>
  view.isTerminal ? [BLANK, footer([{ key: 'tab', does: 'move' }, { key: 'enter', does: enter }], view.width)] : []

/**
 * The pane when there is no report to show.
 * @param state How that stands.
 * @param status The short form, for the header.
 * @param text The sentence.
 * @param width The pane's width.
 * @returns The rows.
 */
export function notice(state: State, status: string, text: string, width: number): PaneRow[] {
  return [top('', state, status, width), BLANK, ...panel({ title: 'Ledger', rows: paragraph(text, width) }, width)]
}

const isDroppable = (s: ServerSummary): boolean => s.status === 'unused' || s.status === 'failing'

/** The header's verdict, in the same words the first panel starts from. */
function verdict(model: ReportModel): [State, string] {
  const drop = model.servers.filter(isDroppable).length
  if (model.servers.length === 0) return ['neutral', 'nothing recorded']
  if (drop > 0) return ['look', `${drop} to drop`]
  return model.servers.some((s) => s.status === 'unknown') ? ['neutral', 'too early to judge'] : ['fine', 'nothing to drop']
}

/**
 * The answer to the question the pane is opened with.
 * @param model The report.
 * @param view The pane.
 * @returns The panel.
 */
function dropPanel(model: ReportModel, view: View): PaneRow[] {
  const found = [...model.servers.filter((s) => s.status === 'unused'), ...model.servers.filter((s) => s.status === 'failing')]
  const rows = found.map((s): PanelRow<Press> => {
    const state: State = s.status === 'unused' ? 'look' : 'wrong'
    const note = s.status === 'unused' ? `${tokens(s.loaded?.upfront_bytes ?? 0)} a request, unused` : 'keeps failing to connect'
    const name = clean(s.name)
    const key = `drop:${s.key}`
    return {
      selected: view.focused === key,
      cells: [
        { text: `${SIGNS[state]} `, tone: state },
        { text: fit(name, Math.min(cells(name), Math.max(8, roomIn(view.width) - note.length - 4))), press: { kind: 'open', server: s.key }, key },
        { text: `  ${note}`, tone: 'quiet' },
      ],
    }
  })
  if (rows.length === 0) {
    rows.push(
      ...(model.servers.some((s) => s.status === 'unknown')
        ? paragraph('Nothing stands out yet, but some servers have too little recorded to judge.', view.width)
        : [{ cells: [{ text: `${SIGNS.fine} `, tone: 'good' }, { text: 'Nothing. Every server that costs you something gets used.' }] } satisfies PanelRow<Press>]),
    )
  }
  return panel({ title: 'What can I drop?', rows }, view.width)
}

/**
 * One server as a line: its name, a bar and two figures.
 * @param s The server.
 * @param view The pane.
 * @param nameWidth The columns every name in the list gets.
 * @param heaviest The most any server sends up front, or null to draw reach instead.
 * @returns The row.
 */
function serverRow(s: ServerSummary, view: View, nameWidth: number, heaviest: number | null): PanelRow<Press> {
  const reach = `${s.reached}/${s.tools ?? '?'}`.padStart(7)
  const calls = count(s.calls, 'call').padStart(13)
  // Left blank in the other lists, so the columns after it line up.
  const figure = (heaviest === null ? '' : tokens(s.loaded?.upfront_bytes ?? 0)).padStart(8)
  const room = Math.min(20, roomIn(view.width) - nameWidth - 1 - figure.length - reach.length - calls.length)
  const drawn = room < 4 ? [] : heaviest === null
    ? bar(s.reached, s.tools ?? 0, room, 'fine')
    : bar(s.loaded?.upfront_bytes ?? 0, heaviest, room)
  const key = `list:${s.key}`
  return {
    selected: view.focused === key,
    cells: [
      { text: fit(clean(s.name), nameWidth), press: { kind: 'open', server: s.key }, key },
      { text: ' ' },
      ...drawn,
      { text: figure },
      { text: reach, tone: 'quiet' },
      ...(room < 0 ? [] : [{ text: calls, tone: 'quiet' as const }]),
    ],
  }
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
 * @param view The pane.
 * @returns The rows.
 */
export function overview(model: ReportModel, scope: AriadneScope, view: View): PaneRow[] {
  const { width } = view
  const calls = count(model.calls, 'call')
  const [state, status] = verdict(model)
  const tab = (own: AriadneScope, label: string) => ({ label, press: { kind: 'scope', scope: own } as const, key: `scope:${own}` })
  const rows: PaneRow[] = [
    top(scope === 'all' ? `${count(model.sessions, 'session')} · ${calls}` : calls, state, status, width),
    BLANK,
    tabs<Press>([tab('all', 'All sessions'), tab('session', 'This session')], scope === 'all' ? 0 : 1, width),
    BLANK,
  ]
  if (model.servers.length === 0) return [...rows, ...panel({ title: 'Servers', rows: paragraph('No MCP servers recorded yet.', width) }, width), ...keys(view, 'open')]

  const of = (wanted: ServerSummary['status']): number => model.servers.filter((s) => s.status === wanted).length
  const sent = model.servers.filter((s) => (s.loaded?.upfront_bytes ?? 0) > 0)
  const quiet = model.servers.filter((s) => s.loaded?.upfront_bytes === 0)
  const unknown = model.servers.filter((s) => s.loaded === null)
  const total = tokens(sent.reduce((sum, s) => sum + (s.loaded?.upfront_bytes ?? 0), 0))
  rows.push(
    ...tiles([
      { label: 'Every request', figure: total, remark: 'tokens', state: 'neutral' },
      { label: 'Servers', figure: String(model.servers.length), state: 'neutral' },
      { label: 'Unused', figure: String(of('unused')), state: of('unused') > 0 ? 'look' : 'fine' },
      { label: 'Failing', figure: String(of('failing')), state: of('failing') > 0 ? 'wrong' : 'fine' },
    ], width),
    BLANK,
    ...dropPanel(model, view),
  )

  const longest = Math.max(...model.servers.map((s) => cells(clean(s.name))))
  const nameWidth = Math.min(longest, Math.max(10, Math.floor(width * 0.4)))
  const list = (title: string, note: string, servers: ServerSummary[], heaviest: number | null): void => {
    if (servers.length > 0) rows.push(BLANK, ...panel({ title, note, rows: servers.map((s) => serverRow(s, view, nameWidth, heaviest)) }, width))
  }
  list('Sent with every request', `${total} tokens`, sent, Math.max(0, ...sent.map((s) => s.loaded?.upfront_bytes ?? 0)))
  list('Deferred until used', 'costs only the names', quiet, null)
  list('Not recorded', 'what was sent is unknown', unknown, null)

  const worth = [...notes(model), ...(model.removed.length > 0 ? [`No longer configured: ${model.removed.join(', ')}`] : [])]
  if (worth.length > 0) rows.push(BLANK, ...panel({ title: 'Worth knowing', rows: worth.flatMap((t) => paragraph(t, width)) }, width))
  return [...rows, ...keys(view, 'open')]
}

/**
 * Everything about one server.
 * @param model The report it is part of.
 * @param s The server.
 * @param view The pane.
 * @returns The rows.
 */
export function detail(model: ReportModel, s: ServerSummary, view: View): PaneRow[] {
  const { width } = view
  const line = (label: string, value: string, state?: State): PanelRow<Press> =>
    ({ cells: [{ text: label.padEnd(12), tone: 'quiet' }, { text: value, ...(state ? { tone: 'wrong' as const } : {}) }] })
  const bytes = (value: number): string => `${tokens(value)} tokens, ${value.toLocaleString('en-US')} bytes`
  const failed = s.errors ? s.errors.failed : 0
  const status: [State, string] =
    s.status === 'unused' ? ['look', 'unused'] : s.status === 'failing' ? ['wrong', 'failing'] : s.status === 'used' ? ['fine', 'used'] : ['neutral', s.status]
  const back: PaneRow = [{ text: '‹ All servers', tone: 'accent', press: { kind: 'back' }, key: 'back', ...(view.focused === 'back' ? { bold: true, fill: 'selected' as const } : {}) }]
  const rows: PaneRow[] = [
    top(clean(s.name), ...status, width),
    BLANK,
    back,
    BLANK,
    ...panel({ title: 'Server', note: s.name, rows: [
      line('up front', s.loaded ? `${bytes(s.loaded.upfront_bytes)}, ${count(s.loaded.upfront_tools, 'tool')}` : 'not recorded'),
      line('deferred', s.loaded ? `${count(s.loaded.deferred_tools, 'tool')}, ${s.loaded.fetched_tools} fetched` : 'not recorded'),
      line('defined', s.defined_bytes === null ? `unmeasured (${s.unmeasured})` : bytes(s.defined_bytes)),
      { cells: [{ text: 'reach'.padEnd(12), tone: 'quiet' }, ...bar(s.reached, s.tools ?? 0, Math.min(16, roomIn(width) - 12), 'fine'), { text: ` ${s.reached} of ${s.tools ?? '?'} tools` }] },
      line('calls', s.calls.toLocaleString('en-US')),
      line('errors', s.errors ? `${failed} of ${s.errors.counted}` : s.calls === 0 ? 'no calls' : 'not recorded', failed > 0 ? 'wrong' : undefined),
      line('returned', bytes(s.returned_bytes)),
      ...(s.largest ? [line('largest', `${bytes(s.largest.bytes)}, ${s.largest.tool}`)] : []),
      ...(s.p50_ms === null ? [] : [line('latency', `${s.p50_ms} ms median, ${s.p95_ms} ms p95`)]),
    ] }, width),
  ]
  const own = model.findings.filter((f) => f.servers.includes(s.key))
  if (own.length > 0) {
    rows.push(BLANK, ...panel({ title: 'Findings', rows: own.flatMap((f): PanelRow<Press>[] => [
      ...wrap(clean(f.title), roomIn(width)).map((l) => ({ cells: [{ text: l }] })),
      ...f.evidence.flatMap((e) => paragraph(e, width)),
    ]) }, width))
  }
  return [...rows, ...keys(view, 'back')]
}
