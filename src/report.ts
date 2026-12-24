import type { Finding, FindingId, ReportModel, ServerStatus, ServerSummary } from '../types'
import { estimateTokens, serverKey, type LedgerSlice } from './findings'
import { readCalls, readConns, readLoads, readProbes } from './ledger'
import { MIN_SAMPLE } from './model'

/**
 * Format a number with thousands separators.
 * @param value The number.
 * @returns The grouped string.
 */
function n(value: number): string {
  return value.toLocaleString('en-US')
}

/**
 * A byte count with its token estimate beside it.
 * @param bytes The exact byte count.
 * @returns The rendered value.
 */
function size(bytes: number): string {
  return `${n(bytes)} bytes (~${n(estimateTokens(bytes))} estimated tokens)`
}

/**
 * Read a slice of the ledger.
 * @param opts Restrict to one session or one project. Both omitted reads everything.
 * @param opts.session Restrict to this session id, when given.
 * @param opts.project Restrict to this project slug, when given.
 * @returns The matching events.
 */
export function sliceFor(opts: { session?: string; project?: string } = {}): LedgerSlice {
  const keep = <T extends { session: string; project: string }>(e: T): boolean =>
    (opts.session === undefined || e.session === opts.session)
    && (opts.project === undefined || e.project === opts.project)
  return {
    calls: readCalls().filter(keep),
    probes: readProbes().filter(keep),
    conns: readConns().filter(keep),
    loads: readLoads().filter(keep),
  }
}

/** What each status means, in the words the table uses. */
const STATUS_TEXT: Record<ServerStatus, string> = {
  failing: 'fails to connect',
  unused: 'never called',
  idle: 'never called, deferred',
  used: '',
  unknown: '',
}

/**
 * Lay rows out in columns, the first flush left and the rest flush right, except
 * a last column of words.
 * @param rows The cells, header first.
 * @returns One line per row.
 */
function table(rows: string[][]): string[] {
  const widths = (rows[0] ?? []).map((_, i) => Math.max(...rows.map((r) => (r[i] ?? '').length)))
  return rows.map((r) =>
    `  ${r.map((cell, i) => (i === 0 || i === r.length - 1 ? cell.padEnd(widths[i] ?? 0) : cell.padStart(widths[i] ?? 0))).join('  ')}`.trimEnd())
}

/**
 * A server's error count, as short as a table cell.
 * @param s The server.
 * @returns The cell.
 */
function errorsCell(s: ServerSummary): string {
  if (!s.errors) return s.calls === 0 ? '-' : '?'
  return s.errors.counted >= MIN_SAMPLE ? `${((s.errors.failed / s.errors.counted) * 100).toFixed(1)}%` : n(s.errors.failed)
}

/** The heading over several findings of one kind. */
const GROUP_TITLE: Record<FindingId, (count: number) => string> = {
  'paid-for-never-used': (c) => `${c} groups of servers were connected and never called`,
  'larger-than-advertised': (c) => `${c} tools return far more than their description implies`,
  'configured-absent': (c) => `${c} servers keep failing to connect`,
  'twice-over': (c) => `${c} pairs of servers overlap`,
  'low-reach': (c) => `${c} servers offer many tools and you use few`,
}

/** How many findings of one kind the report lists before it only counts the rest. */
const GROUP_LIMIT = 5

/**
 * The findings, with several of one kind under one heading.
 *
 * One of a kind keeps its full evidence. In a group each takes a single line, since
 * the evidence is in the JSON and in the server's own detail.
 * @param found Every finding.
 * @returns The lines.
 */
function findingLines(found: Finding[]): string[] {
  if (found.length === 0) return ['  Nothing met its evidence threshold. That is a result, not a failure.', '']
  const groups = new Map<FindingId, Finding[]>()
  for (const f of found) groups.set(f.id, [...(groups.get(f.id) ?? []), f])

  const lines: string[] = []
  for (const [id, group] of groups) {
    const [only] = group
    if (group.length === 1 && only) {
      lines.push(`  ${only.title}`, ...only.evidence.map((e) => `    ${e}`), `    [${only.derivedFrom.join(', ')}]`, '')
      continue
    }
    lines.push(`  ${GROUP_TITLE[id](group.length)}`, ...group.slice(0, GROUP_LIMIT).map((f) => `    ${f.title}`))
    if (group.length > GROUP_LIMIT) lines.push(`    and ${group.length - GROUP_LIMIT} more`)
    lines.push(`    [${[...new Set(group.flatMap((f) => f.derivedFrom))].join(', ')}]`, '')
  }
  return lines
}

/**
 * Render the report: what stands out first, then one row per server.
 * @param model The report.
 * @returns The printable text.
 */
export function renderReport(model: ReportModel): string {
  if (model.servers.length === 0 && model.calls === 0 && model.findings.length === 0) {
    return 'ariadne: No measurements yet. Run `ariadne backfill` to import connection history, or start a session to record calls.\n'
  }
  const lines = [`ariadne  ${n(model.sessions)} ${model.sessions === 1 ? 'session' : 'sessions'}, ${n(model.calls)} tool calls`, '', 'Findings', '']
  lines.push(...findingLines(model.findings))

  if (model.servers.length > 0) {
    lines.push('Servers', '', ...table([
      ['', 'up front', 'deferred', 'reach', 'calls', 'errors', ''],
      ...model.servers.map((s) => [
        s.name,
        s.loaded ? n(s.loaded.upfront_bytes) : '?',
        s.loaded ? n(s.loaded.deferred_tools) : '?',
        `${s.reached}/${s.tools ?? '?'}`,
        n(s.calls),
        errorsCell(s),
        STATUS_TEXT[s.status],
      ]),
    ]), '')
  }
  if (model.removed.length > 0) lines.push(`Left out, no longer configured: ${model.removed.join(', ')}`, '')

  const builtin = model.baseline.reduce((sum, b) => sum + b.calls, 0)
  if (builtin > 0) lines.push(`Baseline: ${n(builtin)} calls to Claude Code's built-in tools.`, '')
  lines.push(
    'Up front is the bytes of tool definitions sent with every request. Deferred tools',
    'cost only their name until they are used. A ? was not recorded.',
    'One server in full: ariadne server <name>',
  )
  return `${lines.join('\n')}\n`
}

/**
 * What one server's definitions did in the context window.
 * @param s The server.
 * @returns The rendered value, `unknown` when no transcript recorded it.
 */
function loadedText(s: ServerSummary): string {
  if (!s.loaded) return 'unknown'
  const { upfront_tools: tools, upfront_bytes: bytes, deferred_tools: deferred, fetched_tools: fetched } = s.loaded
  const parts = [tools === 0 ? '0 bytes up front' : `${size(bytes)} up front, ${tools} ${tools === 1 ? 'tool' : 'tools'}`]
  if (deferred > 0) parts.push(`${deferred} deferred`)
  if (fetched > 0) parts.push(`${fetched} fetched on demand`)
  return parts.join(', ')
}

/**
 * How often a server's calls failed, in words.
 * @param s The server.
 * @returns The rendered value.
 */
function errorsText(s: ServerSummary): string {
  if (!s.errors) return s.calls === 0 ? '-' : 'unknown'
  const { failed, counted } = s.errors
  const rate = counted >= MIN_SAMPLE ? ` (${((failed / counted) * 100).toFixed(1)}%)` : ''
  return `${n(failed)} of ${n(counted)} calls${rate}`
}

/**
 * Find a server by any spelling, or by an unambiguous part of its name.
 * @param model The report.
 * @param name What was asked for.
 * @returns The servers that match, one when it is clear.
 */
export function matchServers(model: ReportModel, name: string): ServerSummary[] {
  const key = serverKey(name)
  if (key === '') return []
  const exact = model.servers.filter((s) => s.key === key)
  return exact.length > 0 ? exact : model.servers.filter((s) => s.key.includes(key))
}

/**
 * Render everything known about one server.
 * @param model The report it is part of.
 * @param s The server.
 * @returns The printable text.
 */
export function renderServer(model: ReportModel, s: ServerSummary): string {
  const lines = [
    s.name,
    `  defined         ${s.defined_bytes === null ? `unmeasured (${s.unmeasured})` : size(s.defined_bytes)}`,
    `  loaded          ${loadedText(s)}`,
    `  reach           ${s.reached}/${s.tools ?? '?'} tools`,
    `  calls           ${n(s.calls)}${s.unmeasured_calls > 0 ? `, ${n(s.unmeasured_calls)} without a size or time` : ''}`,
    `  errors          ${errorsText(s)}`,
    `  returned        ${size(s.returned_bytes)}`,
    `  largest         ${s.largest ? `${n(s.largest.bytes)} bytes, from ${s.largest.tool}` : '-'}`,
    `  share           ${s.share === null ? '-' : `${(s.share * 100).toFixed(1)}% of MCP bytes returned`}`,
    `  latency p50     ${s.p50_ms === null ? '-' : `${s.p50_ms}ms`}`,
    `  latency p95     ${s.p95_ms === null ? '-' : `${s.p95_ms}ms`}`,
    '',
  ]
  const own = model.findings.filter((f) => f.servers.includes(s.key))
  if (own.length > 0) {
    lines.push('Findings', '')
    for (const f of own) lines.push(`  ${f.title}`, ...f.evidence.map((e) => `    ${e}`), `    [${f.derivedFrom.join(', ')}]`, '')
  }
  lines.push('Bytes are exact. Token figures are estimates, derived from bytes.')
  return `${lines.join('\n')}\n`
}
