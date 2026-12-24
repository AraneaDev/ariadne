# Recorded data and privacy

## What it never does

- It does not disable a server or edit a config. Cutting a server is your
  decision.
- It records the size of tool arguments, never the arguments themselves.
- It records the size of tool results, never the results themselves. What came
  back is usually the most sensitive thing in a session, and a monitor that logs
  payloads is a second copy of your data in a place nobody is guarding.
- It reads session transcripts for the tool names and definition sizes they hold.
  It never stores a message, a tool argument, a search query or a definition.
- It does not record server command lines, environments or URLs. `claude mcp
  list` prints API keys in its command column, and anything that logged what it
  enumerated would copy them somewhere they are not guarded.
- It does not send anything anywhere. There is no network code beyond the
  prober's connections to your own configured servers, and no export format.
- It adds one thing to your context window: the name of its deferred `ariadne_costs`
  tool. The definition follows only when Claude needs it. A tool whose subject is
  the cost of things sitting in your context has no business sitting in it.
  Nothing else is added unless you ask for a report. The one exception is the first session after install,
  which prints a single system message while its hook binary builds in the
  background, and never again after that.

Tool names and schema shapes are recorded, deliberately. They are the server's
published interface rather than your data, and the findings about oversized
results and duplicated servers cannot be computed without them. A description's
byte length is recorded for the same reason; the description text itself is
not, because a server that templates its own configuration into its tool text
could otherwise write a path or a URL straight into the ledger through a field
no finding needs to read.
