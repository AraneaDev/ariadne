# Keep the pane beside your session

`/ariadne` opens a pane next to the conversation. The same command closes it.

![The Ariadne pane in a dark theme, with made-up servers](media/pane-dark.png)

## What it shows

The line at the top says how many servers you could drop. The four figures below
it are amber or red when something needs a look.

- **What can I drop?** Servers that send definitions with every request and were
  never called, and servers that keep failing to connect. It stays careful until
  Ariadne has watched at least three sessions and 25 tool calls.
- **Sent with every request.** The heaviest server comes first. The columns are
  estimated tokens, tools used out of tools offered, and calls.
- **Deferred until used.** Claude Code only names these tools until it needs them,
  so an unused server here costs very little.
- **Not recorded.** No transcript says what was sent for these servers.

The header and the keys stay in view while a long list scrolls between them, from
Claude Code 2.1.337. In an older version the whole pane scrolls.

Press a server's name for everything Ariadne knows about it. Press **This session**
to leave out all other sessions.

The pane reads the ledger when it opens and after each turn, never during a tool
call. It changes nothing: removing a server stays up to you.

The colours follow your Claude Code theme. The dark and light themes get the
AraneaDev colours in a terminal with true colour. Every other theme, including
**Auto**, gets the colours of Claude Code itself. So do the desktop app and tmux,
where Claude Code draws in 256 colours.

The pane is tested on Claude Code 2.1.309 and newer.

![The same pane in a light theme](media/pane-light.png)

## Ask Claude

Claude can read the same report through a tool called `ariadne_costs`. Ask
something like "which MCP servers can I drop?". The tool is deferred, so until you
ask, it only adds its name to the context.

## In the terminal

```bash
bun src/cli.ts report            # what stands out, then one row per server
bun src/cli.ts report --json     # the same as data
bun src/cli.ts server <name>     # everything about one server
```
