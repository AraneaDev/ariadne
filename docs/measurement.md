# How measurements work

## How it works

Three sources, one append-only ledger under `~/.ariadne/`.

Hooks record every tool call: its timing, the size of what went in and what came
back, and whether it failed. A prober connects to each configured server at
session start, out of band, asks what it exposes, measures the payload and
disconnects. That is the only way to learn the standing cost, because no
transcript and no log records a `tools/list` payload.

The third source is Claude Code's own MCP logs, which have been recording
connection attempts on your machine for weeks. Ariadne reads them, which is why
it can print a real report on its first run rather than asking you to wait a
week. That source is undocumented and may move, so it only ever enriches. If it
disappears, the history goes and every other number stands.

A server counts as failing only when Claude Code tried to connect and could not.
Disabled servers, servers waiting for approval and servers that need you to sign
in are recorded under their own status. If a call or a probe got through in the
same session, that outweighs a failed status.

## Limits

Token counts are estimates. Bytes are exact, and the byte figure is printed
beside every token figure.

A tool called once is not a measurement. Every finding declares a minimum sample
and stays silent below it, so no p95 appears until a tool has been called five times.

Attribution of window pressure is approximate. Ariadne knows what a server
returned, not what the model then did with it, and a large result summarised
early costs less than its size suggests.

Latency includes the work the server actually did, so a slow server and a server
doing something hard look identical from here.

Standing cost for remote servers is unmeasured. The prober speaks stdio only,
so an HTTP or SSE server, whether or not it uses OAuth, gets a row that says
`unmeasured` rather than a guess.

Standing cost for plugin-provided MCP servers is unmeasured too. The prober
resolves a server's launch command from project `.mcp.json` and user
`~/.claude.json` only; a server supplied by a plugin keeps its configuration
inside the plugin's own directory instead, so those rows say `unmeasured
(config-unresolved)`. On the machine this was built on, that was three servers
out of twelve.

Per-call tool failure rate is not measured. The hooks record only successful tool
calls, so the ledger captures when a server fails to connect but not when
individual calls to that server fail.

Duplicate detection matches on tool names and schema hashes. A near-copy under an
unrelated name is not caught.
