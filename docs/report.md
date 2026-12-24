# Read the session report

## What it measures

Per server, per session or across every project on the machine:

- **defined**, the bytes of every tool definition the server offers
- **loaded**, what reached the context window: the definitions sent with every
  request, how many tools were deferred, and how many of those were fetched later.
  `unknown` means the transcript did not record it
- **reach**, tools exposed against tools ever called
- **calls**, count and per tool
- **errors**, failed calls and their share, above a minimum sample only
- **latency**, p50 and p95, above a minimum sample only
- **result size**, the distribution and the largest single result
- **share**, cumulative bytes returned as a fraction of MCP bytes returned

Claude Code's own built-in tools are measured on the same axes, as a baseline.
They make the MCP numbers legible, and they never produce a finding, because you
cannot uninstall a built-in.

## What it reports

The table is the boring half. The findings under it are the reason to run it,
and each one names its evidence:

- **paid for, never used.** Five servers were connected all session, four were
  never called, and those four sent definitions with every request regardless.
- **larger than advertised.** A tool describes itself in nine words and returns
  38 KB on average.
- **configured, absent.** A server has failed to connect for six days. Its tools
  have not existed for any of them.
- **twice over.** Two servers expose a tool that does the same thing.
