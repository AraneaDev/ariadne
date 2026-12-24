import type { EngineInterface } from 'claude-code'

/** What one run of the CLI came to: its output, or one line saying why there is none. */
type Result = { ok: true; stdout: string } | { ok: false; error: string }

/** The first read over a long history opens every known transcript once. */
const TIMEOUT_MS = 60_000

/**
 * Run the CLI that ships in this plugin, and never throw.
 *
 * The CLI holds every rule about what a number means, so the mod asks it rather
 * than reading the ledger itself.
 */
export async function ariadne($: EngineInterface, args: string[]): Promise<Result> {
  try {
    const run = await $.process.run(['bun', `${$.plugin.root}/src/cli.ts`, ...args], { timeoutMs: TIMEOUT_MS })
    if (run.exitCode === 0) return { ok: true, stdout: run.stdout }
    return { ok: false, error: run.stderr.split('\n').find((l) => l.trim() !== '') ?? `exit ${run.exitCode}` }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
