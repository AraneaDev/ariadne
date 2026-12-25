import { expect, test } from 'claude-code/testing'

import { model, server } from './fixtures'
import { cells } from './kit/cells'
import * as layout from './layout'
import { tokens } from './layout'
import type { PaneRow, PaneScreen, View } from './layout'

const text = (rows: PaneRow[]): string => rows.map((r) => r.map((s) => s.text).join('')).join('\n')
const flat = ({ head, body, foot }: PaneScreen): PaneRow[] => [...head, ...body, ...foot]
const overview = (...of: Parameters<typeof layout.overview>): PaneRow[] => flat(layout.overview(...of))
const detail = (...of: Parameters<typeof layout.detail>): PaneRow[] => flat(layout.detail(...of))
const notice = (...of: Parameters<typeof layout.notice>): PaneRow[] => flat(layout.notice(...of))
const at = (over: Partial<View> = {}): View => ({ width: 80, roomy: false, focused: null, isTerminal: true, ...over })

test('no line is ever wider than the pane', () => {
  const long = { ...model, servers: [...model.servers, server('a-server-with-a-really-long-name-that-goes-on-and-on'), server('データベース-サーバー', { status: 'unused' })] }
  const over: string[] = []
  for (let width = 30; width <= 140; width++) {
    const view = at({ width, roomy: width >= 60 })
    for (const rows of [overview(long, 'all', view), ...long.servers.map((s) => detail(long, s, view)), notice('wrong', 'cannot read', 'x'.repeat(200), view)]) {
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
  expect(text(overview(model, 'all', at()).slice(4, 6))).toContain('PER REQUEST')
  expect(text(overview(model, 'all', at()).slice(4, 6))).toContain('~23.1k')
  expect(edges(model.servers)).toEqual(['second', 'second', 'look', 'wrong'])
  expect(edges([server('a')])).toEqual(['second', 'second', 'good', 'good'])
})

test('the pane leads with what can be dropped', () => {
  const out = text(overview(model, 'all', at()))
  expect(out.indexOf('WHAT CAN I DROP?') < out.indexOf('SENT WITH EVERY REQUEST')).toBe(true)
  expect(out).toContain('▲ browser   ~6.9k a request, unused')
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
  expect(text(overview(model, 'all', at()))).toContain('tab move   enter open')
  expect(text(detail(model, model.servers[0]!, at()))).toContain('enter back')
  expect(text(overview(model, 'all', at({ isTerminal: false })))).not.toContain('enter')
})

test('small parts', () => {
  expect(tokens(360)).toBe('~100')
  expect(tokens(36_000)).toBe('~10.0k')
})

test('the keys are the last row, and the header stays out of what scrolls', () => {
  for (const screen of [layout.overview(model, 'all', at({ roomy: true })), layout.detail(model, model.servers[0]!, at({ roomy: true }))]) {
    expect(text(screen.foot.slice(-1))).toContain('enter')
    expect(text(screen.body)).not.toContain('enter ')
    expect(text(screen.head)).toContain('測')
  }
})

test('the lists name their columns, and end at the right edge', () => {
  const out = text(overview(model, 'all', at({ width: 110, roomy: true }))).split('\n')
  expect(out.find((l) => l.includes('SENT WITH'))).toMatch(/TOKENS +TOOLS +CALLS {3}$/)
  expect(out.find((l) => l.includes('DEFERRED'))).toMatch(/[^S] {2,}TOOLS +CALLS {3}$/)
  expect(out.find((l) => l.startsWith('   issues'))).toMatch(/~14\.5k +9\/24 +412 {3}$/)
})

test('a list in which nothing was used has no empty lines for bars', () => {
  const idle = { ...model, servers: [server('a', { reached: 0, loaded: null }), server('b', { reached: 0, loaded: null })] }
  expect(text(overview(idle, 'all', at({ width: 110, roomy: true })))).not.toContain('─')
})

test('a cost that was never recorded is not called zero', () => {
  const unseen = { ...model, servers: [server('a', { loaded: null })] }
  expect(text(overview(unseen, 'all', at()))).toContain('not recorded')
  expect(text(overview(unseen, 'all', at()))).not.toContain('~0')
})

test('servers that cannot be judged yet are not counted as fine', () => {
  const early = { ...model, servers: [server('a', { status: 'unknown', loaded: null }), server('b', { status: 'unknown', loaded: null })] }
  const rows = overview(early, 'all', at({ width: 110, roomy: true }))
  expect(text(rows)).toContain('2 unclear')
  expect(text(rows)).not.toContain('never called')
  expect(rows[4]!.filter((s) => s.text === '▎').map((s) => s.tone)).toEqual(['second', 'second', 'second', 'good'])
})

test('the button of a server is its name alone, without the space after it', () => {
  const buttons = overview(model, 'all', at()).flat().filter((s) => s.press?.kind === 'open')
  expect(buttons.map((s) => s.text).filter((t) => t !== t.trimEnd())).toEqual([])
})

test('bars are as long in every list, and no remark in a tile is cut', () => {
  const rows = overview(model, 'all', at({ width: 70, roomy: true }))
  const bars = rows.map((r) => (text([r]).match(/[━─]+/)?.[0] ?? '').length).filter((n) => n > 0)
  expect(new Set(bars).size).toBe(1)
  expect(text(rows.slice(4, 10))).not.toContain('…')
})

test('no text in a tile touches the edge of its tile', () => {
  const { body } = layout.overview(model, 'all', at({ width: 70, roomy: true }))
  const inside = body.slice(0, 6).flat().filter((s) => s.fill === 'panel' && s.text.trim() !== '' && s.text !== '▎')
  expect(inside.length).toBeGreaterThan(8)
  expect(inside.map((s) => s.text).filter((t) => !t.endsWith(' '))).toEqual([])
})

test('the reasons to drop a server stand in one column, also with a long name', () => {
  const long = { ...model, servers: [...model.servers, server('a-server-with-a-really-long-name-that-goes-on-and-on', { status: 'unused' })] }
  for (const report of [model, long]) {
    for (const width of [40, 70, 110]) {
      const rows = text(overview(report, 'all', at({ width, roomy: width >= 60 }))).split('\n').filter((l) => /a request, unused|keeps failing/.test(l))
      const starts = rows.map((l) => l.search(/~\d|keeps/))
      expect(rows.length).toBeGreaterThan(1)
      expect(new Set(starts).size).toBe(1)
    }
  }
})
