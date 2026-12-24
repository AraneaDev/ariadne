import { beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildModel } from '../src/model'
import { matchServers, renderReport, renderServer, sliceFor } from '../src/report'
import { appendCall } from '../src/ledger'
import type { CallEvent, LedgerSlice, ProbeEvent } from '../src/findings'

const report = (s: LedgerSlice): string => renderReport(buildModel(s))
const detail = (s: LedgerSlice, name: string): string => {
  const model = buildModel(s)
  const [server] = matchServers(model, name)
  return server ? renderServer(model, server) : ''
}

const slice: LedgerSlice = {
  probes: [{
    v: 1, t: 'probe', ts: '2026-09-01T10:00:00.000Z', session: 's1', project: 'p', source: 'probe',
    server: 'knossos', transport: 'stdio', ok: true, connect_ms: 405, tool_count: 2, defs_bytes: 41822,
    tools: [
      { name: 'scan', desc_bytes: 5, schema_bytes: 900, schema_hash: 'h1' },
      { name: 'list', desc_bytes: 5, schema_bytes: 900, schema_hash: 'h2' },
    ],
  }, {
    v: 1, t: 'probe', ts: '2026-09-01T10:00:00.000Z', session: 's1', project: 'p', source: 'probe',
    server: 'claude.ai Gmail', transport: 'http', ok: false, connect_ms: null, tool_count: 0,
    defs_bytes: 0, tools: [], reason: 'remote-unmeasured',
  }],
  calls: [{
    v: 1, t: 'call', ts: '2026-09-01T10:00:01.000Z', session: 's1', project: 'p', source: 'hook',
    server: 'knossos', tool: 'scan', builtin: false, ms: 412, in_bytes: 50, out_bytes: 38213,
    ok: true, err: null, id: 'toolu_1',
  }, {
    v: 1, t: 'call', ts: '2026-09-01T10:00:02.000Z', session: 's1', project: 'p', source: 'hook',
    server: null, tool: 'Read', builtin: true, ms: 12, in_bytes: 40, out_bytes: 2100,
    ok: true, err: null, id: 'toolu_2',
  }],
  conns: [],
  loads: [],
}

describe('renderReport', () => {
  const out = report(slice)
  const row = (name: string): string | undefined => out.split('\n').find((l) => l.startsWith(`  ${name}  `))

  it('puts what stands out before the table', () => {
    expect(out.indexOf('Findings')).toBeGreaterThan(-1)
    expect(out.indexOf('Findings')).toBeLessThan(out.indexOf('Servers'))
  })

  it('gives each server one row', () => {
    expect(row('knossos')).toMatch(/\?\s+\?\s+1\/2\s+1\s+\?$/)
    expect(out.split('knossos').length - 1).toBe(1)
  })

  it('marks what nobody measured instead of guessing', () => {
    expect(row('claude.ai Gmail')).toMatch(/\?\s+\?\s+0\/\?\s+0\s+-$/)
    expect(out).toContain('A ? was not recorded')
  })

  it('mentions the built-in tools as a baseline', () => {
    expect(out).toContain("Baseline: 1 calls to Claude Code's built-in tools")
  })

  it('says so plainly when there is nothing to report', () => {
    expect(report({ calls: [], probes: [], conns: [], loads: [] })).toContain('No measurements yet')
  })

  it('puts several findings of one kind under one heading', () => {
    const probe = slice.probes[0] as ProbeEvent
    const tools = Array.from({ length: 7 }, (_, i) => ({ name: `t${i}`, desc_bytes: 5, schema_bytes: 1, schema_hash: `x${i}` }))
    const calls = tools.flatMap((t) => Array.from({ length: 5 }, () => ({ ...(slice.calls[0] as CallEvent), tool: t.name })))
    const grouped = report({ ...slice, probes: [{ ...probe, tools }], calls })
    expect(grouped).toContain('7 tools return far more than their description implies')
    expect(grouped).toContain('and 2 more')
  })
})

describe('renderServer', () => {
  const out = detail(slice, 'knossos')

  it('prints every axis the docs promise', () => {
    for (const label of ['defined  ', 'loaded', 'reach', 'calls', 'errors', 'returned', 'largest', 'share', 'latency p50', 'latency p95']) {
      expect(out).toContain(label)
    }
    expect(out).toContain('41,822')
  })

  it('marks an unmeasurable server as unmeasured and every token figure as an estimate', () => {
    expect(detail(slice, 'claude.ai Gmail')).toContain('unmeasured (remote-unmeasured)')
    expect(out).toContain('estimated')
  })

  it('prints a dash rather than a percentile below the sample floor', () => {
    expect(out).toContain('latency p95     -')
  })

  it('labels the share row against MCP bytes only, not the whole session', () => {
    expect(out).toContain('of MCP bytes returned')
  })

  it('prints no error rate for calls recorded before failures were', () => {
    expect(out).toContain('errors          unknown')
  })

  it('treats a server the sources spell differently as one', () => {
    const mixed: LedgerSlice = {
      probes: [{ ...(slice.probes[0] as ProbeEvent), server: 'claude.ai Gmail' }],
      calls: [{ ...(slice.calls[0] as CallEvent), server: 'claude_ai_Gmail', tool: 'send' }],
      conns: [],
      loads: [],
    }
    expect(buildModel(mixed).servers.map((s) => s.name)).toEqual(['claude.ai Gmail'])
    expect(matchServers(buildModel(mixed), 'gmail')).toHaveLength(1)
  })
})

describe('sliceFor', () => {
  beforeEach(() => {
    process.env.ARIADNE_HOME = mkdtempSync(join(tmpdir(), 'ariadne-'))
  })

  it('with session undefined returns everything, unlike an empty-string session', () => {
    const call: CallEvent = {
      v: 1, t: 'call', ts: '2026-09-01T10:00:00.000Z', session: 'abc123', project: 'p', source: 'hook',
      server: 'knossos', tool: 'scan', builtin: false, ms: 100, in_bytes: 10, out_bytes: 20,
      ok: true, err: null, id: 'toolu_1',
    }
    appendCall(call)
    expect(sliceFor({ session: undefined }).calls).toHaveLength(1)
    expect(sliceFor({ session: '' }).calls).toHaveLength(0)
    expect(sliceFor({ session: 'abc123' }).calls).toHaveLength(1)
  })
})

describe('percentiles in the per-server table', () => {
  const probeFor = (): ProbeEvent => ({
    v: 1, t: 'probe', ts: '2026-09-01T10:00:00.000Z', session: 's1', project: 'p', source: 'probe',
    server: 'x', transport: 'stdio', ok: true, connect_ms: 10, tool_count: 1, defs_bytes: 100,
    tools: [{ name: 'go', desc_bytes: 5, schema_bytes: 10, schema_hash: 'h' }],
  })
  const callWithMs = (ms: number, i: number): CallEvent => ({
    v: 1, t: 'call', ts: '2026-09-01T10:00:00.000Z', session: 's1', project: 'p', source: 'hook',
    server: 'x', tool: 'go', builtin: false, ms, in_bytes: 1, out_bytes: 1,
    ok: true, err: null, id: `c${i}`,
  })

  it('uses nearest-rank for p50, index 2 of 6 rather than index 3', () => {
    // Sorted latencies 10,20,30,40,50,60: nearest-rank p50 is index 2 (30ms),
    // not the old Math.floor(6/2)=3 (40ms).
    const calls = [10, 20, 30, 40, 50, 60].map((ms, i) => callWithMs(ms, i))
    const out = detail({ probes: [probeFor()], calls, conns: [], loads: [] }, 'x')
    expect(out).toContain('latency p50     30ms')
  })

  it('uses nearest-rank for p95, never returning the maximum at n = 20', () => {
    const calls = Array.from({ length: 20 }, (_, i) => callWithMs((i + 1) * 10, i))
    const out = detail({ probes: [probeFor()], calls, conns: [], loads: [] }, 'x')
    // Sorted latencies 10..200. Nearest-rank p95 of 20 values is index 18 -> 190ms,
    // not the maximum (200ms) the old Math.floor(len*0.95) formula gave.
    expect(out).toContain('latency p95     190ms')
    expect(out).not.toContain('latency p95     200ms')
  })
})

describe('the baseline block', () => {
  it('holds the real median, not the mean', () => {
    const builtins: CallEvent[] = [1, 2, 3, 4, 100].map((out_bytes, i) => ({
      v: 1, t: 'call', ts: '2026-09-01T10:00:00.000Z', session: 's1', project: 'p', source: 'hook',
      server: null, tool: 'Read', builtin: true, ms: 5, in_bytes: 1, out_bytes,
      ok: true, err: null, id: `b${i}`,
    }))
    // Mean of 1,2,3,4,100 is 22; nearest-rank median is 3.
    expect(buildModel({ probes: [], calls: builtins, conns: [], loads: [] }).baseline[0]?.median_bytes).toBe(3)
  })
})

describe('the errors row', () => {
  const calls = (ok: number, failed: number, recorded = true): CallEvent[] =>
    Array.from({ length: ok + failed }, (_, i) => ({
      v: 1, t: 'call', ts: '2026-12-20T10:00:00.000Z', session: 's1', project: 'p', source: 'hook',
      server: 'srv', tool: 'a', builtin: false, ms: i < ok ? 10 : 9000, in_bytes: 1, out_bytes: 1,
      ok: i < ok, err: i < ok ? null : 'error', id: String(i),
      ...(recorded ? { failures_recorded: true as const } : {}),
    }))
  const row = (events: CallEvent[], label = 'errors'): string | undefined =>
    detail({ calls: events, probes: [], conns: [], loads: [] }, 'srv').split('\n').find((l) => l.trim().startsWith(label))?.trim()

  it('gives a rate once there are enough calls', () => {
    expect(row(calls(18, 2))).toBe('errors          2 of 20 calls (10.0%)')
  })

  it('gives counts and no rate below the sample floor', () => {
    expect(row(calls(3, 1))).toBe('errors          1 of 4 calls')
  })

  it('leaves out calls from before failures were recorded', () => {
    expect(row([...calls(100, 0, false), ...calls(8, 2)])).toBe('errors          2 of 10 calls (20.0%)')
    expect(row(calls(100, 0, false))).toBe('errors          unknown')
  })

  it('keeps failed calls out of the latency figures', () => {
    expect(row(calls(6, 4), 'latency p95')).toBe('latency p95     10ms')
  })
})
