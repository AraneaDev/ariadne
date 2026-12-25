import type { AriadneScope, ReportModel, ServerSummary } from '../types'
import { cells, clean, fit, wrap } from './kit/cells'
import { BLANK, MARKS, SIGNS, bar, footer, header, panel, roomIn, sizeOf, table, tabs, tiles } from './kit/parts'
import type { PanelRow, Row, Screen, State } from './kit/parts'

/*
 * What stands where in the pane, built from the AraneaDev UI kit. Nothing here
 * draws or knows a colour: pane.tsx does that.
 */

/** What pressing a segment does. */
export type Press = { kind: 'scope'; scope: AriadneScope } | { kind: 'open'; server: string } | { kind: 'back' }

/** One line of the pane. */
export type PaneRow = Row<Press>

/** The pane in its three parts: the middle one scrolls. */
export type PaneScreen = Screen<Press>

/** What the pane is like now. */
export interface View {
  width: number
  /** Whether there is space for air around the text. */
  roomy: boolean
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

const paragraph = (text: string, view: View): PanelRow<Press>[] =>
  wrap(clean(text), roomIn(view.width, view)).map((l) => ({ cells: [{ text: l, tone: 'quiet' }] }))

const keys = (view: View, enter: string): PaneRow[] =>
  view.isTerminal ? [BLANK, footer([{ key: 'tab', does: 'move' }, { key: 'enter', does: enter }], view.width)] : []

/**
 * The pane when there is no report to show.
 * @param state How that stands.
 * @param status The short form, for the header.
 * @param text The sentence.
 * @param view The pane.
 * @returns The screen.
 */
export function notice(state: State, status: string, text: string, view: View): PaneScreen {
  return { head: [top('', state, status, view.width), BLANK], body: panel({ title: 'Ledger', rows: paragraph(text, view) }, view.width, view), foot: [] }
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
  const reason = (s: ServerSummary): string => s.status === 'unused' ? `${tokens(s.loaded?.upfront_bytes ?? 0)} a request, unused` : 'keeps failing to connect'
  // As wide in every row, so that the reasons stand in one column.
  const left = roomIn(view.width, view) - Math.max(0, ...found.map((s) => reason(s).length)) - 4
  const nameWidth = Math.min(Math.max(8, left), Math.max(0, ...found.map((s) => cells(clean(s.name)))))
  const rows = found.map((s): PanelRow<Press> => {
    const state: State = s.status === 'unused' ? 'look' : 'wrong'
    const name = fit(clean(s.name), nameWidth).trimEnd()
    const key = `drop:${s.key}`
    return {
      selected: view.focused === key,
      cells: [
        { text: `${SIGNS[state]} `, tone: state },
        { text: name, press: { kind: 'open', server: s.key }, key },
        { text: `${' '.repeat(nameWidth - cells(name) + 2)}${reason(s)}`, tone: 'quiet' },
      ],
    }
  })
  if (rows.length === 0) {
    rows.push(
      ...(model.servers.some((s) => s.status === 'unknown')
        ? paragraph('Nothing stands out yet, but some servers have too little recorded to judge.', view)
        : [{ cells: [{ text: `${SIGNS.fine} `, tone: 'good' }, { text: 'Nothing. Every server that costs you something gets used.' }] } satisfies PanelRow<Press>]),
    )
  }
  return panel({ title: 'What can I drop?', rows }, view.width, view)
}

/** The columns at the right of a list, in the order they are given up last. */
const COLUMNS = { tokens: 8, tools: 7, calls: 8 }

/**
 * One kind of server as a list: names, bars and figures that line up.
 * @param title What these servers have in common.
 * @param note What that means.
 * @param servers The servers, at least one.
 * @param isSent Whether they cost tokens up front. The bar then shows that, and reach otherwise.
 * @param nameWidth The columns every name gets.
 * @param view The pane.
 * @returns The table.
 */
function list(title: string, note: string, servers: ServerSummary[], isSent: boolean, nameWidth: number, view: View): PaneRow[] {
  const cost = (s: ServerSummary): number => s.loaded?.upfront_bytes ?? 0
  const heaviest = Math.max(0, ...servers.map(cost))
  const free = roomIn(view.width, view) - nameWidth
  const wanted = (isSent ? ['tokens', 'tools', 'calls'] : ['tools', 'calls']) as (keyof typeof COLUMNS)[]
  const shown = wanted.filter((_, i) => wanted.slice(0, i + 1).reduce((sum, c) => sum + COLUMNS[c], 0) <= free)
  const figures = (s: ServerSummary): PaneRow => shown.map((c) => {
    const value = c === 'tokens' ? tokens(cost(s)) : c === 'tools' ? `${s.reached}/${s.tools ?? '?'}` : s.calls.toLocaleString('en-US')
    return { text: value.padStart(COLUMNS[c]), ...(c === 'tokens' ? {} : { tone: 'quiet' as const }) }
  })
  const between = free - shown.reduce((sum, c) => sum + COLUMNS[c], 0)
  // As long in every list, also where there is no column for tokens.
  // Nothing used is a column of empty lines, which says less than the zeros beside it.
  const room = isSent || servers.some((s) => s.reached > 0) ? Math.min(40, between - (isSent ? 0 : COLUMNS.tokens) - 4) : 0
  const rows = servers.map((s): PanelRow<Press> => {
    const drawn = room < 4 ? [] : isSent ? bar(cost(s), heaviest, room) : bar(s.reached, s.tools ?? 0, room, 'fine')
    const key = `list:${s.key}`
    const lead = drawn.length > 0 ? 2 : 0
    const name = fit(clean(s.name), nameWidth).trimEnd()
    return {
      selected: view.focused === key,
      cells: [
        { text: name, press: { kind: 'open', server: s.key }, key },
        { text: ' '.repeat(nameWidth - cells(name) + lead) },
        ...drawn,
        { text: ' '.repeat(Math.max(0, between - lead - sizeOf(drawn))) },
        ...figures(s),
      ],
    }
  })
  return table({ title, note, heads: shown.map((c) => ({ text: c.toUpperCase().padStart(COLUMNS[c]) })), rows }, view.width, view)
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
 * @returns The screen.
 */
export function overview(model: ReportModel, scope: AriadneScope, view: View): PaneScreen {
  const { width } = view
  const calls = count(model.calls, 'call')
  const [state, status] = verdict(model)
  const tab = (own: AriadneScope, label: string) => ({ label, press: { kind: 'scope', scope: own } as const, key: `scope:${own}` })
  const head: PaneRow[] = [
    top(scope === 'all' ? `${count(model.sessions, 'session')} · ${calls}` : calls, state, status, width),
    BLANK,
    tabs<Press>([tab('all', 'All sessions'), tab('session', 'This session')], scope === 'all' ? 0 : 1, width),
    BLANK,
  ]
  const foot = keys(view, 'open')
  if (model.servers.length === 0) return { head, body: panel({ title: 'Servers', rows: paragraph('No MCP servers recorded yet.', view) }, width, view), foot }

  const of = (wanted: ServerSummary['status']): number => model.servers.filter((s) => s.status === wanted).length
  const sent = model.servers.filter((s) => (s.loaded?.upfront_bytes ?? 0) > 0)
  const quiet = model.servers.filter((s) => s.loaded?.upfront_bytes === 0)
  const unknown = model.servers.filter((s) => s.loaded === null)
  const total = tokens(sent.reduce((sum, s) => sum + (s.loaded?.upfront_bytes ?? 0), 0))
  const unclear = of('unknown')
  const body: PaneRow[] = [
    ...tiles([
      sent.length + quiet.length > 0
        ? { label: 'Per request', figure: total, remark: 'tokens', state: 'neutral' }
        : { label: 'Per request', figure: '-', remark: 'not recorded', state: 'neutral' },
      { label: 'Servers', figure: String(model.servers.length), remark: `${of('used')} used`, state: 'neutral' },
      { label: 'Unused', figure: String(of('unused')), remark: unclear > 0 ? `${unclear} unclear` : 'never called', state: of('unused') > 0 ? 'look' : unclear > 0 ? 'neutral' : 'fine' },
      { label: 'Failing', figure: String(of('failing')), remark: 'unreachable', state: of('failing') > 0 ? 'wrong' : 'fine' },
    ], width, view),
    BLANK,
    ...dropPanel(model, view),
  ]

  const longest = Math.max(...model.servers.map((s) => cells(clean(s.name))))
  const nameWidth = Math.min(longest, Math.max(10, Math.floor(width * 0.4)))
  if (sent.length > 0) body.push(BLANK, ...list('Sent with every request', `${total} tokens`, sent, true, nameWidth, view))
  if (quiet.length > 0) body.push(BLANK, ...list('Deferred until used', 'costs only the names', quiet, false, nameWidth, view))
  if (unknown.length > 0) body.push(BLANK, ...list('Not recorded', 'what was sent is unknown', unknown, false, nameWidth, view))

  const worth = [...notes(model), ...(model.removed.length > 0 ? [`No longer configured: ${model.removed.join(', ')}`] : [])]
  if (worth.length > 0) body.push(BLANK, ...panel({ title: 'Worth knowing', rows: worth.flatMap((t) => paragraph(t, view)) }, width, view))
  return { head, body, foot }
}

/**
 * Everything about one server.
 * @param model The report it is part of.
 * @param s The server.
 * @param view The pane.
 * @returns The screen.
 */
export function detail(model: ReportModel, s: ServerSummary, view: View): PaneScreen {
  const { width } = view
  const line = (label: string, value: string, state?: State): PanelRow<Press> =>
    ({ cells: [{ text: label.padEnd(12), tone: 'quiet' }, { text: value, ...(state ? { tone: 'wrong' as const } : {}) }] })
  const bytes = (value: number): string => `${tokens(value)} tokens, ${value.toLocaleString('en-US')} bytes`
  const failed = s.errors ? s.errors.failed : 0
  const status: [State, string] =
    s.status === 'unused' ? ['look', 'unused'] : s.status === 'failing' ? ['wrong', 'failing'] : s.status === 'used' ? ['fine', 'used'] : ['neutral', s.status]
  const back: PaneRow = [{ text: '‹ All servers', tone: 'accent', press: { kind: 'back' }, key: 'back', ...(view.focused === 'back' ? { bold: true, fill: 'selected' as const } : {}) }]
  const body: PaneRow[] = [
    ...panel({ title: 'Server', note: s.name, rows: [
      line('up front', s.loaded ? `${bytes(s.loaded.upfront_bytes)}, ${count(s.loaded.upfront_tools, 'tool')}` : 'not recorded'),
      line('deferred', s.loaded ? `${count(s.loaded.deferred_tools, 'tool')}, ${s.loaded.fetched_tools} fetched` : 'not recorded'),
      line('defined', s.defined_bytes === null ? `unmeasured (${s.unmeasured})` : bytes(s.defined_bytes)),
      { cells: [{ text: 'reach'.padEnd(12), tone: 'quiet' }, ...bar(s.reached, s.tools ?? 0, Math.min(16, roomIn(width, view) - 12), 'fine'), { text: ` ${s.reached} of ${s.tools ?? '?'} tools` }] },
      line('calls', s.calls.toLocaleString('en-US')),
      line('errors', s.errors ? `${failed} of ${s.errors.counted}` : s.calls === 0 ? 'no calls' : 'not recorded', failed > 0 ? 'wrong' : undefined),
      line('returned', bytes(s.returned_bytes)),
      ...(s.largest ? [line('largest', `${bytes(s.largest.bytes)}, ${s.largest.tool}`)] : []),
      ...(s.p50_ms === null ? [] : [line('latency', `${s.p50_ms} ms median, ${s.p95_ms} ms p95`)]),
    ] }, width, view),
  ]
  const own = model.findings.filter((f) => f.servers.includes(s.key))
  if (own.length > 0) {
    body.push(BLANK, ...panel({ title: 'Findings', rows: own.flatMap((f): PanelRow<Press>[] => [
      ...wrap(clean(f.title), roomIn(width, view)).map((l) => ({ cells: [{ text: l }] })),
      ...f.evidence.flatMap((e) => paragraph(e, view)),
    ]) }, width, view))
  }
  return { head: [top(clean(s.name), ...status, width), BLANK, back, BLANK], body, foot: keys(view, 'back') }
}
