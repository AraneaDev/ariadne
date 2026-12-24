/** The findings this version can produce. */
export type FindingId =
  | 'paid-for-never-used'
  | 'larger-than-advertised'
  | 'configured-absent'
  | 'twice-over'
  | 'low-reach'

/** One thing worth telling you, with what it rests on. */
export interface Finding {
  id: FindingId
  title: string
  /** The servers it is about, as `serverKey` spells them. */
  servers: string[]
  evidence: string[]
  derivedFrom: ('hook' | 'probe' | 'cc-log' | 'transcript')[]
}

/**
 * What a server's record adds up to.
 *
 * `unused` sends definitions with every request and was never called. `idle` was
 * never called either, but costs little because its tools are deferred. `unknown`
 * means too little was seen to say.
 */
export type ServerStatus = 'failing' | 'unused' | 'idle' | 'used' | 'unknown'

/** Everything known about one server. A null is something nobody measured. */
export interface ServerSummary {
  key: string
  name: string
  status: ServerStatus
  /** Size of every definition the server offers, or null with the reason beside it. */
  defined_bytes: number | null
  unmeasured: string | null
  loaded: { upfront_tools: number; upfront_bytes: number; deferred_tools: number; fetched_tools: number } | null
  tools: number | null
  reached: number
  calls: number
  /** How many of those calls only the transcript saw, so without a size or a time. */
  unmeasured_calls: number
  errors: { failed: number; counted: number } | null
  returned_bytes: number
  /** Fraction of all MCP bytes returned, or null when nothing was. */
  share: number | null
  largest: { bytes: number; tool: string } | null
  p50_ms: number | null
  p95_ms: number | null
}

/** One built-in tool, for comparison. */
export interface BaselineRow {
  tool: string
  calls: number
  returned_bytes: number
  median_bytes: number
}

/** The whole report as data. The text report, the JSON and the pane all read this. */
export interface ReportModel {
  v: 1
  sessions: number
  calls: number
  servers: ServerSummary[]
  /** Servers left out because no recent roster lists them. */
  removed: string[]
  findings: Finding[]
  baseline: BaselineRow[]
}

/** Which sessions the pane reads: every one, or the one it is open in. */
export type AriadneScope = 'all' | 'session'

/** A report, with the scope it was read for. */
export interface AriadneReport {
  scope: AriadneScope
  model: ReportModel
}

/** What decides which colours the pane is drawn in. */
export interface AriadneLook {
  theme: string | null
  depth: 'full' | '256' | 'basic'
  /** Whether this Claude Code can scroll the middle of a pane and leave its keys in place. */
  canScroll: boolean
}

declare module 'claude-code' {
  interface PluginState {
    ariadne: {
      /** The last report the CLI gave, or null before the first one. */
      report: Shaped<AriadneReport | null>
      /** Why the last read failed, or null when it did not. */
      error: Shaped<string | null>
      /** Whether the pane is open. Nothing is read while it is not. */
      isOpen: Shaped<boolean>
      scope: Shaped<AriadneScope>
      /** The key of the server whose detail is shown, or null for the overview. */
      server: Shaped<string | null>
      /** What decides the pane's colours: the theme in /config, null when unread, and how many colours the terminal shows. */
      look: Shaped<AriadneLook>
      /** The address of the button that opened the server in view, or null. */
      openedFrom: Shaped<string | null>
      /** The address of the button that has the keyboard, or null. */
      focused: Shaped<string | null>
    }
  }
}
