---
layout: home
title: Ariadne documentation
titleTemplate: false
hero:
  name: Ariadne
  text: "Which MCP tools did you use?"
  tagline: "Compare the tool definitions sent with each request to the tools your agent actually called. Ariadne measures your Claude Code sessions locally."
  actions:
    - theme: brand
      text: Install
      link: /install
    - theme: alt
      text: Read a report
      link: /report
---

## Read a session at a glance

<dl class="costs">
<div><dt>Definitions per request</dt><dd>49,207 B</dd></div>
<div><dt>Tools used</dt><dd>2 of 33</dd></div>
<div><dt>Calls</dt><dd>14</dd></div>
<div><dt>Results returned</dt><dd>182,904 B</dd></div>
</dl>

In this example no tools were deferred and 31 went unused. Their definitions still contributed to the **49,207 bytes** sent with each request. The **182,904 bytes** of results accumulated over the session. Comparing the two numbers directly would mix a recurring cost with a total.

## Decide what to keep

1. After [installing Ariadne](./install.md), run `/ariadne` in a session that used tools to open [the pane](./pane.md).
2. In the [session report](./report.md), look for a server with large definitions and few calls. Check whether one large result accounts for most of the returned bytes.
3. Compare several projects before disabling anything. A server you rarely use here may be essential in another checkout.

Ariadne records argument and result sizes without storing their contents. It leaves server configuration to you.

- [How bytes become token estimates](./measurement.md)
- [Recorded data and privacy](./privacy.md)
- [All Ariadne guides](./README.md)
