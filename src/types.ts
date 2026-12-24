/** Which source produced a record. Provenance travels with the event. */
export type Source = 'hook' | 'probe' | 'cc-log' | 'transcript'

/** How a server is reached. Anything unrecognised is `other`. */
export type Transport = 'stdio' | 'http' | 'sse' | 'other'

/** Fields every event in the ledger carries. */
export interface BaseEvent {
  /** Schema version. Bumped only on a breaking change to any event shape. */
  v: 1
  ts: string
  session: string
  project: string
  source: Source
}

/**
 * One tool call.
 *
 * `in_bytes` and `out_bytes` are lengths, never content. See the privacy invariants,
 * arguments and results are measured and discarded, never written.
 */
export interface CallEvent extends BaseEvent {
  t: 'call'
  /** The MCP server name, or null for a Claude Code built-in. */
  server: string | null
  tool: string
  builtin: boolean
  /** Wall time from PreToolUse to PostToolUse, or null when the pair was not matched. */
  ms: number | null
  in_bytes: number
  out_bytes: number
  ok: boolean
  /** A short error class, never the error text. */
  err: string | null
  id: string
  /** Set by versions that also record failed calls. Without it, a missing failure says nothing. */
  failures_recorded?: true
}

/**
 * One tool as the server declared it. Names and schema shapes are public
 * interface, not user data. The description's byte length is kept for the same
 * reason; the description text itself is not, because nothing downstream reads
 * it and a server that templates its own configuration into its tool text could
 * otherwise write a path or a URL straight into the ledger through it.
 */
export interface ToolShape {
  name: string
  desc_bytes: number
  schema_bytes: number
  schema_hash: string
}

/**
 * Why a server could not be measured.
 *
 * `oauth-unreachable` is kept only so an old ledger entry still parses; nothing
 * writes it any more. A non-stdio transport is `remote-unmeasured`, because the
 * prober does not know whether the server even uses OAuth, only that it does not
 * speak stdio.
 */
export type ProbeFailure = 'oauth-unreachable' | 'remote-unmeasured' | 'config-unresolved' | 'timeout' | 'handshake-failed'

/** One `tools/list` measurement, or a recorded reason there is none. */
export interface ProbeEvent extends BaseEvent {
  t: 'probe'
  server: string
  transport: Transport
  ok: boolean
  connect_ms: number | null
  tool_count: number
  /** Bytes of the tool definitions this server injects into every request. */
  defs_bytes: number
  tools: ToolShape[]
  reason?: ProbeFailure
}

/**
 * What `claude mcp list` said about a server.
 *
 * Only `failed` means Claude Code tried and could not connect. `disabled` and
 * `not-checked` were never tried, and `unknown` is a status this version does not
 * recognise, kept apart so new wording is never mistaken for an outage.
 */
export type RosterStatus = 'connected' | 'failed' | 'disabled' | 'needs-authentication' | 'not-checked' | 'unknown'

/** One connection outcome, from the prober or from Claude Code's own logs. */
export interface ConnEvent extends BaseEvent {
  t: 'conn'
  server: string
  transport: Transport
  ok: boolean
  /** A short error class, never a command line. */
  err: string | null
  /** What the roster said. Absent on log records and on roster records from before 1.0.1. */
  status?: RosterStatus
}

/** What one server's tool definitions did in one session's context window. */
export interface LoadEvent extends BaseEvent {
  t: 'load'
  server: string
  /** Tools whose full definition was sent with every request. */
  upfront_tools: number
  upfront_bytes: number
  /** Tools sent by name only, until something fetched them. */
  deferred_tools: number
  /** Names of the deferred tools that ToolSearch fetched. Never the query. */
  fetched: string[]
  /** Names of the tools called. The hooks do not see every tool a plugin registers. */
  called: string[]
  /** How often each was called. */
  uses?: Record<string, number>
}

/** Anything the ledger holds. */
export type AriadneEvent = CallEvent | ProbeEvent | ConnEvent | LoadEvent

/** The subset of a Claude Code hook payload Ariadne reads. All fields optional by design. */
export interface HookPayload {
  hook_event_name?: string
  session_id?: string
  cwd?: string
  tool_name?: string
  tool_input?: unknown
  tool_response?: unknown
  tool_use_id?: string
  error?: string
  is_interrupt?: boolean
  duration_ms?: number
}
