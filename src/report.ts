import { readCalls, readConns, readLoads, readProbes } from './ledger'
import { estimateTokens, findings, latestLoads, percentile, serverKey, type LedgerSlice } from './findings'
import type { CallEvent, LoadEvent, ProbeEvent } from './types'

/**
 * Format a number with thousands separators.
 * @param value The number.
 * @returns The grouped string.
 */
function n(value: number): string {
  return value.toLocaleString('en-US')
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

/**
 * What one server's definitions did in the context window.
 * @param load The latest load for the server, if any.
 * @returns The rendered value, `unknown` when no transcript recorded it.
 */
function loadedText(load: LoadEvent | undefined): string {
  if (!load) return 'unknown'
  const parts = [load.upfront_tools === 0
    ? '0 bytes up front'
    : `${n(load.upfront_bytes)} bytes (~${n(estimateTokens(load.upfront_bytes))} estimated tokens) up front, ${load.upfront_tools} ${load.upfront_tools === 1 ? 'tool' : 'tools'}`]
  if (load.deferred_tools > 0) parts.push(`${load.deferred_tools} deferred`)
  if (load.fetched.length > 0) parts.push(`${load.fetched.length} fetched on demand`)
  return parts.join(', ')
}

/** Minimum calls before a percentile or a rate says anything. */
const MIN_SAMPLE = 5

/**
 * How often a server's calls failed.
 *
 * Only calls from a version that records failures count. Earlier ones are all
 * successes, because failures were dropped, and would flatter every server.
 * @param calls Every call to that server.
 * @returns The rendered value.
 */
function errorsText(calls: CallEvent[]): string {
  const counted = calls.filter((c) => c.failures_recorded)
  if (counted.length === 0) return calls.length === 0 ? '-' : 'unknown'
  const failed = counted.filter((c) => !c.ok).length
  const rate = counted.length >= MIN_SAMPLE ? ` (${((failed / counted.length) * 100).toFixed(1)}%)` : ''
  return `${n(failed)} of ${n(counted.length)} calls${rate}`
}

/**
 * One row of the per-server table.
 * @param probe The latest probe for the server, if any.
 * @param load The latest load for the server, if any.
 * @param seen Tools the transcripts show as called, which may include some no hook saw.
 * @param server The server's display name.
 * @param calls Every call to that server.
 * @param totalOut Bytes returned by every MCP call in the slice, for the share row.
 * @returns The rendered line.
 */
function serverRow(probe: ProbeEvent | undefined, load: LoadEvent | undefined, seen: string[], server: string, calls: CallEvent[], totalOut: number): string {
  const reached = new Set([...calls.map((c) => c.tool), ...seen]).size
  const out = calls.reduce((sum, c) => sum + c.out_bytes, 0)
  const latencies = calls.filter((c) => c.ok).map((c) => c.ms).filter((m): m is number => m !== null).sort((a, b) => a - b)
  const p50 = latencies.length >= MIN_SAMPLE ? `${percentile(latencies, 0.5)}ms` : '-'
  const p95 = latencies.length >= MIN_SAMPLE ? `${percentile(latencies, 0.95)}ms` : '-'

  const defined = probe === undefined
    ? 'not probed'
    : probe.ok
      ? `${n(probe.defs_bytes)} bytes (~${n(estimateTokens(probe.defs_bytes))} estimated tokens)`
      : `unmeasured (${probe.reason ?? 'unknown'})`

  const offered = probe?.ok ? probe.tool_count : load ? load.upfront_tools + load.deferred_tools : '?'
  const reach = `${reached}/${offered}`

  const biggest = calls.reduce<CallEvent | null>((best, c) => (best === null || c.out_bytes > best.out_bytes ? c : best), null)
  const largest = biggest ? `${n(biggest.out_bytes)} bytes, from ${biggest.tool}` : '-'
  const share = totalOut > 0 ? `${((out / totalOut) * 100).toFixed(1)}% of MCP bytes returned` : '-'

  return [
    `  ${server}`,
    `    defined         ${defined}`,
    `    loaded          ${loadedText(load)}`,
    `    reach           ${reach} tools`,
    `    calls           ${n(calls.length)}`,
    `    errors          ${errorsText(calls)}`,
    `    returned        ${n(out)} bytes (~${n(estimateTokens(out))} estimated tokens)`,
    `    largest         ${largest}`,
    `    share           ${share}`,
    `    latency p50     ${p50}`,
    `    latency p95     ${p95}`,
  ].join('\n')
}

/**
 * Render the whole report.
 *
 * The table is the boring half. The findings under it are why anyone runs this,
 * and each one names the evidence it rests on.
 *
 * Every grouping and match here goes through `serverKey`, never the raw server
 * string. One server can arrive spelled three different ways depending on which
 * source produced the record (Claude Code's logs, `claude mcp list`, or a hook
 * tool name), and matching on the raw string would print it as two servers.
 * @param slice The ledger slice to describe.
 * @returns The printable report.
 */
export function renderReport(slice: LedgerSlice): string {
  if (slice.calls.length === 0 && slice.probes.length === 0 && slice.conns.length === 0 && slice.loads.length === 0) {
    return 'ariadne: No measurements yet. Run `ariadne backfill` to import connection history, or start a session to record calls.\n'
  }

  const latest = new Map<string, ProbeEvent>()
  for (const p of slice.probes) {
    const key = serverKey(p.server)
    const prev = latest.get(key)
    if (!prev || p.ts > prev.ts) latest.set(key, p)
  }

  const mcpCalls = slice.calls.filter((c) => !c.builtin && c.server !== null)

  // Prefer the probe's spelling for display, since that comes from the roster
  // (`claude mcp list`), and fall back to whatever a call's source used.
  const displayName = new Map<string, string>()
  for (const p of slice.probes) {
    const key = serverKey(p.server)
    if (!displayName.has(key)) displayName.set(key, p.server)
  }
  const loads = latestLoads(slice.loads)
  for (const [key, l] of loads) {
    if (!displayName.has(key)) displayName.set(key, l.server)
  }
  for (const c of mcpCalls) {
    const key = serverKey(c.server as string)
    if (!displayName.has(key)) displayName.set(key, c.server as string)
  }

  const servers = new Set<string>([...latest.keys(), ...loads.keys(), ...mcpCalls.map((c) => serverKey(c.server as string))])
  const totalOut = mcpCalls.reduce((sum, c) => sum + c.out_bytes, 0)

  const lines: string[] = ['ariadne', '']
  for (const key of [...servers].sort((a, b) => (displayName.get(a) ?? a).localeCompare(displayName.get(b) ?? b))) {
    const server = displayName.get(key) ?? key
    const calls = mcpCalls.filter((c) => serverKey(c.server as string) === key)
    const seen = slice.loads.filter((l) => serverKey(l.server) === key).flatMap((l) => l.called)
    lines.push(serverRow(latest.get(key), loads.get(key), seen, server, calls, totalOut), '')
  }

  const builtins = slice.calls.filter((c) => c.builtin)
  if (builtins.length > 0) {
    lines.push('Baseline: Claude Code built-in tools', '')
    const byTool = new Map<string, CallEvent[]>()
    for (const c of builtins) {
      const list = byTool.get(c.tool) ?? []
      list.push(c)
      byTool.set(c.tool, list)
    }
    for (const [tool, calls] of [...byTool.entries()].sort()) {
      const total = calls.reduce((sum, c) => sum + c.out_bytes, 0)
      const sizes = calls.map((c) => c.out_bytes).sort((a, b) => a - b)
      lines.push(`  ${tool}: ${n(calls.length)} calls, ${n(total)} bytes returned, ${n(percentile(sizes, 0.5))} bytes median`)
    }
    lines.push('')
  }

  const found = findings(slice)
  lines.push('Findings', '')
  if (found.length === 0) {
    lines.push('  Nothing met its evidence threshold. That is a result, not a failure.', '')
  } else {
    for (const f of found) {
      lines.push(`  ${f.title}`)
      for (const e of f.evidence) lines.push(`    ${e}`)
      lines.push(`    [${f.derivedFrom.join(', ')}]`, '')
    }
  }

  lines.push('Bytes are exact. Token figures are estimates, derived from bytes.')
  return `${lines.join('\n')}\n`
}
