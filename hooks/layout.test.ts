import { expect, test } from 'claude-code/testing'

import { model, server } from './fixtures'
import { cells } from './kit/cells'
import { detail, notice, overview, tokens } from './layout'
import type { PaneRow, View } from './layout'

const text = (rows: PaneRow[]): string => rows.map((r) => r.map((s) => s.text).join('')).join('\n')
const at = (over: Partial<View> = {}): View => ({ width: 80, focused: null, isTerminal: true, ...over })

test('no line is ever wider than the pane', () => {
  const long = { ...model, servers: [...model.servers, server('a-server-with-a-really-long-name-that-goes-on-and-on'), server('データベース-サーバー', { status: 'unused' })] }
  const over: string[] = []
  for (let width = 30; width <= 140; width++) {
    for (const rows of [overview(long, 'all', at({ width })), ...long.servers.map((s) => detail(long, s, at({ width }))), notice('wrong', 'cannot read', 'x'.repeat(200), width)]) {
      over.push(...rows.map((r) => text([r])).filter((t) => cells(t) > width))
    }
  }
  expect(over).toEqual([])
})

test('it says whose pane this is and what needs a look', () => {
  const first = text(overview(model, 'all', at()).slice(0, 1))
  expect(first).toContain('測  ariadne  64 sessions · 18,240 calls')
  expect(first.endsWith('▲ 2 to drop')).toBe(true)
  expect(text(overview({ ...model, servers: [server('a')] }, 'all', at()).slice(0, 1))).toContain('● nothing to drop')
  expect(text(overview({ ...model, servers: [server('a', { status: 'unknown' })] }, 'all', at()).slice(0, 1))).toContain('● too early to judge')
})

test('the tiles count what costs, and colour only what is above zero', () => {
  const edges = (servers: typeof model.servers) =>
    overview({ ...model, servers }, 'all', at())[4]!.filter((s) => s.text === '▎').map((s) => s.tone)
  expect(text(overview(model, 'all', at()).slice(4, 6))).toContain('EVERY REQUEST')
  expect(text(overview(model, 'all', at()).slice(4, 6))).toContain('~23.1k')
  expect(edges(model.servers)).toEqual(['second', 'second', 'look', 'wrong'])
  expect(edges([server('a')])).toEqual(['second', 'second', 'good', 'good'])
})

test('the pane leads with what can be dropped', () => {
  const out = text(overview(model, 'all', at()))
  expect(out.indexOf('WHAT CAN I DROP?') < out.indexOf('SENT WITH EVERY REQUEST')).toBe(true)
  expect(out).toContain('▲ browser  ~6.9k a request, unused')
  expect(out).toContain('✕ payments  keeps failing to connect')
  expect(out).toContain('No longer configured: old-crm')
})

test('it only says "nothing" when every server could be judged', () => {
  const judged = { ...model, servers: [server('a')] }
  expect(text(overview(judged, 'all', at()))).toContain('Nothing. Every server that costs you something gets used.')
  const unsure = { ...model, servers: [server('a'), server('b', { status: 'unknown' })] }
  expect(text(overview(unsure, 'all', at()))).toContain('too little recorded')
})

test('without servers it says so, and the other scope stays in reach', () => {
  const rows = overview({ ...model, servers: [] }, 'session', at())
  expect(text(rows)).toContain('No MCP servers recorded yet.')
  expect(rows.flat().some((s) => s.press?.kind === 'scope' && s.press.scope === 'all')).toBe(true)
})

test('a server opens from its name, and its detail leads back', () => {
  const pressed = overview(model, 'all', at()).flat().map((s) => s.press)
  for (const s of model.servers) expect(pressed.some((p) => p?.kind === 'open' && p.server === s.key)).toBe(true)
  const one = detail(model, model.servers[3]!, at())
  expect(one.flat().find((s) => s.key === 'back')!.press).toEqual({ kind: 'back' })
  expect(text(one)).toContain('returns 41 times')
})

test('every button has an address of its own, and focus lights one row', () => {
  const keys = overview(model, 'all', at()).flat().filter((s) => s.press !== undefined).map((s) => s.key)
  expect(keys).toContain('drop:browser')
  expect(keys).toContain('list:browser')
  expect(new Set(keys).size).toBe(keys.length)
  const lit = (focused: string | null) => overview(model, 'all', at({ focused })).filter((r) => r[0]!.text === '▎' && r[0]!.fill === 'selected')
  expect(lit(null)).toHaveLength(0)
  expect(lit('drop:browser')).toHaveLength(1)
  expect(lit('scope:session')).toHaveLength(0)
})

test('the keys are named in a terminal only', () => {
  expect(text(overview(model, 'all', at()))).toContain('tab move  enter open')
  expect(text(detail(model, model.servers[0]!, at()))).toContain('enter back')
  expect(text(overview(model, 'all', at({ isTerminal: false })))).not.toContain('enter')
})

test('small parts', () => {
  expect(tokens(360)).toBe('~100')
  expect(tokens(36_000)).toBe('~10.0k')
})
