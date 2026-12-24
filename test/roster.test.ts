import { beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseRoster, resolveSpawn } from '../src/probe/roster'

const SECRET = 'ctx7sk-00000000-0000-4000-8000-000000000000'

const sample = `Checking MCP server health…

claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ✔ Connected
plugin:playwright:playwright: npx @playwright/mcp@latest - ✔ Connected
context7: npx -y @upstash/context7-mcp --api-key ${SECRET} - ✔ Connected
argos: node /root/sql-ts/dist/index.js - ✘ Failed to connect — CONNECTION_CLOSED: Connection closed
`

describe('parseRoster', () => {
  it('finds every server and its status', () => {
    const r = parseRoster(sample)
    expect(r.map((e) => e.server)).toEqual([
      'claude.ai Gmail', 'plugin:playwright:playwright', 'context7', 'argos',
    ])
    expect(r[0]?.connected).toBe(true)
    expect(r[3]?.connected).toBe(false)
  })

  it('classifies the transport from the command column', () => {
    const r = parseRoster(sample)
    expect(r[0]?.transport).toBe('http')
    expect(r[1]?.transport).toBe('stdio')
  })

  it('keeps an error class and never the error text', () => {
    expect(parseRoster(sample)[3]?.err).toBe('CONNECTION_CLOSED')
  })

  it('never carries a command string out of the parser', () => {
    expect(JSON.stringify(parseRoster(sample))).not.toContain(SECRET)
    expect(JSON.stringify(parseRoster(sample))).not.toContain('npx')
  })

  it('tells a real failure from a server that was never tried', () => {
    const status = (text: string): string | undefined => parseRoster(`x: npx some-server - ${text}`)[0]?.status
    expect(status('✔ Connected')).toBe('connected')
    expect(status('✘ Failed to connect')).toBe('failed')
    expect(status('⊘ Disabled for this project (re-enable via /mcp)')).toBe('disabled')
    expect(status('! Needs authentication')).toBe('needs-authentication')
    expect(status('Not checked (folder not trusted; run `claude` here)')).toBe('not-checked')
    expect(status('⏸ Pending approval (run `claude` to approve)')).toBe('not-checked')
    expect(status('something new')).toBe('unknown')
  })

  it('gives an error class only to a real failure', () => {
    expect(parseRoster('x: npx some-server - ⊘ Disabled for this project')[0]?.err).toBeNull()
  })

  it('ignores the header and blank lines', () => {
    expect(parseRoster('Checking MCP server health…\n\n')).toEqual([])
  })
})

describe('resolveSpawn', () => {
  let home: string
  let project: string

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'ariadne-home-'))
    project = mkdtempSync(join(tmpdir(), 'ariadne-proj-'))
    process.env.HOME = home
  })

  it('resolves a user-scope stdio server', () => {
    writeFileSync(join(home, '.claude.json'), JSON.stringify({
      mcpServers: { knossos: { command: '/bin/knossos', args: ['--serve'], env: { K: '1' } } },
    }))
    expect(resolveSpawn('knossos', project)).toEqual({ command: '/bin/knossos', args: ['--serve'], env: { K: '1' } })
  })

  it('resolves a project-scope server from .mcp.json', () => {
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ mcpServers: {} }))
    writeFileSync(join(project, '.mcp.json'), JSON.stringify({
      mcpServers: { local: { command: '/bin/local' } },
    }))
    expect(resolveSpawn('local', project)).toEqual({ command: '/bin/local', args: [], env: {} })
  })

  it('prefers the project scope over the user scope', () => {
    writeFileSync(join(home, '.claude.json'), JSON.stringify({
      mcpServers: { dup: { command: '/bin/user' } },
    }))
    writeFileSync(join(project, '.mcp.json'), JSON.stringify({
      mcpServers: { dup: { command: '/bin/project' } },
    }))
    expect(resolveSpawn('dup', project)?.command).toBe('/bin/project')
  })

  describe('for a server a plugin provides', () => {
    const install = (name: string, files: Record<string, object>, market = 'm'): string => {
      const root = join(home, 'cache', market, name)
      mkdirSync(join(root, '.claude-plugin'), { recursive: true })
      for (const [file, body] of Object.entries(files)) writeFileSync(join(root, file), JSON.stringify(body))
      return root
    }
    const index = (plugins: Record<string, string>): void => {
      mkdirSync(join(home, '.claude/plugins'), { recursive: true })
      writeFileSync(join(home, '.claude/plugins/installed_plugins.json'), JSON.stringify({
        plugins: Object.fromEntries(Object.entries(plugins).map(([id, installPath]) => [id, [{ installPath }]])),
      }))
    }
    const server = { srv: { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/s.mjs'] } }

    it('finds it in .mcp.json, wrapped or not, and in the manifest', () => {
      const roots = {
        'a@m': install('a', { '.mcp.json': { mcpServers: server } }),
        'b@m': install('b', { '.mcp.json': server }),
        'c@m': install('c', { '.claude-plugin/plugin.json': { mcpServers: server } }),
      }
      index(roots)
      for (const [id, root] of Object.entries(roots)) {
        const spec = resolveSpawn(`plugin:${id.split('@')[0]}:srv`, project)
        expect(spec?.args).toEqual([`${root}/s.mjs`])
        expect(spec?.env.CLAUDE_PLUGIN_ROOT).toBe(root)
      }
    })

    it('leaves it alone when a setting it needs is not known', () => {
      index({ 'a@m': install('a', { '.mcp.json': { srv: { command: 'x', args: ['${user_config_that_is_absent}'] } } }) })
      expect(resolveSpawn('plugin:a:srv', project)).toBeNull()
    })

    it('does not guess between two plugins of the same name', () => {
      const files = { '.mcp.json': server }
      index({ 'a@m': install('a', files), 'a@n': install('a', files, 'n') })
      expect(resolveSpawn('plugin:a:srv', project)).toBeNull()
    })
  })

  it('returns null for a server with no command', () => {
    writeFileSync(join(home, '.claude.json'), JSON.stringify({
      mcpServers: { remote: { type: 'http', url: 'https://example.test/mcp' } },
    }))
    expect(resolveSpawn('remote', project)).toBeNull()
  })

  it('returns null when nothing is configured at all', () => {
    expect(resolveSpawn('missing', project)).toBeNull()
  })
})
