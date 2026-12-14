<div align="center">

# Ariadne

<img src="docs/media/mark.svg" width="56" alt="">

**Which MCP servers do you actually use?**

[Install](#install) · [Documentation](https://araneadev.github.io/ariadne/) · [Tool page](https://aranea.dev/tools/ariadne)

[![Release](https://img.shields.io/github/v/release/AraneaDev/ariadne?label=release&include_prereleases)](https://github.com/AraneaDev/ariadne/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/AraneaDev/ariadne/ci.yml?label=CI)](https://github.com/AraneaDev/ariadne/actions/workflows/ci.yml)

</div>

Ariadne compares the size of MCP tool definitions with the calls Claude Code actually made. For example, a session can carry definitions for 33 tools and call just two.

```text
knossos
  standing cost   49,207 bytes (~13,669 estimated tokens)
  reach           2/33 tools
  calls           14
```

## Install

Pre-release. Requires Bun 1.1+ and Claude Code.

<!-- aranea-install:start -->
Install from the Aranea marketplace:

```sh
claude plugin marketplace add https://github.com/AraneaDev/aranea-marketplace
claude plugin install ariadne@aranea
```
<!-- aranea-install:end -->

## Read a session

Ariadne normally runs silently. The one exception is the first session after install, when it reports that the hook binary is building. From the next session, use an MCP tool and run `/ariadne:ariadne`. Compare reach and standing cost across servers before changing your configuration.

## Limits

Token counts are estimates. Ariadne records sizes, never the arguments or returned content. It leaves server configuration alone.

[How measurements work](docs/measurement.md) · [Recorded data](docs/privacy.md)

[License](LICENSE) · [Changelog](CHANGELOG.md)
