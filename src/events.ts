import { byteLength, errorClass, splitToolName } from './measure'
import { projectSlug } from './paths'
import type { CallEvent, HookPayload } from './types'

/**
 * Build a call event from a hook payload.
 *
 * This is the privacy boundary. Everything the payload carries that is content
 * rather than measurement is consumed here and never leaves: arguments and results
 * become byte counts, error text becomes a class. The returned object is composed
 * of primitives only, so no later stage can write content it was never given.
 *
 * A failed call arrives as `PostToolUseFailure`, with an error text in place of a
 * result. The event name alone makes it a failure, because the text is optional.
 * Its size is recorded, since Claude receives that text too.
 * @param payload The hook payload.
 * @param ms Wall time from PreToolUse, or null when the pair was not matched.
 * @returns A recordable event, or null when the payload is not a tool call.
 */
export function callEventFrom(payload: HookPayload, ms: number | null): CallEvent | null {
  const name = payload.tool_name
  if (typeof name !== 'string' || name === '') return null
  const { server, tool, builtin } = splitToolName(name)
  const failed = payload.hook_event_name === 'PostToolUseFailure'
  const err = errorClass(payload.error) ?? (failed ? 'error' : null)
  return {
    v: 1,
    t: 'call',
    ts: new Date().toISOString(),
    session: typeof payload.session_id === 'string' ? payload.session_id : '',
    project: projectSlug(typeof payload.cwd === 'string' ? payload.cwd : process.cwd()),
    source: 'hook',
    server,
    tool,
    builtin,
    ms,
    in_bytes: byteLength(payload.tool_input),
    out_bytes: byteLength(failed ? payload.error : payload.tool_response),
    ok: err === null,
    err,
    id: typeof payload.tool_use_id === 'string' ? payload.tool_use_id : '',
    failures_recorded: true,
  }
}
