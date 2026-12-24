/**
 * Draws the images of the pane for the README and the docs.
 *
 * They come from the pane's own layout and the made-up report its tests use, so
 * they show what the pane shows and nobody's real servers. Needs `rsvg-convert`
 * and `ffmpeg`. Run it after changing the layout: `bun run media`.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { model } from '../hooks/fixtures'
import { detail, overview, type Colour, type Row } from '../hooks/layout'

const OUT = join(import.meta.dir, '../docs/media')
const COLUMNS = 74
const LINES = 24
const CELL = { width: 8.43, height: 19 }
const PAD = 22

type Theme = Record<Colour | 'text' | 'background' | 'border', string>

/** Claude Code's own dark and light values for the theme keys the pane uses. */
const THEMES: Record<'dark' | 'light', Theme> = {
  dark: {
    background: '#1b1b1b', border: '#3a3a3a', text: '#ffffff', claude: '#d77757', inactive: '#999999', subtle: '#505050',
    suggestion: '#b1b9f9', success: '#4eba65', warning: '#ffc107', error: '#ff6b80',
  },
  light: {
    background: '#ffffff', border: '#d0d0d0', text: '#000000', claude: '#d77757', inactive: '#666666', subtle: '#afafaf',
    suggestion: '#5769f7', success: '#2c7a39', warning: '#966c1e', error: '#ab2b3f',
  },
}

const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;')

/**
 * Draw rows of the pane as an SVG.
 * @param rows The rows.
 * @param theme The colours.
 * @param marked The row under the pointer, if any.
 * @returns The SVG source.
 */
function svg(rows: Row[], theme: Theme, marked = -1): string {
  const width = Math.round(COLUMNS * CELL.width + PAD * 2)
  const height = LINES * CELL.height + PAD * 2
  const lines = rows.slice(0, LINES).map((row, y) => {
    let column = 0
    const base = PAD + y * CELL.height + 14
    const spans = row.map((s) => {
      const x = PAD + column * CELL.width
      column += s.text.length
      if (s.text.trim() === '') return ''
      const length = (s.text.length * CELL.width).toFixed(1)
      return `<text xml:space="preserve" x="${x.toFixed(1)}" y="${base}" textLength="${length}" fill="${theme[s.color ?? 'text']}"${s.bold ? ' font-weight="bold"' : ''}>${escape(s.text)}</text>`
    })
    const band = y === marked ? `<rect x="${PAD - 6}" y="${base - 14}" width="${width - PAD * 2 + 12}" height="${CELL.height}" rx="3" fill="${theme.subtle}" opacity="0.45"/>` : ''
    return band + spans.join('')
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="DejaVu Sans Mono" font-size="14">`
    + `<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="${theme.background}" stroke="${theme.border}"/>${lines.join('')}</svg>`
}

/**
 * Run a tool, and stop when it fails.
 * @param command The command and its arguments.
 */
function run(command: string[]): void {
  const done = Bun.spawnSync(command, { stdout: 'ignore', stderr: 'pipe' })
  if (!done.success) throw new Error(`${command[0]} failed: ${done.stderr.toString().trim()}`)
}

const work = mkdtempSync(join(tmpdir(), 'ariadne-media-'))
try {
  const png = (name: string, source: string, to: string): void => {
    const from = join(work, `${name}.svg`)
    writeFileSync(from, source)
    run(['rsvg-convert', '--zoom', '2', '-o', to, from])
  }
  const all = overview(model, 'all', COLUMNS)
  for (const theme of ['dark', 'light'] as const) png(theme, svg(all, THEMES[theme]), join(OUT, `pane-${theme}.png`))

  const target = model.servers.find((s) => s.status === 'unused') ?? model.servers[0]
  if (!target) throw new Error('the made-up report has no servers')
  const at = all.findIndex((r) => r.some((s) => s.press?.kind === 'open' && s.press.server === target.key))
  const prompt = (typed: string): Row[] => [[{ text: '> ', color: 'inactive' }, { text: `${typed}█` }]]
  const one = detail(model, target, COLUMNS)
  const frames: [Row[], number, number][] = [
    [prompt(''), 0.6, -1], [prompt('/ari'), 0.2, -1], [prompt('/ariadne'), 0.7, -1],
    [all, 3, -1], [all, 0.8, at], [one, 3.5, -1], [one, 0.7, 0], [all, 1.5, -1],
  ]
  const list = frames.map(([rows, seconds, marked], i) => {
    png(`f${i}`, svg(rows, THEMES.dark, marked), join(work, `f${i}.png`))
    return `file '${join(work, `f${i}.png`)}'\nduration ${seconds}`
  })
  // The concat reader ignores the last duration unless the frame is named again.
  writeFileSync(join(work, 'frames.txt'), `${list.join('\n')}\nfile '${join(work, `f${frames.length - 1}.png`)}'\n`)
  run(['ffmpeg', '-y', '-f', 'concat', '-safe', '0', '-i', join(work, 'frames.txt'), '-vf',
    'scale=iw*3/4:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=none',
    // One stored frame per screen. A steady rate would store the same screen many times.
    '-fps_mode', 'vfr', join(OUT, 'demo.gif')])
} finally {
  rmSync(work, { recursive: true, force: true })
}
