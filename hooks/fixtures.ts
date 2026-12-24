import type { ReportModel, ServerSummary } from '../types'

/** One made-up server. */
export const server = (name: string, over: Partial<ServerSummary> = {}): ServerSummary => ({
  key: name, name, status: 'used', defined_bytes: 7200, unmeasured: null,
  loaded: { upfront_tools: 0, upfront_bytes: 0, deferred_tools: 10, fetched_tools: 0 },
  tools: 10, reached: 4, calls: 120, unmeasured_calls: 0, errors: { failed: 3, counted: 120 },
  returned_bytes: 360_000, share: 0.2, largest: { bytes: 36_000, tool: 'search' }, p50_ms: 180, p95_ms: 900,
  ...over,
})

/** What a server nobody called has nothing of. */
const never = { reached: 0, calls: 0, errors: null, returned_bytes: 0, largest: null, p50_ms: null, p95_ms: null }

const sent = (tools: number, bytes: number, deferred = 0) => ({ upfront_tools: tools, upfront_bytes: bytes, deferred_tools: deferred, fetched_tools: 0 })

/** A made-up report with one of everything the pane can show. */
export const model: ReportModel = {
  v: 1, sessions: 64, calls: 18_240, removed: ['old-crm'], baseline: [],
  servers: [
    server('issues', { defined_bytes: 51_400, loaded: sent(24, 52_200), tools: 24, reached: 9, calls: 412 }),
    server('browser', { status: 'unused', loaded: sent(18, 24_800), tools: 18, defined_bytes: 24_100, ...never }),
    server('docs-search', { defined_bytes: 6_000, loaded: sent(2, 6_100), tools: 2, reached: 2, calls: 87 }),
    server('database', { loaded: sent(0, 0, 12), defined_bytes: 19_800, reached: 7, tools: 12, calls: 960 }),
    server('calendar', { status: 'idle', tools: 8, loaded: sent(0, 0, 8), ...never }),
    server('payments', { status: 'failing', loaded: null, tools: null, ...never, defined_bytes: null, unmeasured: 'handshake-failed' }),
  ],
  findings: [
    {
      id: 'paid-for-never-used', title: '1 server was connected and never called', servers: ['browser'], derivedFrom: ['transcript', 'hook'],
      evidence: ['browser: 18 of 18 tools up front, 24,800 bytes (~6,889 estimated tokens) sent with every request', 'Observed across 64 sessions and 18,240 tool calls.'],
    },
    { id: 'configured-absent', title: 'payments has failed every connection attempt since 2026-12-02', servers: ['payments'], derivedFrom: ['probe'], evidence: ['14 failed connections across 14 sessions on 9 days.'] },
    { id: 'larger-than-advertised', title: 'mcp__database__query returns 41 times what its description implies', servers: ['database'], derivedFrom: ['hook', 'probe'], evidence: ['Description: 88 bytes. Median result over 640 calls: 3,608 bytes.'] },
  ],
}
