#!/usr/bin/env bun
import { backfill } from './backfill'
import { readCalls, readProbes } from './ledger'
import { importLoads } from './loads'
import { runProbes } from './probe/run'
import { buildModel } from './model'
import { matchServers, renderReport, renderServer, sliceFor } from './report'
import { paths } from './paths'
import { rmSync } from 'node:fs'
import type { ReportModel } from '../types'

const USAGE = `ariadne: measures what your installed MCP servers cost you

  ariadne report [--session <id>] [--project <slug>]   what it found
                 [--json]                              the same, as data
  ariadne server <name> [--session <id>]               everything about one server
  ariadne probe                                        measure what each server defines
  ariadne backfill                                     import Claude Code's connection history
  ariadne purge                                        delete the ledger
`

/**
 * Read a flag's value from argv.
 *
 * A missing flag, a flag with nothing after it, an empty value and a value that
 * is itself another flag all mean the same thing: nothing was given. Treating
 * them as distinct is how a mistyped session id like `--session ""` used to slip
 * through as the empty string and silently filter the whole report down to
 * nothing, rather than being treated as no filter at all.
 * @param argv The arguments after the subcommand.
 * @param name The flag name, including its dashes.
 * @returns The value, or undefined.
 */
export function flag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name)
  if (i === -1) return undefined
  const v = argv[i + 1]
  return v === undefined || v === '' || v.startsWith('--') ? undefined : v
}

/**
 * Read what the ledger and the transcripts hold for this command's scope.
 * @param argv The arguments after the subcommand.
 * @returns The report.
 */
function load(argv: string[]): ReportModel {
  const session = flag(argv, '--session')
  importLoads(session === undefined ? [...readCalls(), ...readProbes()].map((e) => e.session) : [session])
  return buildModel(sliceFor({ session, project: flag(argv, '--project') }))
}

const [command = 'report', ...rest] = process.argv.slice(2)

switch (command) {
  case 'report': {
    const model = load(rest)
    process.stdout.write(rest.includes('--json') ? `${JSON.stringify(model)}\n` : renderReport(model))
    break
  }
  case 'server': {
    const name = rest[0]?.startsWith('--') ? undefined : rest[0]
    const model = load(rest)
    const matches = name === undefined ? [] : matchServers(model, name)
    const [only] = matches
    if (matches.length === 1 && only) {
      process.stdout.write(renderServer(model, only))
    } else {
      const which = matches.length > 0 ? matches : model.servers
      process.stdout.write(`ariadne: ${matches.length > 0 ? 'more than one server matches' : 'name one of these servers'}: ${which.map((s) => s.name).join(', ')}\n`)
      process.exitCode = 1
    }
    break
  }
  case 'probe': {
    await runProbes(process.cwd(), `cli-${Date.now()}`)
    process.stdout.write('ariadne: probed every configured server.\n')
    break
  }
  case 'backfill': {
    const { added, scanned } = backfill()
    process.stdout.write(`ariadne: imported ${added} connection events from ${scanned} log files.\n`)
    break
  }
  case 'purge': {
    rmSync(paths().root, { recursive: true, force: true })
    process.stdout.write('ariadne: ledger deleted.\n')
    break
  }
  default:
    process.stdout.write(USAGE)
}
