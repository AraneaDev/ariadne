<div align="center">

# Ariadne

<img src="docs/media/mark.svg" width="56" alt="">

**Which MCP servers do you actually use?**

[Install](#install) · [Documentation](https://ariadne.aranea.dev/) · [Tool page](https://aranea.dev/tools/ariadne)

[![Release](https://img.shields.io/github/v/release/AraneaDev/ariadne?label=release)](https://github.com/AraneaDev/ariadne/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/AraneaDev/ariadne/ci.yml?label=CI)](https://github.com/AraneaDev/ariadne/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/tests-227%20passing-2b8a3e)](test/)
[![License](https://img.shields.io/github/license/AraneaDev/ariadne?label=license&color=yellow)](./LICENSE)
[![Language](https://img.shields.io/github/languages/top/AraneaDev/ariadne)](https://github.com/AraneaDev/ariadne)
[![Last commit](https://img.shields.io/github/last-commit/AraneaDev/ariadne?label=last%20commit)](https://github.com/AraneaDev/ariadne/commits/main)
[![Platform](https://img.shields.io/badge/tested%20on-Linux%20%7C%20macOS-364fc7)](https://github.com/AraneaDev/ariadne/actions/workflows/ci.yml)
[![Conventional Commits](https://img.shields.io/badge/commits-conventional-fe5196?logo=conventionalcommits&logoColor=white)](https://www.conventionalcommits.org/)
[![MCP Observatory](https://mcpobservatory.com/servers/github:AraneaDev/ariadne/badge.svg)](https://mcpobservatory.com/servers/github:AraneaDev/ariadne/security)
[![Tool page](https://img.shields.io/badge/tool%20page-aranea.dev-0b7285)](https://aranea.dev/tools/ariadne)
[![Status](https://img.shields.io/badge/status-released-2b8a3e)](#install)

</div>

Ariadne compares the size of MCP tool definitions with the calls Claude Code actually made. It also shows which definitions were sent with every request and which Claude Code held back until they were needed.

![Opening the pane, a server's detail and the overview, with made-up servers](docs/media/demo.gif)

```text
knossos
  defined         49,207 bytes (~13,669 estimated tokens)
  loaded          0 bytes up front, 33 deferred, 2 fetched on demand
  reach           2/33 tools
  calls           14
```

## Install

Requires Bun 1.1+ and Claude Code.

<!-- aranea-install:start -->
Install from the Aranea marketplace:

```sh
claude plugin marketplace add https://github.com/AraneaDev/aranea-marketplace
claude plugin install ariadne@aranea
```
<!-- aranea-install:end -->

## Upgrading from 0.x

Ariadne 1.x keeps the existing session reports and measurement units. Definition sizes are measured in bytes. Token counts are estimates.

## Read a session

Ariadne normally runs silently. The one exception is the first session after install, when it reports that the hook binary is building. From the next session, use an MCP tool and run `/ariadne` for a live pane or `/ariadne:ariadne` for a printed report. You can also ask Claude which servers to drop. Compare reach and loaded definitions across servers before changing your configuration.

## Limits

Token counts are estimates. Ariadne records sizes, never the arguments or returned content. It leaves server configuration alone.

[The pane](docs/pane.md) · [How measurements work](docs/measurement.md) · [Recorded data](docs/privacy.md)

[License](LICENSE) · [Changelog](CHANGELOG.md)
