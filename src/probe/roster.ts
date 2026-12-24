import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { errorClass } from '../measure'
import type { RosterStatus, Transport } from '../types'
import type { SpawnSpec } from './stdio'

/** One server as Claude Code reports it. Status only, never a command line. */
export interface RosterEntry {
  server: string
  transport: Transport
  status: RosterStatus
  connected: boolean
  err: string | null
}

/** `name: command - status`, where the name may contain colons of its own. */
const ROW = /^(.+?):\s+(.*?)\s+-\s+(.+)$/

/**
 * Classify a transport from the command column, then discard the column.
 *
 * The command is read and dropped inside this function. It is the one place a
 * secret can appear, because `claude mcp list` prints API keys in it verbatim, so
 * nothing derived from it beyond this three-value classification ever escapes.
 * @param command The command column.
 * @returns The transport kind.
 */
function transportOf(command: string): Transport {
  if (/^https?:\/\//.test(command)) return command.includes('/sse') ? 'sse' : 'http'
  if (command.trim() === '') return 'other'
  return 'stdio'
}

/** The wording Claude Code uses for each status. The first match wins. */
const STATUS_WORDING: [RegExp, RosterStatus][] = [
  [/✘|Failed to connect/, 'failed'],
  [/✔/, 'connected'],
  [/Disabled/, 'disabled'],
  [/Needs authentication/, 'needs-authentication'],
  [/Not checked|Pending approval/, 'not-checked'],
]

/**
 * Classify the status column.
 * @param text The status column.
 * @returns The status, or `unknown` for wording this version has not seen.
 */
function statusOf(text: string): RosterStatus {
  return STATUS_WORDING.find(([wording]) => wording.test(text))?.[1] ?? 'unknown'
}

/**
 * Parse `claude mcp list` output into a roster.
 *
 * This is the only source that sees every scope at once: user, project, local,
 * plugin-provided and the claude.ai connectors. It is also the only source that
 * knows whether a server is connected right now.
 * @param stdout The raw output of `claude mcp list`.
 * @returns One entry per server, with no command strings anywhere in it.
 */
export function parseRoster(stdout: string): RosterEntry[] {
  const out: RosterEntry[] = []
  for (const line of stdout.split('\n')) {
    const m = ROW.exec(line.trim())
    if (!m) continue
    const [, server, command, text] = m
    if (!server || text === undefined) continue
    const status = statusOf(text)
    out.push({
      server,
      transport: transportOf(command ?? ''),
      status,
      connected: status === 'connected',
      err: status === 'failed' ? errorClass(text) : null,
    })
  }
  return out
}

/**
 * Read a JSON file, or null when it is missing or unreadable.
 * @param path The file to read.
 * @returns The parsed object, or null.
 */
function readJson(path: string): Record<string, unknown> | null {
  try {
    if (!existsSync(path)) return null
    return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}

/**
 * Turn a config entry into a spawn spec, or null when it is not a stdio server.
 * @param entry The `mcpServers[name]` value.
 * @returns How to start it, or null.
 */
function toSpec(entry: unknown): SpawnSpec | null {
  if (entry === null || typeof entry !== 'object') return null
  const e = entry as { command?: unknown; args?: unknown; env?: unknown }
  if (typeof e.command !== 'string' || e.command === '') return null
  const args = Array.isArray(e.args) ? e.args.filter((a): a is string => typeof a === 'string') : []
  const env: Record<string, string> = {}
  if (e.env !== null && typeof e.env === 'object') {
    for (const [k, v] of Object.entries(e.env as Record<string, unknown>)) {
      if (typeof v === 'string') env[k] = v
    }
  }
  return { command: e.command, args, env }
}

/**
 * The home directory, preferring `$HOME` so tests can redirect it.
 * @returns An absolute home directory path.
 */
function homeBase(): string {
  const h = process.env.HOME
  return h && isAbsolute(h) ? h : homedir()
}

/**
 * Fill in the variables a plugin may use in its server config.
 * @param text The configured text.
 * @param vars The variables Claude Code would set.
 * @returns The text, or null when a variable has no value here.
 */
function expand(text: string, vars: Record<string, string | undefined>): string | null {
  let missing = false
  const out = text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, name: string, fallback?: string) => {
    const value = vars[name] ?? fallback
    if (value === undefined) missing = true
    return value ?? ''
  })
  return missing ? null : out
}

/**
 * Find how to start a server that a plugin provides.
 *
 * `claude mcp list` calls it `plugin:<plugin>:<server>`. Claude Code keeps an index
 * of where each plugin is installed, and the plugin declares its servers in
 * `.mcp.json` or in its manifest. Anything it needs that is not known here, such as
 * a plugin setting, leaves the server unresolved rather than started half configured.
 * @param plugin The plugin's name.
 * @param server The server's name within it.
 * @returns How to start it, or null.
 */
function resolvePluginSpawn(plugin: string, server: string): SpawnSpec | null {
  const home = process.env.CLAUDE_CONFIG_DIR || join(homeBase(), '.claude')
  const index = readJson(join(home, 'plugins', 'installed_plugins.json'))?.plugins as Record<string, { installPath?: unknown }[]> | undefined
  const installs = Object.entries(index ?? {}).filter(([id]) => id.split('@')[0] === plugin)
  // Two marketplaces can carry a plugin of the same name, and nothing says which one is meant.
  if (installs.length !== 1) return null
  const [id, entries] = installs[0] as [string, { installPath?: unknown }[]]
  const root = Array.isArray(entries) ? entries[0]?.installPath : undefined
  if (typeof root !== 'string') return null

  const declared = readJson(join(root, '.claude-plugin', 'plugin.json'))?.mcpServers
  const sources = [
    readJson(join(root, '.mcp.json')),
    typeof declared === 'string' ? readJson(resolve(root, declared)) : { mcpServers: declared },
  ]
  for (const source of sources) {
    const servers = (source?.mcpServers ?? source) as Record<string, unknown> | null | undefined
    const spec = toSpec(servers?.[server])
    if (!spec) continue
    const own = { CLAUDE_PLUGIN_ROOT: root, CLAUDE_PLUGIN_DATA: join(home, 'plugins', 'data', id.replace(/[^\w-]/g, '-')) }
    const vars = { ...process.env, ...own }
    const command = expand(spec.command, vars)
    const args = spec.args.map((a) => expand(a, vars))
    const env = Object.entries(spec.env).map(([k, v]) => [k, expand(v, vars)] as const)
    if (command === null || args.includes(null) || env.some(([, v]) => v === null)) return null
    return { command, args: args as string[], env: { ...own, ...(Object.fromEntries(env) as Record<string, string>) } }
  }
  return null
}

/**
 * Find how to start one server, across the scopes Claude Code reads.
 *
 * Project scope wins over user scope, matching Claude Code's own precedence. A
 * server with no `command` is a remote, and there is nothing here to spawn: the
 * caller records it as unmeasured rather than guessing at its standing cost.
 *
 * The returned spec lives in memory for the length of one probe. It is never
 * written to the ledger, because it carries the API keys and connection strings
 * that make a server work.
 * @param server The server name.
 * @param cwd The project directory.
 * @returns How to start it, or null when it cannot be started from here.
 */
export function resolveSpawn(server: string, cwd: string): SpawnSpec | null {
  const [, plugin, own] = /^plugin:([^:]+):(.+)$/.exec(server) ?? []
  if (plugin && own) return resolvePluginSpawn(plugin, own)

  const projectConfig = readJson(join(cwd, '.mcp.json'))
  const projectServers = projectConfig?.mcpServers
  if (projectServers !== null && typeof projectServers === 'object') {
    const spec = toSpec((projectServers as Record<string, unknown>)[server])
    if (spec) return spec
  }

  const userConfig = readJson(join(homeBase(), '.claude.json'))
  const local = (userConfig?.projects as Record<string, { mcpServers?: unknown }> | undefined)?.[cwd]?.mcpServers
  if (local !== null && typeof local === 'object') {
    const spec = toSpec((local as Record<string, unknown>)[server])
    if (spec) return spec
  }

  const userServers = userConfig?.mcpServers
  if (userServers !== null && typeof userServers === 'object') {
    const spec = toSpec((userServers as Record<string, unknown>)[server])
    if (spec) return spec
  }

  return null
}
