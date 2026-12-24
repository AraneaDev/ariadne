import type { EngineInterface, On } from 'claude-code'

import { ariadne } from './ariadne'

const NAME = 'ariadne_costs'

const DESCRIPTION =
  'What each installed MCP server costs and how much it is used, over every recorded session: tool definitions sent ' +
  'with every request, deferred tools, tools ever called, calls and error rate. Use it when the user asks which MCP ' +
  'servers to drop or keep, or what fills the context window. It changes nothing.'

/** Declares the tool. Deferred, so a tool about context costs takes up almost none itself. */
export async function registerCostsTool($: EngineInterface): Promise<void> {
  await $.tool.register({ name: NAME, description: DESCRIPTION, isDeferred: true })
}

/** Answers with the text report. A run that fails is answered in words, so the model can say why. */
export function serveCostsTool(on: On): void {
  on('tool.call', { tool: 'mcp__ariadne__ariadne_costs' }, async ($) => {
    const run = await ariadne($, ['report'])
    return { result: run.ok ? run.stdout.trimEnd() : `Ariadne could not read its ledger: ${run.error}` }
  })
}
