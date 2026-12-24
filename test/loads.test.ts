import { beforeEach, describe, expect, it } from 'bun:test'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readLoads } from '../src/ledger'
import { importLoads, loadsFrom } from '../src/loads'
import { paths } from '../src/paths'

const PRIVATE = 'a private sentence'

const def = (name: string): object => ({ name, description: 'does it', schema: { type: 'object' } })
const line = (value: object): string => JSON.stringify({ sessionId: 's1', cwd: '/work/app', timestamp: '2026-12-20T10:00:00.000Z', ...value })
const snapshot = (tools?: string[]): string =>
  line({ type: 'attachment', attachment: { type: 'prompt_snapshot', systemPrompt: [PRIVATE], ...(tools ? { tools: tools.map(def) } : {}) } })
const delta = (added: string[], over: object = {}): string =>
  line({ type: 'attachment', attachment: { type: 'deferred_tools_delta', addedNames: added, removedNames: [], surfacedNames: [], surfacedDefinitions: [], ...over } })
const fetched = (name: string, over: object = {}): string =>
  line({ type: 'user', message: { content: [{ type: 'tool_result', content: [{ type: 'tool_reference', tool_name: name }] }] }, toolUseResult: { query: PRIVATE }, ...over })
const by = (lines: string[], server: string) => loadsFrom(lines, 's1').find((e) => e.server === server)

describe('loadsFrom', () => {
  it('separates what was sent up front from what was deferred', () => {
    const lines = [snapshot(), delta(['mcp__big__c', 'mcp__big__d', 'WebSearch']), snapshot(['Read', 'mcp__big__a', 'mcp__small__x'])]
    const big = by(lines, 'big')
    expect(big?.upfront_tools).toBe(1)
    expect(big?.upfront_bytes).toBe(JSON.stringify({ name: 'mcp__big__a', description: 'does it', input_schema: { type: 'object' } }).length)
    expect(big?.deferred_tools).toBe(2)
    expect(by(lines, 'small')?.deferred_tools).toBe(0)
  })

  it('counts a tool surfaced after the start as sent, not deferred', () => {
    const lines = [
      delta(['mcp__big__a', 'mcp__big__b'], {
        surfacedNames: ['mcp__big__a'],
        surfacedDefinitions: [{ name: 'mcp__big__a', listing: '', definition: { name: 'mcp__big__a', description: 'does it', input_schema: {} } }],
      }),
      snapshot(['Read']),
    ]
    expect(by(lines, 'big')).toMatchObject({ upfront_tools: 1, deferred_tools: 1 })
  })

  it('records which tools were fetched on demand, once each', () => {
    const lines = [delta(['mcp__big__a', 'mcp__big__b']), snapshot(['Read']), fetched('mcp__big__a'), fetched('mcp__big__a')]
    expect(by(lines, 'big')?.fetched).toEqual(['a'])
  })

  it('leaves subagents out, because they carry a list of their own', () => {
    const lines = [delta(['mcp__big__a']), snapshot(['Read']), fetched('mcp__big__a', { isSidechain: true })]
    expect(by(lines, 'big')?.fetched).toEqual([])
  })

  it('records which tools were called, including ones no hook reports', () => {
    const use = line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__small__x', input: { q: PRIVATE } }] } })
    const e = by([snapshot(['mcp__small__x']), use, use], 'small')
    expect(e?.called).toEqual(['x'])
    expect(e?.uses).toEqual({ x: 2 })
    expect(JSON.stringify(e)).not.toContain(PRIVATE)
  })

  it('says nothing when the transcript never recorded what was sent', () => {
    expect(loadsFrom([snapshot(), delta(['mcp__big__a']), 'not json'], 's1')).toEqual([])
  })
})

describe('importLoads', () => {
  let file: string

  beforeEach(() => {
    process.env.ARIADNE_HOME = mkdtempSync(join(tmpdir(), 'ariadne-loads-'))
    const root = mkdtempSync(join(tmpdir(), 'ariadne-transcripts-'))
    process.env.ARIADNE_TRANSCRIPTS = root
    mkdirSync(join(root, '-work-app'))
    file = join(root, '-work-app', 's1.jsonl')
    writeFileSync(file, `${[delta(['mcp__big__a']), snapshot(['Read', 'mcp__small__x'])].join('\n')}\n`)
  })

  it('stores sizes and names, and nothing else from the transcript', () => {
    importLoads(['s1'])
    expect(readLoads().map((e) => e.server).sort()).toEqual(['big', 'small'])
    const stored = readFileSync(join(paths().loads, 's1.jsonl'), 'utf8')
    expect(stored).not.toContain(PRIVATE)
    expect(stored).not.toContain('does it')
  })

  it('reads a transcript again only when it has grown', () => {
    expect(importLoads(['s1'])).toBe(1)
    expect(importLoads(['s1'])).toBe(0)
    appendFileSync(file, `${fetched('mcp__big__a')}\n`)
    expect(importLoads(['s1'])).toBe(1)
    expect(readLoads().find((e) => e.server === 'big')?.fetched).toEqual(['a'])
  })

  it('reads a transcript again when an older version read less from it', () => {
    importLoads(['s1'])
    const stored = join(paths().loads, 's1.jsonl')
    writeFileSync(stored, readFileSync(stored, 'utf8').replace('"v":2', '"v":1'))
    expect(importLoads(['s1'])).toBe(1)
  })

  it('ignores a session with no transcript, or an id that is a path', () => {
    expect(importLoads(['gone', '../-work-app/s1'])).toBe(0)
  })
})
