import type { BaselineRow, ReportModel, ServerStatus, ServerSummary } from '../types'
import { enoughWatched, findings, latestLoads, percentile, serverKey, type LedgerSlice } from './findings'
import type { CallEvent, LoadEvent, ProbeEvent } from './types'

/** Minimum calls before a percentile or a rate says anything. */
export const MIN_SAMPLE = 5

/** How long a server may be missing from every roster before it counts as removed. */
const REMOVED_AFTER_DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Drop servers that are no longer configured anywhere.
 *
 * Measured against the newest roster rather than today, so a break from Claude
 * Code does not make every server look removed. Without a roster nothing is
 * dropped, because there is nothing to compare with.
 * @param slice The ledger slice.
 * @returns The slice without them, and their names.
 */
export function withoutRemoved(slice: LedgerSlice): { slice: LedgerSlice; removed: string[] } {
  const rosters = slice.conns.filter((c) => c.source === 'probe')
  const newest = rosters.reduce((max, c) => (c.ts > max ? c.ts : max), '')
  if (newest === '') return { slice, removed: [] }
  const since = new Date(Date.parse(newest) - REMOVED_AFTER_DAYS * DAY_MS).toISOString()

  const recent = new Set<string>()
  const names = new Map<string, string>()
  const see = (server: string, ts: string): void => {
    const key = serverKey(server)
    names.set(key, names.get(key) ?? server)
    if (ts >= since) recent.add(key)
  }
  for (const c of rosters) see(c.server, c.ts)
  for (const p of slice.probes) see(p.server, p.ts)
  for (const l of slice.loads) see(l.server, l.ts)
  for (const c of slice.calls) if (c.server !== null) see(c.server, c.ts)

  const removed = new Set([...names.keys()].filter((key) => !recent.has(key)))
  if (removed.size === 0) return { slice, removed: [] }
  const keep = (e: { server: string | null }): boolean => e.server === null || !removed.has(serverKey(e.server))
  return {
    slice: {
      calls: slice.calls.filter(keep), probes: slice.probes.filter(keep),
      conns: slice.conns.filter(keep), loads: slice.loads.filter(keep),
    },
    removed: [...removed].map((key) => names.get(key) ?? key).sort(),
  }
}

/**
 * Calls the transcripts saw and no hook did, which is how a tool registered by a
 * plugin's own code shows up.
 *
 * A tool the hooks recorded in the same session is skipped, so nothing counts twice.
 * @param loads The server's loads.
 * @param calls The server's recorded calls.
 * @returns How many there were.
 */
function transcriptOnlyCalls(loads: LoadEvent[], calls: CallEvent[]): number {
  const hooked = new Set(calls.map((c) => `${c.session}\n${c.tool}`))
  let count = 0
  for (const l of loads) {
    for (const [tool, uses] of Object.entries(l.uses ?? {})) {
      if (!hooked.has(`${l.session}\n${tool}`)) count += uses
    }
  }
  return count
}

/** What one server's summary is made from. */
interface ServerInput {
  key: string
  name: string
  probe: ProbeEvent | undefined
  load: LoadEvent | undefined
  loads: LoadEvent[]
  calls: CallEvent[]
  totalOut: number
  status: (called: boolean) => ServerStatus
}

/**
 * Sum up one server.
 * @param s Everything recorded about it.
 * @returns The summary.
 */
function summarise(s: ServerInput): ServerSummary {
  const { probe, load, calls } = s
  const out = calls.reduce((sum, c) => sum + c.out_bytes, 0)
  // Timing a call that failed says how fast it broke, not how fast the server is.
  const latencies = calls.filter((c) => c.ok).map((c) => c.ms).filter((m): m is number => m !== null).sort((a, b) => a - b)
  const enough = latencies.length >= MIN_SAMPLE
  const largest = calls.reduce<CallEvent | null>((best, c) => (best === null || c.out_bytes > best.out_bytes ? c : best), null)
  // Calls from before failures were recorded are all successes, and would flatter the rate.
  const counted = calls.filter((c) => c.failures_recorded)
  const extra = transcriptOnlyCalls(s.loads, calls)
  const reached = new Set([...calls.map((c) => c.tool), ...s.loads.flatMap((l) => l.called)]).size

  return {
    key: s.key,
    name: s.name,
    status: s.status(reached > 0),
    defined_bytes: probe?.ok ? probe.defs_bytes : null,
    unmeasured: probe?.ok ? null : probe ? probe.reason ?? 'unknown' : 'not probed',
    loaded: load
      ? { upfront_tools: load.upfront_tools, upfront_bytes: load.upfront_bytes, deferred_tools: load.deferred_tools, fetched_tools: load.fetched.length }
      : null,
    tools: probe?.ok ? probe.tool_count : load ? load.upfront_tools + load.deferred_tools : null,
    reached,
    calls: calls.length + extra,
    unmeasured_calls: extra,
    errors: counted.length > 0 ? { failed: counted.filter((c) => !c.ok).length, counted: counted.length } : null,
    returned_bytes: out,
    share: s.totalOut > 0 ? out / s.totalOut : null,
    largest: largest ? { bytes: largest.out_bytes, tool: largest.tool } : null,
    p50_ms: enough ? percentile(latencies, 0.5) : null,
    p95_ms: enough ? percentile(latencies, 0.95) : null,
  }
}

/**
 * The built-in tools, summed per tool.
 * @param calls Every call in the slice.
 * @returns One row per tool, by name.
 */
function baselineOf(calls: CallEvent[]): BaselineRow[] {
  const byTool = new Map<string, CallEvent[]>()
  for (const c of calls) {
    if (!c.builtin) continue
    const list = byTool.get(c.tool)
    if (list) list.push(c)
    else byTool.set(c.tool, [c])
  }
  return [...byTool.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([tool, own]) => ({
    tool,
    calls: own.length,
    returned_bytes: own.reduce((sum, c) => sum + c.out_bytes, 0),
    median_bytes: percentile(own.map((c) => c.out_bytes).sort((a, b) => a - b), 0.5),
  }))
}

/**
 * Group events by server, so each server's are found without scanning them all.
 * @param events The events, each naming a server.
 * @returns The events per server key.
 */
function byServer<T extends { server: string | null }>(events: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const e of events) {
    if (e.server === null) continue
    const key = serverKey(e.server)
    const list = out.get(key)
    if (list) list.push(e)
    else out.set(key, [e])
  }
  return out
}

/**
 * Turn a slice of the ledger into the report.
 *
 * Every grouping goes through `serverKey`, never the raw server string. One server
 * can arrive spelled three ways, depending on which source produced the record.
 * @param full The ledger slice.
 * @returns The report, servers that load the most first.
 */
export function buildModel(full: LedgerSlice): ReportModel {
  const { slice, removed } = withoutRemoved(full)
  const found = findings(slice)
  const failing = new Set(found.filter((f) => f.id === 'configured-absent').flatMap((f) => f.servers))
  const unused = new Set(found.filter((f) => f.id === 'paid-for-never-used').flatMap((f) => f.servers))
  const watched = enoughWatched(slice)

  const probes = byServer(slice.probes)
  const calls = byServer(slice.calls)
  const loads = byServer(slice.loads)
  const lastLoad = latestLoads(slice.loads)
  const totalOut = slice.calls.reduce((sum, c) => sum + (c.server === null ? 0 : c.out_bytes), 0)

  const servers = [...new Set([...probes.keys(), ...loads.keys(), ...calls.keys()])].map((key) => {
    const own = probes.get(key) ?? []
    const load = lastLoad.get(key)
    return summarise({
      key,
      // The roster's spelling reads best, so a probe's name wins.
      name: own[0]?.server ?? loads.get(key)?.[0]?.server ?? calls.get(key)?.[0]?.server ?? key,
      probe: own.reduce<ProbeEvent | undefined>((last, p) => (!last || p.ts > last.ts ? p : last), undefined),
      load,
      loads: loads.get(key) ?? [],
      calls: calls.get(key) ?? [],
      totalOut,
      status: (called) => {
        if (failing.has(key)) return 'failing'
        if (called) return 'used'
        if (!watched || !load) return 'unknown'
        return unused.has(key) ? 'unused' : 'idle'
      },
    })
  })
  servers.sort((a, b) =>
    (b.loaded?.upfront_bytes ?? -1) - (a.loaded?.upfront_bytes ?? -1) || b.calls - a.calls || a.name.localeCompare(b.name))

  return {
    v: 1,
    sessions: new Set(slice.calls.map((c) => c.session)).size,
    calls: slice.calls.length,
    servers,
    removed,
    findings: found,
    baseline: baselineOf(slice.calls),
  }
}
