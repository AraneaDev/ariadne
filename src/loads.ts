import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { loadedTranscriptSize, writeLoads } from './ledger'
import { splitToolName } from './measure'
import { projectSlug } from './paths'
import type { LoadEvent } from './types'

/** A tool definition as a transcript carries it. The schema goes by two names. */
interface Definition {
  name?: unknown
  description?: unknown
  schema?: unknown
  input_schema?: unknown
}

/** The parts of a transcript line that say which definitions were sent. */
interface TranscriptLine {
  type?: string
  timestamp?: string
  cwd?: string
  isSidechain?: boolean
  message?: { content?: unknown }
  attachment?: {
    type?: string
    tools?: Definition[]
    addedNames?: string[]
    removedNames?: string[]
    surfacedDefinitions?: { definition?: Definition }[]
  }
}

/** A line without one of these cannot matter, and most lines have none. */
const MARKERS = ['"prompt_snapshot"', '"deferred_tools_delta"', '"tool_reference"', '"name":"mcp__']

/**
 * The size of one definition in the shape the API receives it.
 * @param d The definition.
 * @returns Its length in bytes. The text itself goes no further.
 */
function definitionBytes(d: Definition): number {
  return Buffer.byteLength(JSON.stringify({ name: d.name, description: d.description, input_schema: d.input_schema ?? d.schema }), 'utf8')
}

/**
 * The tool names a ToolSearch result handed over.
 * @param content The message content of a user line.
 * @returns The names, empty for any other result.
 */
function referencedTools(content: unknown): string[] {
  if (!Array.isArray(content)) return []
  return content
    .flatMap((block: { type?: string; content?: unknown } | null) =>
      block?.type === 'tool_result' && Array.isArray(block.content) ? block.content as unknown[] : [])
    .map((item) => item as { type?: string; tool_name?: unknown } | null)
    .flatMap((item) => (item?.type === 'tool_reference' && typeof item.tool_name === 'string' ? [item.tool_name] : []))
}

/**
 * The MCP tools an assistant line called.
 * @param content The message content.
 * @returns The names. The arguments go no further.
 */
function calledTools(content: unknown): string[] {
  if (!Array.isArray(content)) return []
  return content
    .map((block) => block as { type?: string; name?: unknown } | null)
    .flatMap((block) => (block?.type === 'tool_use' && typeof block.name === 'string' ? [block.name] : []))
}

/**
 * Work out what each MCP server put in the context window of one session.
 *
 * Claude Code sends some definitions with every request and only names the rest
 * until ToolSearch fetches them. The transcript records all three, for every
 * transport, so this also covers the servers the prober cannot reach.
 *
 * The format is undocumented. A transcript that does not list what was sent gives
 * no events at all, because "nothing was loaded" would be a guess.
 * @param lines The transcript, line by line.
 * @param session The session it belongs to.
 * @returns One event per server.
 */
export function loadsFrom(lines: Iterable<string>, session: string): LoadEvent[] {
  let snapshot: Map<string, number> | null = null
  let ts = ''
  let cwd = ''
  const surfaced = new Map<string, number>()
  const deferred = new Set<string>()
  const fetched = new Set<string>()
  const called = new Map<string, number>()

  for (const raw of lines) {
    if (!MARKERS.some((m) => raw.includes(m))) continue
    let line: TranscriptLine
    try {
      line = JSON.parse(raw) as TranscriptLine
    } catch {
      continue
    }
    if (line === null || typeof line !== 'object' || line.isSidechain) continue
    ts = line.timestamp ?? ts
    cwd = line.cwd ?? cwd

    const a = line.attachment
    if (a?.type === 'prompt_snapshot' && Array.isArray(a.tools)) {
      snapshot = new Map(a.tools.map((d) => [String(d.name), definitionBytes(d)]))
    } else if (a?.type === 'deferred_tools_delta') {
      for (const name of a.addedNames ?? []) deferred.add(name)
      for (const name of a.removedNames ?? []) {
        deferred.delete(name)
        surfaced.delete(name)
      }
      for (const { definition } of a.surfacedDefinitions ?? []) {
        if (definition) surfaced.set(String(definition.name), definitionBytes(definition))
      }
    } else if (line.type === 'user') {
      for (const name of referencedTools(line.message?.content)) fetched.add(name)
    } else if (line.type === 'assistant') {
      for (const name of calledTools(line.message?.content)) called.set(name, (called.get(name) ?? 0) + 1)
    }
  }
  if (snapshot === null) return []

  const upfront = new Map([...surfaced, ...snapshot])
  const project = projectSlug(cwd || process.cwd())
  const byServer = new Map<string, LoadEvent>()
  const entry = (server: string): LoadEvent => {
    const existing = byServer.get(server)
    if (existing) return existing
    const made: LoadEvent = {
      v: 1, t: 'load', ts, session, project, source: 'transcript', server,
      upfront_tools: 0, upfront_bytes: 0, deferred_tools: 0, fetched: [], called: [], uses: {},
    }
    byServer.set(server, made)
    return made
  }

  for (const [name, bytes] of upfront) {
    const { server } = splitToolName(name)
    if (server === null) continue
    const e = entry(server)
    e.upfront_tools += 1
    e.upfront_bytes += bytes
  }
  for (const name of deferred) {
    const { server } = splitToolName(name)
    if (server !== null && !upfront.has(name)) entry(server).deferred_tools += 1
  }
  for (const name of fetched) {
    const { server, tool } = splitToolName(name)
    if (server !== null && !upfront.has(name)) entry(server).fetched.push(tool)
  }
  for (const [name, count] of called) {
    const { server, tool } = splitToolName(name)
    if (server === null) continue
    const e = entry(server)
    e.called.push(tool)
    e.uses = { ...e.uses, [tool]: count }
  }
  return [...byServer.values()]
}

/**
 * Where Claude Code keeps its transcripts.
 * @returns The directory, honouring `ARIADNE_TRANSCRIPTS` for tests.
 */
function transcriptRoot(): string {
  if (process.env.ARIADNE_TRANSCRIPTS) return process.env.ARIADNE_TRANSCRIPTS
  const h = process.env.HOME
  return join(process.env.CLAUDE_CONFIG_DIR || join(h && isAbsolute(h) ? h : homedir(), '.claude'), 'projects')
}

/**
 * Measure what was loaded in these sessions, reading only transcripts that are new
 * or have grown since the last time.
 * @param sessions The session ids to look at.
 * @returns How many transcripts were read.
 */
export function importLoads(sessions: Iterable<string>): number {
  const root = transcriptRoot()
  let dirs: string[]
  try {
    dirs = readdirSync(root)
  } catch {
    return 0
  }

  let read = 0
  for (const session of new Set(sessions)) {
    // The id becomes part of a path, so it has to look like an id.
    if (!/^[\w-]+$/.test(session)) continue
    const file = dirs.map((d) => join(root, d, `${session}.jsonl`)).find((f) => existsSync(f))
    if (!file) continue
    try {
      const { size } = statSync(file)
      if (loadedTranscriptSize(session) === size) continue
      writeLoads(session, size, loadsFrom(readFileSync(file, 'utf8').split('\n'), session))
      read += 1
    } catch {
      // An unreadable transcript leaves its loads unknown, which the report says.
    }
  }
  return read
}
