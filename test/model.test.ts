import { describe, expect, it } from 'bun:test'
import { buildModel } from '../src/model'
import type { LedgerSlice } from '../src/findings'
import type { CallEvent, ConnEvent, LoadEvent } from '../src/types'

const at = (day: string): { ts: string; session: string; project: string } => ({ ts: `2026-12-${day}T10:00:00.000Z`, session: `s${day}`, project: 'p' })
const call = (server: string | null, day = '20', tool = 'a'): CallEvent => ({
  v: 1, t: 'call', ...at(day), source: 'hook', server, tool, builtin: server === null, ms: 5, in_bytes: 1, out_bytes: 10, ok: true, err: null, id: 'x',
})
const load = (server: string, over: Partial<LoadEvent> = {}): LoadEvent => ({
  v: 1, t: 'load', ...at('20'), source: 'transcript', server, upfront_tools: 0, upfront_bytes: 0, deferred_tools: 0, fetched: [], called: [], ...over,
})
const seen = (server: string, day: string, ok = true): ConnEvent => ({
  v: 1, t: 'conn', ...at(day), source: 'probe', server, transport: 'stdio', ok, err: null, status: ok ? 'connected' : 'failed',
})
const watched = ['18', '19', '20'].flatMap((d) => Array.from({ length: 10 }, () => call(null, d, 'Read')))
const model = (over: Partial<LedgerSlice>) => buildModel({ calls: [], probes: [], conns: [], loads: [], ...over })
const status = (over: Partial<LedgerSlice>, name: string) => model(over).servers.find((s) => s.name === name)?.status

describe('the status of a server', () => {
  it('separates what costs something unused from what is merely idle', () => {
    const loads = [load('heavy', { upfront_tools: 1, upfront_bytes: 900 }), load('light', { deferred_tools: 9 })]
    expect(status({ calls: watched, loads }, 'heavy')).toBe('unused')
    expect(status({ calls: watched, loads }, 'light')).toBe('idle')
  })

  it('says unknown until enough has been watched', () => {
    expect(status({ loads: [load('heavy', { upfront_tools: 1, upfront_bytes: 900 })] }, 'heavy')).toBe('unknown')
  })

  it('counts a call that only the transcript saw', () => {
    const loads = [load('mod', { upfront_tools: 1, upfront_bytes: 900, called: ['t'], uses: { t: 3 } })]
    const [server] = model({ calls: watched, loads }).servers
    expect(server).toMatchObject({ status: 'used', calls: 3, unmeasured_calls: 3 })
  })

  it('never counts a call twice when the hooks saw it too', () => {
    const loads = [load('srv', { called: ['a'], uses: { a: 1 } })]
    expect(model({ calls: [call('srv')], loads }).servers[0]).toMatchObject({ calls: 1, unmeasured_calls: 0 })
  })

  it('names a server that keeps failing', () => {
    expect(status({ calls: [call('bad', '10')], conns: [seen('bad', '18', false), seen('bad', '20', false)] }, 'bad')).toBe('failing')
  })
})

describe('the order', () => {
  it('puts what loads the most first, and the unknown last', () => {
    const loads = [load('small', { upfront_bytes: 10 }), load('big', { upfront_bytes: 900 }), load('none')]
    expect(model({ loads, calls: [call('dark')] }).servers.map((s) => s.name)).toEqual(['big', 'small', 'none', 'dark'])
  })
})

describe('servers that are gone', () => {
  const conns = [seen('gone', '01', false), seen('gone', '03', false), seen('here', '20')]

  it('are left out, findings included, and named', () => {
    const m = model({ conns, calls: [call('gone', '01'), call('here')] })
    expect(m.removed).toEqual(['gone'])
    expect(m.servers.map((s) => s.name)).toEqual(['here'])
    expect(m.findings).toEqual([])
  })

  it('stay when a later call shows they are not', () => {
    expect(model({ conns, calls: [call('gone', '19')] }).removed).toEqual([])
  })

  it('stay when no roster was ever read', () => {
    expect(model({ calls: [call('gone', '01'), call('here')] }).removed).toEqual([])
  })
})
