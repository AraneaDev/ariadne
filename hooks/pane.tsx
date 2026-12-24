import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import type { AriadneReport, AriadneScope, ReportModel } from '../types'
import { ariadne } from './ariadne'
import { detail, overview } from './layout'
import type { Press } from './layout'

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

async function press($: EngineInterface, p: Press): Promise<void> {
  if (p.kind === 'back') return void (await update($, server, () => null))
  if (p.kind === 'open') return void (await update($, server, () => p.server))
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
    // An older Claude Code refuses `backgroundColor`, and gets the pane on its own fill.
    await $.ui.open({ id: PANE, title: 'Ariadne', backgroundColor: 'transparent' }).catch(() => $.ui.open({ id: PANE, title: 'Ariadne' }))
    void refresh($)
    return { text: 'Ariadne pane opened.' }
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    await update($, isOpen, () => false)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (await read($, isOpen).catch(() => false)) void refresh($)
    return done
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const [now, failed, wanted, opened] = await Promise.all([read($, report), read($, error), read($, scope), read($, server)])
    const width = Math.max(30, e.props.bodyColumns)
    if (failed !== null) return <Text wrap="truncate-end" color="error">Ariadne could not read its ledger: {failed}</Text>
    // A report for the other scope is not shown as this one's.
    if (now === null || now.scope !== wanted) return <Text color="inactive">Reading the ledger…</Text>
    const one = opened === null ? undefined : now.model.servers.find((s) => s.key === opened)
    const rows = one ? detail(now.model, one, width) : overview(now.model, wanted, width)
    return (
      <Box flexDirection="column">
        {rows.map((row, i) => (
          <Box key={`row-${i}`} width={width} height={1} overflow="hidden">
            {row.map((s) => {
              const p = s.press
              return p === undefined ? (
                <Text wrap="truncate-end" {...(s.color ? { color: s.color } : {})} {...(s.bold ? { bold: true } : {})}>
                  {s.text}
                </Text>
              ) : (
                <Button key={JSON.stringify(p)} plain label={s.text} onPress={() => press($, p)} />
              )
            })}
          </Box>
        ))}
      </Box>
    )
  })
}
