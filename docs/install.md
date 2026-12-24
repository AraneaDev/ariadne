# Install and collect session data

## Install

Install from the Aranea marketplace:

```sh
claude plugin marketplace add https://github.com/AraneaDev/aranea-marketplace
claude plugin install ariadne@aranea
```

The first session after install builds the hook binary in the background and
tells you so. From the next session, Ariadne is recording.

Then import what Claude Code already knows. The marketplace install does not put
`ariadne` on your `PATH`, so run it from the folder the plugin was installed in,
with the version number you have:

```bash
cd ~/.claude/plugins/cache/aranea/ariadne/<version>
bun src/cli.ts backfill
```

A backfill and a probe are enough for definition sizes and connection history to
show up in the report immediately. Reach, latency and result sizes are
different: they come from the hooks, and the hooks only have something to say
once you have run real sessions with real tool calls in them. A report run
right after install will show `0` calls for every server. That is the correct
number for a server nothing has called yet, not a sign that something is
broken.

## Use

```bash
/ariadne:ariadne                    # this session, inside Claude Code
```

From a shell, in that same folder:

```bash
bun src/cli.ts report               # everything
bun src/cli.ts report --project x   # one project
bun src/cli.ts probe                # measure what each server defines
bun src/cli.ts purge                # delete the ledger
```
