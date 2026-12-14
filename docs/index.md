---
layout: home
title: Ariadne documentation
titleTemplate: false
hero:
  name: Ariadne
  text: "Measure the cost of your MCP tools."
  actions:
    - theme: brand
      text: Install
      link: /install
    - theme: alt
      text: Read a report
      link: /report
---

Run `/ariadne:ariadne` after a session with tool calls. Compare the definitions sent with every request to the tools that were actually called. In this example, the session used two of the server’s 33 tools.

```text
standing cost   49,207 bytes (~13,669 estimated tokens)
reach           2/33 tools
calls           14
returned        182,904 bytes (~50,807 estimated tokens)
```

## Next steps

- [Read the session report](./report.md)
- [How measurements work](./measurement.md)
- [Recorded data and privacy](./privacy.md)
- [All Ariadne guides](./README.md)
