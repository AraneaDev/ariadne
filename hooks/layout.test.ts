import { expect, test } from 'claude-code/testing'

import { model, server } from './fixtures'
import { bar, detail, fit, overview, tokens } from './layout'
import type { Row } from './layout'

const text = (rows: Row[]): string => rows.map((r) => r.map((s) => s.text).join('')).join('\n')

test('no line is ever wider than the pane', () => {
  const long = { ...model, servers: [...model.servers, server('a-server-with-a-really-long-name-that-goes-on-and-on')] }
  for (const width of [30, 40, 56, 80, 140]) {
    for (const rows of [overview(long, 'all', width), ...long.servers.map((s) => detail(long, s, width))]) {
      for (const r of rows) expect(text([r]).length <= width).toBe(true)
    }
  }
})

test('the pane leads with what can be dropped', () => {
  const out = text(overview(model, 'all', 80))
  expect(out.indexOf('What can I drop?') < out.indexOf('Sent with every request')).toBe(true)
  expect(out).toContain('browser  ~6.9k a request, unused')
  expect(out).toContain('payments  keeps failing to connect')
  expect(out).toContain('No longer configured: old-crm')
})

test('it only says "nothing" when every server could be judged', () => {
  const judged = { ...model, servers: [server('a')] }
  expect(text(overview(judged, 'all', 80))).toContain('Nothing. Every server that costs you something gets used.')
  const unsure = { ...model, servers: [server('a'), server('b', { status: 'unknown' })] }
  expect(text(overview(unsure, 'all', 80))).toContain('too little recorded')
})

test('a server opens from its name, and its detail leads back', () => {
  const pressed = overview(model, 'all', 80).flat().map((s) => s.press)
  for (const s of model.servers) expect(pressed.some((p) => p?.kind === 'open' && p.server === s.key)).toBe(true)
  const one = detail(model, model.servers[3]!, 80)
  expect(one[0]![0]!.press).toEqual({ kind: 'back' })
  expect(text(one)).toContain('returns 41 times')
})

test('small parts', () => {
  expect(tokens(360)).toBe('~100')
  expect(tokens(36_000)).toBe('~10.0k')
  expect(fit('abcdef', 4)).toBe('abc…')
  expect(bar(1, 1000, 10, 'success')[0]!.text).toBe('━')
  expect(bar(0, 0, 10, 'success')).toHaveLength(1)
})
