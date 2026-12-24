import { describe, expect, it } from 'bun:test'
import { estimateTokens, findings } from '../src/findings'
import type { CallEvent, ConnEvent, LedgerSlice, ProbeEvent } from '../src/findings'
import type { LoadEvent } from '../src/types'

const probe = (server: string, tools: { name: string; desc?: string; hash?: string }[], defs = 5000): ProbeEvent => ({
  v: 1, t: 'probe', ts: '2026-09-01T10:00:00.000Z', session: 's1', project: 'p', source: 'probe',
  server, transport: 'stdio', ok: true, connect_ms: 100,
  tool_count: tools.length, defs_bytes: defs,
  tools: tools.map((t) => ({
    name: t.name, desc_bytes: (t.desc ?? 'does a thing').length,
    schema_bytes: 100, schema_hash: t.hash ?? `hash-${t.name}`,
  })),
})

const call = (server: string, tool: string, out = 500, session = 's1'): CallEvent => ({
  v: 1, t: 'call', ts: '2026-09-01T10:00:01.000Z', session, project: 'p', source: 'hook',
  server, tool, builtin: false, ms: 100, in_bytes: 50, out_bytes: out, ok: true, err: null, id: `${server}-${tool}-${Math.random()}`,
})

const conn = (server: string, ok: boolean, ts: string, session: string): ConnEvent => ({
  v: 1, t: 'conn', ts, session, project: 'p', source: 'cc-log',
  server, transport: 'stdio', ok, err: ok ? null : 'CONNECTION_CLOSED',
})

const load = (server: string, over: Partial<LoadEvent> = {}): LoadEvent => ({
  v: 1, t: 'load', ts: '2026-09-01T10:00:02.000Z', session: 's1', project: 'p', source: 'transcript',
  server, upfront_tools: 0, upfront_bytes: 0, deferred_tools: 0, fetched: [], called: [], ...over,
})

const slice = (over: Partial<LedgerSlice>): LedgerSlice => ({ calls: [], probes: [], conns: [], loads: [], ...over })

describe('estimateTokens', () => {
  it('derives a token estimate from bytes', () => {
    expect(estimateTokens(4000)).toBeGreaterThan(0)
    expect(estimateTokens(8000)).toBe(estimateTokens(4000) * 2)
  })
})

describe('paid for, never used', () => {
  /**
   * Enough watched traffic for "never called" to mean something.
   *
   * Built-in calls on purpose: a session spent in Read still proves the hooks were
   * running and that no MCP server was reached.
   * @param count How many calls to produce.
   * @param sessions How many distinct sessions to spread them over.
   * @returns Built-in call events.
   */
  const watched = (count = 27, sessions = 3): CallEvent[] =>
    Array.from({ length: count }, (_, i) => ({
      ...call('x', 'Read', 100, `s${i % sessions}`),
      server: null,
      builtin: true,
    }))

  it('fires for a probed server with no calls, once enough has been watched', () => {
    const f = findings(slice({ probes: [probe('idle', [{ name: 'a' }])], calls: watched() }))
    expect(f.map((x) => x.id)).toContain('paid-for-never-used')
  })

  const paid = (over: Partial<LedgerSlice>) =>
    findings(slice({ calls: watched(), ...over })).find((x) => x.id === 'paid-for-never-used')

  it('does not charge a server whose tools were all deferred', () => {
    expect(paid({ probes: [probe('idle', [{ name: 'a' }])], loads: [load('idle', { deferred_tools: 1 })] })).toBeUndefined()
  })

  it('charges what was sent, not what is defined', () => {
    const f = paid({
      probes: [probe('idle', [{ name: 'a' }, { name: 'b' }], 5000)],
      loads: [load('idle', { upfront_tools: 1, upfront_bytes: 1200, deferred_tools: 1 })],
    })
    expect(f?.evidence.join(' ')).toContain('1,200 bytes')
    expect(f?.evidence.join(' ')).not.toContain('5,000')
    expect(f?.derivedFrom).toContain('transcript')
  })

  it('finds an idle server the prober cannot reach', () => {
    expect(paid({ loads: [load('claude_ai_Gmail', { upfront_tools: 2, upfront_bytes: 900 })] })?.title).toContain('1 server')
  })

  it('counts a call that only the transcript saw', () => {
    expect(paid({ loads: [load('minos', { upfront_tools: 1, upfront_bytes: 770, called: ['ledger'] })] })).toBeUndefined()
  })

  it('says so when nobody recorded whether the definitions were loaded', () => {
    expect(paid({ probes: [probe('idle', [{ name: 'a' }])] })?.evidence.join(' ')).toContain('not recorded')
  })

  it('stays silent on a ledger that has watched nothing', () => {
    const f = findings(slice({ probes: [probe('idle', [{ name: 'a' }])] }))
    expect(f.map((x) => x.id)).not.toContain('paid-for-never-used')
  })

  it('stays silent below the observed-sessions floor', () => {
    const f = findings(slice({ probes: [probe('idle', [{ name: 'a' }])], calls: watched(40, 2) }))
    expect(f.map((x) => x.id)).not.toContain('paid-for-never-used')
  })

  it('stays silent below the observed-calls floor', () => {
    const f = findings(slice({ probes: [probe('idle', [{ name: 'a' }])], calls: watched(24, 3) }))
    expect(f.map((x) => x.id)).not.toContain('paid-for-never-used')
  })

  it('counts built-in calls towards the floor, since they prove the hooks ran', () => {
    const f = findings(slice({ probes: [probe('idle', [{ name: 'a' }])], calls: watched(25, 3) }))
    expect(f.map((x) => x.id)).toContain('paid-for-never-used')
  })

  it('stays silent when the server was called', () => {
    const f = findings(slice({
      probes: [probe('used', [{ name: 'a' }])],
      calls: [...watched(), call('used', 'a')],
    }))
    expect(f.map((x) => x.id)).not.toContain('paid-for-never-used')
  })

  it('names the standing cost in its evidence', () => {
    const f = findings(slice({ probes: [probe('idle', [{ name: 'a' }], 12345)], calls: watched() }))
    expect(f.find((x) => x.id === 'paid-for-never-used')?.evidence.join(' ')).toContain('12,345 bytes')
  })

  it('says how much was watched, so the claim carries its own basis', () => {
    const f = findings(slice({ probes: [probe('idle', [{ name: 'a' }])], calls: watched(30, 3) }))
    expect(f.find((x) => x.id === 'paid-for-never-used')?.evidence.join(' '))
      .toContain('Observed across 3 sessions and 30 tool calls.')
  })

  it('treats one server spelled three ways as one server', () => {
    const probes = [probe('claude.ai Gmail', [{ name: 'send' }])]
    const calls = [...watched(), { ...call('claude_ai_Gmail', 'send') }]
    expect(findings(slice({ probes, calls })).map((x) => x.id)).not.toContain('paid-for-never-used')
  })
})

describe('larger than advertised', () => {
  const p = probe('big', [{ name: 'list', desc: 'lists containers' }])

  it('stays silent below the minimum sample', () => {
    const calls = Array.from({ length: 4 }, () => call('big', 'list', 40000))
    expect(findings(slice({ probes: [p], calls })).map((x) => x.id)).not.toContain('larger-than-advertised')
  })

  it('fires at the minimum sample', () => {
    const calls = Array.from({ length: 5 }, () => call('big', 'list', 40000))
    expect(findings(slice({ probes: [p], calls })).map((x) => x.id)).toContain('larger-than-advertised')
  })

  it('stays silent for a tool whose results match its description', () => {
    const calls = Array.from({ length: 10 }, () => call('big', 'list', 60))
    expect(findings(slice({ probes: [p], calls })).map((x) => x.id)).not.toContain('larger-than-advertised')
  })
})

describe('configured, absent', () => {
  it('stays silent for a single failed session', () => {
    const conns = [conn('argos', false, '2026-08-25T10:00:00.000Z', 's1')]
    expect(findings(slice({ conns })).map((x) => x.id)).not.toContain('configured-absent')
  })

  it('fires across two sessions on two days', () => {
    const conns = [
      conn('argos', false, '2026-08-25T10:00:00.000Z', 's1'),
      conn('argos', false, '2026-08-27T10:00:00.000Z', 's2'),
    ]
    expect(findings(slice({ conns })).map((x) => x.id)).toContain('configured-absent')
  })

  it('stays silent when the server has connected since', () => {
    const conns = [
      conn('argos', false, '2026-08-25T10:00:00.000Z', 's1'),
      conn('argos', false, '2026-08-27T10:00:00.000Z', 's2'),
      conn('argos', true, '2026-08-28T10:00:00.000Z', 's3'),
    ]
    expect(findings(slice({ conns })).map((x) => x.id)).not.toContain('configured-absent')
  })

  it('marks that it rests on the logs Claude Code keeps', () => {
    const conns = [
      conn('argos', false, '2026-08-25T10:00:00.000Z', 's1'),
      conn('argos', false, '2026-08-27T10:00:00.000Z', 's2'),
    ]
    expect(findings(slice({ conns })).find((x) => x.id === 'configured-absent')?.derivedFrom).toContain('cc-log')
  })

  it('matches a connection logged under a different spelling', () => {
    const probes: ProbeEvent[] = [{ ...probe('claude.ai Gmail', []), ok: false, reason: 'remote-unmeasured' }]
    const conns = [
      conn('claude-ai-Gmail', false, '2026-08-25T10:00:00.000Z', 's1'),
      conn('claude-ai-Gmail', false, '2026-08-27T10:00:00.000Z', 's2'),
    ]
    const f = findings(slice({ probes, conns }))
    expect(f.map((x) => x.id)).toContain('configured-absent')
    expect(f.find((x) => x.id === 'configured-absent')?.title).toContain('claude')
  })

  it('does not call a server absent when it is no longer configured at all', () => {
    const probes = [probe('present', [{ name: 'a' }])]
    const conns = [
      conn('removed-long-ago', false, '2026-04-01T10:00:00.000Z', 's1'),
      conn('removed-long-ago', false, '2026-04-03T10:00:00.000Z', 's2'),
    ]
    expect(findings(slice({ probes, conns })).map((x) => x.id)).not.toContain('configured-absent')
  })

  const rosterConn = (session: string, day: string, status?: ConnEvent['status']): ConnEvent => ({
    ...conn('ctx', false, `2026-12-${day}T10:00:00.000Z`, session),
    source: 'probe', err: 'error', ...(status ? { status } : {}),
  })
  const absent = (over: Partial<LedgerSlice>): boolean =>
    findings(slice(over)).some((x) => x.id === 'configured-absent')

  it('counts a roster status only when it is a real failure', () => {
    const with_ = (status: ConnEvent['status']): ConnEvent[] => [rosterConn('s1', '05', status), rosterConn('s2', '07', status)]
    expect(absent({ conns: with_('failed') })).toBe(true)
    for (const status of ['disabled', 'needs-authentication', 'not-checked', 'unknown'] as const) {
      expect(absent({ conns: with_(status) })).toBe(false)
    }
  })

  it('does not trust an old roster record that kept no status and no error code', () => {
    expect(absent({ conns: [rosterConn('s1', '05'), rosterConn('s2', '07')] })).toBe(false)
  })

  it('still trusts an old roster record that kept an error code', () => {
    const conns = [rosterConn('s1', '05'), rosterConn('s2', '07')].map((c) => ({ ...c, err: 'ENOENT' }))
    expect(absent({ conns })).toBe(true)
  })

  it('lets a successful probe in the same session overrule the roster', () => {
    const conns = [rosterConn('s1', '05', 'failed'), rosterConn('s2', '07', 'failed')]
    const probes = ['s1', 's2'].map((session) => ({ ...probe('ctx', [{ name: 'a' }]), session }))
    expect(absent({ conns, probes })).toBe(false)
  })

  it('clears old failures once a later probe or call gets through', () => {
    const conns = [rosterConn('s1', '05', 'failed'), rosterConn('s2', '07', 'failed')]
    const ts = '2026-12-09T10:00:00.000Z'
    expect(absent({ conns, probes: [{ ...probe('ctx', [{ name: 'a' }]), session: 's3', ts }] })).toBe(false)
    expect(absent({ conns, calls: [{ ...call('ctx', 'a', 10, 's3'), ts }] })).toBe(false)
  })

  it('claims only the attempts it saw, and says when the last one was', () => {
    const conns = [rosterConn('s1', '05', 'failed'), rosterConn('s2', '07', 'failed'), rosterConn('s3', '09', 'disabled')]
    const f = findings(slice({ conns })).find((x) => x.id === 'configured-absent')
    expect(f?.title).toBe('ctx has failed every connection attempt since 2026-12-05')
    expect(f?.evidence.join(' ')).toContain('Last attempt: 2026-12-07.')
  })

  it('lets a successful call in the same session overrule any failure', () => {
    const conns = [
      conn('ctx', false, '2026-08-25T10:00:00.000Z', 's1'),
      conn('ctx', false, '2026-08-27T10:00:00.000Z', 's2'),
    ]
    expect(absent({ conns, calls: [call('ctx', 'a', 10, 's1'), call('ctx', 'a', 10, 's2')] })).toBe(false)
  })

  it('still reports absent servers when no probe has run yet', () => {
    const conns = [
      conn('argos', false, '2026-08-25T10:00:00.000Z', 's1'),
      conn('argos', false, '2026-08-27T10:00:00.000Z', 's2'),
    ]
    expect(findings(slice({ conns })).map((x) => x.id)).toContain('configured-absent')
  })
})

describe('twice over', () => {
  it('fires on an identical schema hash across servers', () => {
    const probes = [
      probe('a', [{ name: 'read_file', hash: 'same' }]),
      probe('b', [{ name: 'fetch_doc', hash: 'same' }]),
    ]
    expect(findings(slice({ probes })).map((x) => x.id)).toContain('twice-over')
  })

  it('fires on a normalised name match across servers', () => {
    const probes = [
      probe('a', [{ name: 'list_containers' }]),
      probe('b', [{ name: 'docker_list_containers' }]),
    ]
    expect(findings(slice({ probes })).map((x) => x.id)).toContain('twice-over')
  })

  it('stays silent for one server exposing two similar tools', () => {
    const probes = [probe('a', [{ name: 'list_containers' }, { name: 'docker_list_containers' }])]
    expect(findings(slice({ probes })).map((x) => x.id)).not.toContain('twice-over')
  })

  it('says what it cannot catch', () => {
    const probes = [probe('a', [{ name: 'x', hash: 'same' }]), probe('b', [{ name: 'y', hash: 'same' }])]
    expect(findings(slice({ probes })).find((f) => f.id === 'twice-over')?.evidence.join(' '))
      .toContain('name and schema')
  })

  it('does not report a server as a duplicate of itself under two spellings', () => {
    // The same server, probed twice under two spellings that share one serverKey.
    // Keying the "latest probe per server" map on the raw name (rather than
    // serverKey) would keep both as if they were two servers exposing the same
    // schema hash, and wrongly report the server as a duplicate of itself.
    const probes = [
      probe('claude.ai Gmail', [{ name: 'send', hash: 'h1' }]),
      { ...probe('claude_ai_Gmail', [{ name: 'send', hash: 'h1' }]), ts: '2026-09-01T11:00:00.000Z' },
    ]
    expect(findings(slice({ probes })).map((x) => x.id)).not.toContain('twice-over')
  })

  it('stays silent on two short, unrelated tool names that merely share a substring', () => {
    // `search` inside `ctx_search`, and `fetch` inside `ctx_fetch_and_index`: a
    // floating substring match with no length floor used to report these as the
    // same tool.
    const probes = [
      probe('a', [{ name: 'search', hash: 'sh1' }, { name: 'fetch', hash: 'sh2' }]),
      probe('b', [{ name: 'ctx_search', hash: 'sh3' }, { name: 'ctx_fetch_and_index', hash: 'sh4' }]),
    ]
    expect(findings(slice({ probes })).map((x) => x.id)).not.toContain('twice-over')
  })
})

describe('low reach', () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ name: `t${i}` }))

  it('fires for a wide server used for two tools across three sessions', () => {
    const calls = ['s1', 's2', 's3'].flatMap((s) => [call('wide', 't0', 500, s), call('wide', 't1', 500, s)])
    expect(findings(slice({ probes: [probe('wide', many)], calls })).map((x) => x.id)).toContain('low-reach')
  })

  it('stays silent below three sessions', () => {
    const calls = ['s1', 's2'].flatMap((s) => [call('wide', 't0', 500, s)])
    expect(findings(slice({ probes: [probe('wide', many)], calls })).map((x) => x.id)).not.toContain('low-reach')
  })

  it('stays silent for a narrow server', () => {
    const calls = ['s1', 's2', 's3'].map((s) => call('narrow', 't0', 500, s))
    expect(findings(slice({ probes: [probe('narrow', [{ name: 't0' }])], calls })).map((x) => x.id)).not.toContain('low-reach')
  })
})

describe('built-ins', () => {
  it('never produce a finding', () => {
    const builtin: CallEvent = { ...call('x', 'Read'), server: null, builtin: true }
    expect(findings(slice({ calls: [builtin] }))).toEqual([])
  })
})
