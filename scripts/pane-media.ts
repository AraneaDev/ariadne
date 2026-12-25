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
import { cells } from '../hooks/kit/cells'
import { COLOURS } from '../hooks/kit/colours'
import { paint } from '../hooks/kit/paint'
import { indent, stand } from '../hooks/kit/parts'
import { detail, overview, type PaneRow, type PaneScreen } from '../hooks/layout'

/** Where the images go. Name another folder to look at them first. */
const OUT = process.argv[2] ?? join(import.meta.dir, '../docs/media')
const COLUMNS = 74
/** The screenshots are as high as a pane beside a chat in a large window. */
const LINES = 45
const CELL = { width: 8.43, height: 19 }
const PAD = 22

type Theme = 'dark' | 'light'

/** The ground every AraneaDev image has behind a terminal, and the line around it. */
const GROUND: Record<Theme, { background: string; border: string }> = {
  dark: { background: '#08090b', border: '#2a323b' },
  light: { background: '#fbfcfd', border: '#c5cfd5' },
}

/** The coloured edge of a block, a quarter of a cell wide: drawn as a rectangle, since the font leaves gaps between the rows. */
const EDGE = '▎'

/**
 * Round to half pixels, which are whole ones in the image at twice the size, so
 * that neighbouring fills meet without a seam.
 * @param x The coordinate.
 * @returns The nearest half pixel.
 */
const snap = (x: number): number => Math.round(x * 2) / 2

const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;')

/**
 * Draw rows of the pane as an SVG.
 * @param rows The rows.
 * @param theme The colours.
 * @returns The SVG source.
 */
function svg(rows: PaneRow[], theme: Theme): string {
  const width = Math.round(COLUMNS * CELL.width + PAD * 2)
  const height = LINES * CELL.height + PAD * 2
  const lines = rows.slice(0, LINES).map((row, y) => {
    let column = 0
    const top = PAD + y * CELL.height
    return row.map((s) => {
      const x = (PAD + column * CELL.width).toFixed(1)
      const from = snap(PAD + column * CELL.width)
      const length = (cells(s.text) * CELL.width).toFixed(1)
      column += cells(s.text)
      const to = snap(PAD + column * CELL.width)
      const { color, backgroundColor, bold } = paint(s, theme)
      const fill = backgroundColor === undefined ? '' : `<rect x="${from}" y="${top}" width="${to - from}" height="${CELL.height}" fill="${backgroundColor}" shape-rendering="crispEdges"/>`
      if (s.text.trim() === '') return fill
      if (s.text === EDGE) return `${fill}<rect x="${x}" y="${top}" width="${(CELL.width / 4).toFixed(1)}" height="${CELL.height}" fill="${color ?? COLOURS[theme].text}"/>`
      return `${fill}<text xml:space="preserve" x="${x}" y="${top + 14}" textLength="${length}" fill="${color ?? COLOURS[theme].text}"${bold ? ' font-weight="bold"' : ''}>${escape(s.text)}</text>`
    }).join('')
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="DejaVu Sans Mono, Noto Sans CJK JP, sans-serif" font-size="14">`
    + `<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="${GROUND[theme].background}" stroke="${GROUND[theme].border}"/>${lines.join('')}</svg>`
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
  const seen = (focused: string | null) => ({ width: COLUMNS - 4, roomy: true, focused, isTerminal: true })
  const drawn = (screen: PaneScreen): PaneRow[] => {
    const { head, body, foot } = stand(screen, LINES)
    return indent([...head, ...body, ...foot], 2)
  }
  const all = drawn(overview(model, 'all', seen(null)))
  for (const theme of ['dark', 'light'] as const) png(theme, svg(all, theme), join(OUT, `pane-${theme}.png`))

  const target = model.servers.find((s) => s.status === 'unused') ?? model.servers[0]
  if (!target) throw new Error('the made-up report has no servers')
  const prompt = (typed: string): PaneRow[] => [[{ text: '> ', tone: 'quiet' }, { text: `${typed}█` }]]
  const marked = drawn(overview(model, 'all', seen(`drop:${target.key}`)))
  const frames: [PaneRow[], number][] = [
    [prompt(''), 0.6], [prompt('/ari'), 0.2], [prompt('/ariadne'), 0.7],
    [all, 3], [marked, 0.8], [drawn(detail(model, target, seen(null))), 3.5], [drawn(detail(model, target, seen('back'))), 0.7], [all, 1.5],
  ]
  const list = frames.map(([rows, seconds], i) => {
    png(`f${i}`, svg(rows, 'dark'), join(work, `f${i}.png`))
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
