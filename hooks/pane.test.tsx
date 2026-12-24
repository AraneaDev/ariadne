import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import { model } from './fixtures'

const PANE = {
  plugin: 'ariadne', component: 'Pane', requestId: 'ariadne',
  props: { title: 'Ariadne', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

/** The engine beneath the plugin: a session, and a CLI whose answers the test picks. */
function engine(on: On, answer: () => { exitCode: number; stdout?: string; stderr?: string }, theme: unknown = 'dark', env: Record<string, string> = { COLORTERM: 'truecolor' }) {
  const runs: string[][] = []
  const tools: { name: string; isDeferred?: boolean }[] = []
  const focus: unknown[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'ariadne' } }))
  on('tool.register', (_, e) => {
    tools.push(e as { name: string; isDeferred?: boolean })
    return { value: { tool: 'mcp__ariadne__ariadne_costs' } }
  })
  on('session.id', () => ({ value: 'sess-1' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.focus', () => ({}))
  // The plugin's own calls arrive under its name.
  on('ui.focus', { plugin: 'ariadne' }, (_, e) => {
    focus.push(e.element ?? (e as { key?: unknown }).key)
    return {}
  })
  on('config.list', () => {
    if (theme === null) throw new Error('no config here')
    return { value: [{ key: 'verbose', value: true }, { key: 'theme', value: theme }] } as never
  })
  on('config.set', (_, e) => ((e as { value: unknown }).value === 'refused' ? { deny: 'no' } : { value: (e as { value: unknown }).value }) as never)
  on('env.get', (_, e) => ({ value: env[(e as { name: string }).name] }) as never)
  on('turn.complete', () => ({ text: '', reason: 'answer', category: null, explanation: null }))
  on('process.run', (_, e) => {
    runs.push([...(e as { argv: readonly string[] }).argv])
    const a = answer()
    return { value: { exitCode: a.exitCode, stdout: a.stdout ?? '', stderr: a.stderr ?? '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return { runs, tools, focus }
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
    expect((await ui.find({ type: 'Text', text: /WHAT CAN I DROP/ }))?.text).toMatch(/WHAT CAN I DROP/)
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
  await ui.press({ key: 'list:issues' })
  expect((await ui.find({ type: 'Text', text: /9 of 24 tools/ }))?.text).toMatch(/9 of 24 tools/)
  await ui.press({ key: 'back' })
  expect((await ui.find({ type: 'Text', text: /WHAT CAN I DROP/ }))?.text).toMatch(/WHAT CAN I DROP/)
  await ui.unmount()
})

test('the session scope asks the CLI for this session only', async ($, on) => {
  const { runs } = engine(on, good)
  const clock = mock.clock(on)
  await start($)
  await $.command.run(TOGGLE)
  await clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'scope:session' })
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
  expect((await ui.find({ type: 'Text', text: /no bun here/ }))?.text).toMatch(/no bun here/)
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

/** Opens the pane and mounts it, with the keyboard in it. */
async function opened($: Engine, clock: { settle: () => Promise<void> }, surface: 'terminal' | 'desktop' = 'terminal') {
  await start($)
  await $.command.run(TOGGLE)
  await clock.settle()
  return $.ui.mount({ ...PANE, props: { ...PANE.props, isFocused: true }, surface })
}
const DARK = '#3bff9e'
const LIGHT = '#00744a'
const CLAUDE = 'suggestion'

for (const [name, theme, env, surface, colour] of [
  ['the dark theme', 'dark', { COLORTERM: 'truecolor' }, 'terminal', DARK],
  ['the light theme', 'light', { COLORTERM: 'truecolor' }, 'terminal', LIGHT],
  ['Windows Terminal, which sets no COLORTERM', 'dark', { WT_SESSION: 'x', TERM: 'xterm-256color' }, 'terminal', DARK],
  ['auto', 'auto', { COLORTERM: 'truecolor' }, 'terminal', CLAUDE],
  ['a terminal with 256 colours', 'dark', { TERM: 'xterm-256color' }, 'terminal', CLAUDE],
  ['a theme that cannot be read', null, { COLORTERM: 'truecolor' }, 'terminal', CLAUDE],
  ['the desktop app', 'dark', { COLORTERM: 'truecolor' }, 'desktop', CLAUDE],
] as const) {
  test(`the mark has the right colour in ${name}`, async ($, on) => {
    engine(on, good, theme, env)
    const ui = await opened($, mock.clock(on), surface)
    expect((await ui.find({ type: 'Text', text: /^測$/u }))?.props.color).toBe(colour)
    await ui.unmount()
  })
}

test('a theme picked while the pane is open shows at once, a refused one does not', async ($, on) => {
  engine(on, good)
  const clock = mock.clock(on)
  const ui = await opened($, clock)
  const mark = async () => (await ui.find({ type: 'Text', text: /^測$/u }))?.props.color
  await $.config.set({ key: 'theme', value: 'light' } as never)
  await clock.settle()
  expect(await mark()).toBe(LIGHT)
  await $.config.set({ key: 'theme', value: 'refused' } as never)
  await clock.settle()
  expect(await mark()).toBe(LIGHT)
  await ui.unmount()
})

test('the row with the keyboard is lit, and nothing is once the pane loses it', async ($, on) => {
  engine(on, good)
  const clock = mock.clock(on)
  const ui = await opened($, clock)
  const lit = async (pane: Pick<typeof ui, 'findAll'>) => (await pane.findAll({ type: 'Text', text: /^▎$/u })).filter((t) => t.props.backgroundColor === '#16352d').length
  expect(await lit(ui)).toBe(0)
  expect(await $.ui.focus({ requestId: 'ariadne', element: 'drop:browser', origin: { kind: 'person' } } as never)).toEqual({})
  await clock.settle()
  expect(await lit(ui)).toBe(1)
  await ui.unmount()
  const away = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await lit(away)).toBe(0)
  await away.unmount()
})

test('a report without servers and one still being read have the same header', async ($, on) => {
  engine(on, () => ({ exitCode: 0, stdout: JSON.stringify({ ...model, servers: [], findings: [], removed: [] }) }))
  const clock = mock.clock(on)
  await start($)
  await $.command.run(TOGGLE)
  const early = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await early.find({ type: 'Text', text: /^ariadne$/ }))?.text).toMatch(/^ariadne$/)
  await early.unmount()
  await clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /No MCP servers recorded yet/ }))?.text).toMatch(/No MCP servers recorded yet/)
  expect((await ui.find({ type: 'Text', text: /^ariadne$/ }))?.text).toMatch(/^ariadne$/)
  await ui.unmount()
})

test('outside the terminal the text asks for a fixed width, the way every version knows it', async ($, on) => {
  engine(on, good)
  const ui = await opened($, mock.clock(on), 'desktop')
  expect((await ui.find({ type: 'Text', text: /^ariadne$/ }))?.props.mono).toBe(true)
  expect((await ui.findAll({ type: 'Box' })).some((b) => 'mono' in b.props)).toBe(false)
  await ui.unmount()
})

/** The pane beside the chat, so many rows high. */
const docked = (bodyRows: number) => ({ ...PANE, surface: 'terminal' as const, props: { ...PANE.props, placement: 'dock' as const, scroll: { offset: 0, bodyRows } } })
const scrollers = async (ui: { findAll: (of: { type: 'Box' }) => Promise<{ props: Record<string, unknown> }[]> }) =>
  (await ui.findAll({ type: 'Box' })).filter((b) => b.props.overflowY === 'scroll').length
const lines = async (ui: { findAll: (of: { type: 'Box' }) => Promise<{ props: Record<string, unknown>; text?: string }[]> }) =>
  (await ui.findAll({ type: 'Box' })).filter((b) => b.props.height === 1)

for (const [version, tall] of [['2.1.358', 1], ['2.1.337', 1], ['2.1.336', 0]] as const) {
  test(`on ${version} the keys stand on the last row, and a long pane ${tall ? 'scrolls between header and keys' : 'scrolls whole'}`, async ($, on) => {
    engine(on, good)
    on('session.version', () => ({ value: { version, base: version } }) as never)
    const clock = mock.clock(on)
    await start($)
    await $.command.run(TOGGLE)
    await clock.settle()
    const high = await $.ui.mount(docked(80))
    const rows = await lines(high)
    expect(rows).toHaveLength(80)
    expect(rows.at(-1)?.text).toMatch(/enter/)
    expect(await scrollers(high)).toBe(0)
    await high.unmount()
    const low = await $.ui.mount(docked(20))
    expect(await scrollers(low)).toBe(tall)
    await low.unmount()
  })
}

test('inside tmux, where Claude Code draws in 256 colours, the pane leaves them to its theme', async ($, on) => {
  const inside = async (env: Record<string, string>) => {
    engine(on, good, 'dark', { COLORTERM: 'truecolor', ...env })
    const ui = await opened($, mock.clock(on))
    const color = (await ui.find({ type: 'Text', text: /^測$/u }))?.props.color
    await ui.unmount()
    return color
  }
  expect(await inside({ TMUX: '/tmp/tmux-1/default,1,0' })).toBe('suggestion')
})

test('the keyboard goes along: into a server to the way back, and back to that server', async ($, on) => {
  const { focus } = engine(on, good)
  const ui = await opened($, mock.clock(on))
  await ui.press({ key: 'list:issues' })
  expect(focus).toEqual(['back'])
  await ui.press({ key: 'back' })
  expect(focus).toEqual(['back', 'list:issues'])
  await ui.press({ key: 'drop:browser' })
  await ui.press({ key: 'back' })
  expect(focus.slice(2)).toEqual(['back', 'drop:browser'])
  await ui.unmount()
})

test('the light follows the keyboard when the pane moves it itself', async ($, on) => {
  engine(on, good)
  const ui = await opened($, mock.clock(on))
  await ui.press({ key: 'list:issues' })
  expect((await ui.find({ type: 'Text', text: /All servers/ }))?.props.backgroundColor).toBe('#16352d')
  await ui.unmount()
})
