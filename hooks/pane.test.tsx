import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import { model } from './fixtures'

const PANE = {
  plugin: 'ariadne', component: 'Pane', requestId: 'ariadne',
  props: { title: 'Ariadne', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

/** The engine beneath the plugin: a session, and a CLI whose answers the test picks. */
function engine(on: On, answer: () => { exitCode: number; stdout?: string; stderr?: string }) {
  const runs: string[][] = []
  const tools: { name: string; isDeferred?: boolean }[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'ariadne' } }))
  on('tool.register', (_, e) => {
    tools.push(e as { name: string; isDeferred?: boolean })
    return { value: { tool: 'mcp__ariadne__ariadne_costs' } }
  })
  on('session.id', () => ({ value: 'sess-1' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('turn.complete', () => ({ text: '', reason: 'answer', category: null, explanation: null }))
  on('process.run', (_, e) => {
    runs.push([...(e as { argv: readonly string[] }).argv])
    const a = answer()
    return { value: { exitCode: a.exitCode, stdout: a.stdout ?? '', stderr: a.stderr ?? '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return { runs, tools }
}

const good = () => ({ exitCode: 0, stdout: JSON.stringify(model) })
const start = ($: Engine) => $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
/** The `/ariadne` command as a person runs it at the terminal prompt. */
const TOGGLE = { command: 'ariadne', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 160 } } as const
const TURN = { answer: '', durationMs: 0, isAborted: false, turnId: 't1', reason: 'answer' } as const

test('the command opens the pane, which reads the report once and shows it on every surface', async ($, on) => {
  const { runs } = engine(on, good)
  const clock = mock.clock(on)
  await start($)
  expect(runs).toHaveLength(0)
  await $.command.run(TOGGLE)
  await clock.settle()
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /What can I drop/ })).toBeDefined()
    await ui.unmount()
  }
  expect(runs).toHaveLength(1)
  expect(runs[0]!.slice(-2)).toEqual(['report', '--json'])
})

test('pressing a server shows its detail, and back returns', async ($, on) => {
  engine(on, good)
  const clock = mock.clock(on)
  await start($)
  await $.command.run(TOGGLE)
  await clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: JSON.stringify({ kind: 'open', server: 'issues' }) })
  expect(await ui.find({ type: 'Text', text: /9 of 24 tools/ })).toBeDefined()
  await ui.press({ key: JSON.stringify({ kind: 'back' }) })
  expect(await ui.find({ type: 'Text', text: /What can I drop/ })).toBeDefined()
  await ui.unmount()
})

test('the session scope asks the CLI for this session only', async ($, on) => {
  const { runs } = engine(on, good)
  const clock = mock.clock(on)
  await start($)
  await $.command.run(TOGGLE)
  await clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: JSON.stringify({ kind: 'scope', scope: 'session' }) })
  await clock.settle()
  expect(runs.at(-1)!.slice(-2)).toEqual(['--session', 'sess-1'])
  await ui.unmount()
})

test('a failing CLI is said in the pane, not thrown', async ($, on) => {
  engine(on, () => ({ exitCode: 1, stderr: 'no bun here' }))
  const clock = mock.clock(on)
  await start($)
  await $.command.run(TOGGLE)
  await clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /no bun here/ })).toBeDefined()
  await ui.unmount()
})

test('the command closes an open pane, and nothing is read while it is closed', async ($, on) => {
  const { runs } = engine(on, good)
  const clock = mock.clock(on)
  await start($)
  await $.turn.complete(TURN)
  await clock.settle()
  expect(runs).toHaveLength(0)
  await $.command.run(TOGGLE)
  await clock.settle()
  await $.turn.complete(TURN)
  await clock.settle()
  expect(runs).toHaveLength(2)
  expect(JSON.stringify(await $.command.run(TOGGLE))).toContain('closed')
  await $.turn.complete(TURN)
  await clock.settle()
  expect(runs).toHaveLength(2)
})

test('the tool is deferred and answers with the text report', async ($, on) => {
  const { tools, runs } = engine(on, () => ({ exitCode: 0, stdout: 'ariadne  64 sessions\n' }))
  await start($)
  expect(tools[0]?.isDeferred).toBe(true)
  const ran = await $.tool.call({ tool: 'mcp__ariadne__ariadne_costs' } as never)
  expect(JSON.stringify(ran)).toContain('64 sessions')
  expect(runs[0]!.at(-1)).toBe('report')
})
