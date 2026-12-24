import type { Register } from 'claude-code'

import { COMMAND, costPane } from './pane'
import { registerCostsTool, serveCostsTool } from './tool'

/**
 * The live side of Ariadne: a pane and a tool, both reading the report through the
 * CLI. The measuring itself stays in the command hooks, which work without this.
 */
export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    // Either one failing must leave the other, and the session, as they were.
    await registerCostsTool($).catch(() => {})
    await $.command.register({ name: COMMAND, description: 'Show or hide what each MCP server costs you, and which you could drop' }).catch(() => {})
    return started
  })
  serveCostsTool(on)
  costPane(on)
}
