import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import type { AriadneLook, AriadneReport, AriadneScope, ReportModel } from '../types'
import { ariadne } from './ariadne'
import { chooseForPane, colorDepth } from './kit/colours'
import { paint } from './kit/paint'
import { groups, indent, isRoomy, stand } from './kit/parts'
import { detail, notice, overview } from './layout'
import type { PaneRow, PaneScreen, Press, View } from './layout'

const PANE = 'ariadne'
/** The slash command that opens and closes the pane. */
export const COMMAND = 'ariadne'

// Change a tag when that value's type changes: it declines what an earlier
// version kept in the session, which outlives a reload.
const report = atom({ plugin: 'ariadne', key: 'report' } as const, null as AriadneReport | null, { shape: 'report-1' })
const error = atom({ plugin: 'ariadne', key: 'error' } as const, null as string | null, { shape: 'error-1' })
const isOpen = atom({ plugin: 'ariadne', key: 'isOpen' } as const, false, { shape: 'open-1' })
const scope = atom({ plugin: 'ariadne', key: 'scope' } as const, 'all' as AriadneScope, { shape: 'scope-1' })
const server = atom({ plugin: 'ariadne', key: 'server' } as const, null as string | null, { shape: 'server-1' })
/** The button the open server was reached by, to go back to. */
const openedFrom = atom({ plugin: 'ariadne', key: 'openedFrom' } as const, null as string | null, { shape: 'opened-from-1' })
const look = atom({ plugin: 'ariadne', key: 'look' } as const, { theme: null, depth: 'basic', canScroll: false } as AriadneLook, { shape: 'look-2' })
const focused = atom({ plugin: 'ariadne', key: 'focused' } as const, null as string | null, { shape: 'focused-1' })

// One read at a time. A request while one runs asks for exactly one more after it.
let running = false
let again = false

/** The report in the CLI's JSON, or null when the output is something else. */
function parse(stdout: string): ReportModel | null {
  try {
    const m = JSON.parse(stdout) as Partial<ReportModel> | null
    return m?.v === 1 && [m.servers, m.findings, m.removed].every(Array.isArray) ? (m as ReportModel) : null
  } catch {
    return null
  }
}

/** Reads the report for the chosen scope and keeps it, or keeps why it could not. Never throws. */
async function refresh($: EngineInterface): Promise<void> {
  if (running) {
    again = true
    return
  }
  running = true
  try {
    const wanted = await read($, scope)
    const run = await ariadne($, ['report', '--json', ...(wanted === 'session' ? ['--session', await $.session.id()] : [])])
    const model = run.ok ? parse(run.stdout) : null
    if (model !== null) await update($, report, () => ({ scope: wanted, model }))
    await update($, error, () => (model !== null ? null : run.ok ? 'the report did not read as JSON' : run.error))
  } catch (thrown) {
    await update($, error, () => (thrown instanceof Error ? thrown.message : String(thrown))).catch(() => {})
  } finally {
    running = false
  }
  if (again) {
    again = false
    await refresh($)
  }
}

/** Whether a Box can scroll inside a pane, which came with 2.1.337. An older version refuses the whole drawing over it. */
async function scrollsInside($: EngineInterface): Promise<boolean> {
  try {
    const { version } = await $.session.version()
    const [major = 0, minor = 0, patch = 0] = version.split('.').map((n) => Number.parseInt(n, 10))
    return major > 2 || (major === 2 && (minor > 1 || (minor === 1 && patch >= 337)))
  } catch {
    return false
  }
}

/**
 * What decides the colours. A Claude Code that cannot say leaves the pane in
 * its own colours: an older one may not have `config` or `env` at all, and the
 * pane has to open there too. Never throws.
 */
export async function lookOf($: EngineInterface): Promise<AriadneLook> {
  const canScroll = await scrollsInside($)
  try {
    const [rows, COLORTERM, TERM, WT_SESSION, TMUX, allowed] = await Promise.all([
      $.config.list(), $.env.get('COLORTERM'), $.env.get('TERM'), $.env.get('WT_SESSION'), $.env.get('TMUX'), $.env.get('CLAUDE_CODE_TMUX_TRUECOLOR'),
    ])
    // Claude Code draws in 256 colours inside tmux unless told otherwise, and those turn a dark panel teal.
    const depth = TMUX && !allowed ? '256' : colorDepth({ COLORTERM, TERM, WT_SESSION })
    const theme = rows.find((row) => row.key === 'theme')?.value
    return { theme: typeof theme === 'string' ? theme : null, depth, canScroll }
  } catch {
    return { theme: null, depth: 'basic', canScroll }
  }
}

/** What the pane shows now. */
async function screenOf($: EngineInterface, view: View): Promise<PaneScreen> {
  const [now, failed, wanted, opened] = await Promise.all([read($, report), read($, error), read($, scope), read($, server)])
  if (failed !== null) return notice('wrong', 'cannot read', `Ariadne could not read its ledger: ${failed}`, view)
  // A report for the other scope is not shown as this one's.
  if (now === null || now.scope !== wanted) return notice('neutral', 'reading', 'Reading the ledger…', view)
  const one = opened === null ? undefined : now.model.servers.find((s) => s.key === opened)
  return one ? detail(now.model, one, view) : overview(now.model, wanted, view)
}

/** Moves the keyboard along to a button of the next screen. A pane that does not have the keyboard refuses, which is right. */
async function focusOn($: EngineInterface, key: string): Promise<void> {
  try {
    await $.ui.focus({ requestId: PANE, key })
  } catch {
    // An older Claude Code: the person tabs there.
  }
}

async function press($: EngineInterface, p: Press, key: string): Promise<void> {
  if (p.kind === 'back') {
    const from = await read($, openedFrom)
    await update($, server, () => null)
    if (from !== null) await focusOn($, from)
    return
  }
  if (p.kind === 'open') {
    await update($, openedFrom, () => key)
    await update($, server, () => p.server)
    return focusOn($, 'back')
  }
  await update($, scope, () => p.scope)
  await refresh($)
}

/** The pane beside the chat. It is read when it opens and after each turn, never during a tool call. */
export function costPane(on: On): void {
  on('command.run', { command: COMMAND }, async ($) => {
    if (await read($, isOpen)) {
      await $.ui.close({ id: PANE })
      return { text: 'Ariadne pane closed.' }
    }
    await update($, isOpen, () => true)
    await update($, server, () => null)
    await update($, focused, () => null)
    const seen = await lookOf($)
    await update($, look, () => seen)
    // An older Claude Code refuses `backgroundColor`, and gets the pane on its own fill.
    await $.ui.open({ id: PANE, title: 'Ariadne', backgroundColor: 'transparent' }).catch(() => $.ui.open({ id: PANE, title: 'Ariadne' }))
    void refresh($)
    return { text: 'Ariadne pane opened.' }
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    await update($, isOpen, () => false)
    return next(e)
  })

  // Which row to light. A person's move names the element, a `$.ui.focus` call may name it `key`,
  // and focus can also land on something the engine drew, which has no address.
  on('ui.focus', { requestId: PANE }, async ($, e, next) => {
    const done = await next(e)
    if (done.deny === undefined) await update($, focused, () => e.element ?? (e as { key?: string }).key ?? null)
    return done
  })

  // A theme picked in /config while the pane is open.
  on('config.set', { key: 'theme' }, async ($, e, next) => {
    const done = await next(e)
    const theme = done.value
    if (done.deny === undefined && typeof theme === 'string') await update($, look, (was) => ({ ...was, theme }))
    return done
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (await read($, isOpen).catch(() => false)) void refresh($)
    return done
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const [seen, ring] = await Promise.all([read($, look), read($, focused)])
    const isTerminal = e.surface === 'terminal'
    // Inline and outside the terminal a pane is as high as what it holds, so there is no last row to stand on.
    const isDocked = isTerminal && (e.props.placement === 'dock' || e.props.placement === 'full')
    const height = isDocked && e.props.scroll.bodyRows > 0 ? e.props.scroll.bodyRows : null
    const roomy = isRoomy(e.props.bodyColumns, height ?? (isTerminal ? 0 : Infinity))
    const margin = roomy ? 2 : 1
    const width = Math.max(30, e.props.bodyColumns - 2 * margin)
    const set = chooseForPane({ theme: seen.theme, surface: e.surface, depth: seen.depth })
    const screen = await screenOf($, { width, roomy, focused: e.props.isFocused ? ring : null, isTerminal })
    const { head, body, foot, isTall } = stand(screen, height)
    // Claude Code refuses `mono` on a Box in older versions, and then draws nothing at all.
    const face = isTerminal ? {} : { mono: true }
    const draw = (rows: PaneRow[]) => indent(rows, margin).map((row) => (
      <Box width={width + margin} height={1} flexShrink={0} overflow="hidden">
        {groups(row).map(({ segments, press: p, key, hotkey }) => {
          const pieces = segments.map((s) => <Text wrap="truncate-end" {...face} {...paint(s, set)}>{s.text}</Text>)
          const address = key ?? JSON.stringify(p)
          return p === undefined ? pieces : (
            <Button key={address} plain {...(hotkey === undefined ? {} : { hotkey })} onPress={() => press($, p, address)}>{pieces}</Button>
          )
        })}
      </Box>
    ))
    return (
      <Box flexDirection="column">
        {draw(head)}
        {isTall && seen.canScroll ? <Box flexDirection="column" overflowY="scroll" paddingRight={margin}>{draw(body)}</Box> : draw(body)}
        {draw(foot)}
      </Box>
    )
  })
}
