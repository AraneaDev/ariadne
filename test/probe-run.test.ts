import { describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { probeCwd, probeSessionId, unprobeableReason } from '../src/probe/run'

describe('probeCwd', () => {
  it('prefers CLAUDE_PROJECT_DIR over process.cwd()', () => {
    expect(probeCwd({ CLAUDE_PROJECT_DIR: '/root/my-project' })).toBe('/root/my-project')
  })

  it('falls back to process.cwd() when CLAUDE_PROJECT_DIR is absent', () => {
    expect(probeCwd({})).toBe(process.cwd())
  })

  it('falls back to process.cwd() when CLAUDE_PROJECT_DIR is empty', () => {
    expect(probeCwd({ CLAUDE_PROJECT_DIR: '' })).toBe(process.cwd())
  })
})

describe('probeSessionId', () => {
  it('prefers CLAUDE_CODE_SESSION_ID, not the CLAUDE_SESSION_ID Claude Code never sets', () => {
    expect(probeSessionId({ CLAUDE_CODE_SESSION_ID: 'abc123', CLAUDE_SESSION_ID: 'wrong' })).toBe('abc123')
  })

  it('falls back to a synthetic id when neither is set', () => {
    expect(probeSessionId({})).toMatch(/^probe-\d+$/)
  })
})

describe('unprobeableReason', () => {
  it('finds a stdio server probeable', () => {
    expect(unprobeableReason('stdio')).toBeNull()
  })

  it('labels an http server remote-unmeasured, not oauth-unreachable', () => {
    expect(unprobeableReason('http')).toBe('remote-unmeasured')
  })

  it('labels an sse server remote-unmeasured too', () => {
    expect(unprobeableReason('sse')).toBe('remote-unmeasured')
  })

  it('labels an unrecognised transport remote-unmeasured', () => {
    expect(unprobeableReason('other')).toBe('remote-unmeasured')
  })
})

describe('the session-start probe', () => {
  /**
   * Run the prober as the hook does, from a folder that is not the project, with
   * a stand-in `claude` that prints one roster and records where it was asked.
   * @param roster The status rows the stand-in prints.
   * @returns Where `claude` ran, where the server ran if it did, and the ledger text.
   */
  async function run(roster: string): Promise<{ project: string; askedIn: string; startedIn: string | null; ledger: string }> {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'ariadne-run-')))
    const at = (name: string): string => join(root, name)
    for (const d of ['bin', 'home', 'project', 'ledger']) mkdirSync(at(d))
    writeFileSync(at('bin/claude'), `#!/bin/sh\npwd > '${at('asked')}'\ncat <<'EOF'\n${roster}\nEOF\n`, { mode: 0o755 })
    writeFileSync(at('bin/server'), `#!/bin/sh\npwd > '${at('started')}'\n`, { mode: 0o755 })
    writeFileSync(at('home/.claude.json'), JSON.stringify({ mcpServers: { local: { command: at('bin/server') } } }))

    const proc = Bun.spawn([process.execPath, join(import.meta.dir, '../src/probe/run.ts')], {
      cwd: root,
      env: {
        ...process.env, PATH: `${at('bin')}:${process.env.PATH}`, HOME: at('home'),
        ARIADNE_HOME: at('ledger'), CLAUDE_PROJECT_DIR: at('project'), CLAUDE_CODE_SESSION_ID: 's1',
      },
      stdout: 'ignore', stderr: 'ignore',
    })
    await proc.exited

    const ledger = readdirSync(at('ledger'), { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.jsonl?$/.test(f)).map((f) => readFileSync(join(at('ledger'), f), 'utf8')).join('\n')
    return {
      project: at('project'),
      askedIn: readFileSync(at('asked'), 'utf8').trim(),
      startedIn: existsSync(at('started')) ? readFileSync(at('started'), 'utf8').trim() : null,
      ledger,
    }
  }

  it('asks for the roster and starts servers in the project, not in its own folder', async () => {
    const r = await run('local: server - ✔ Connected')
    expect(r.askedIn).toBe(r.project)
    expect(r.startedIn).toBe(r.project)
  })

  it('never starts a server that is disabled or not approved', async () => {
    const results = await Promise.all([
      run('local: server - ⊘ Disabled for this project (re-enable via /mcp)'),
      run('local: server - ⏸ Pending approval (run `claude` to approve)'),
    ])
    expect(results.map((r) => r.startedIn)).toEqual([null, null])
    expect(results[0]?.ledger).toContain('"status":"disabled"')
    expect(results[1]?.ledger).toContain('"status":"not-checked"')
  })
})
