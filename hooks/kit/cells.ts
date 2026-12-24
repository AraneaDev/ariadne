// AraneaDev UI kit 0.1.0, a copy from aranea-marketplace/ui-kit. Do not edit it here.
/** Text measured in terminal cells. The brand's marks are two cells wide, so `length` will not do. */

const WIDE: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f], [0x2e80, 0x303e], [0x3041, 0x33ff], [0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xa000, 0xa4cf],
  [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xfe30, 0xfe6f], [0xff00, 0xff60], [0xffe0, 0xffe6],
  [0x1f300, 0x1f64f], [0x1f680, 0x1f6ff], [0x1f900, 0x1f9ff], [0x20000, 0x3fffd],
]

function cellsOf(char: string): number {
  // Nearly everything a tool writes is plain ASCII, and a pane measures it on every draw.
  if (char >= ' ' && char <= '~') return 1
  if (/^[\p{Mn}\p{Me}\p{Cf}\p{Cc}]$/u.test(char)) return 0
  const code = char.codePointAt(0) ?? 0
  return WIDE.some(([from, to]) => code >= from && code <= to) ? 2 : 1
}

/** How many cells a text takes. */
export function cells(text: string): number {
  if (/^[ -~]*$/u.test(text)) return text.length
  let sum = 0
  for (const char of text) sum += cellsOf(char)
  return sum
}

/** Text a tool did not write itself, without what could move the cursor or change colours. A line break or tab becomes a space. */
export function clean(text: string): string {
  return text.replace(/[\t\n\r]+/gu, ' ').replace(/\p{Cc}/gu, '')
}

/** Text cut or padded to exactly `width` cells. A cut shows as `…`. */
export function fit(text: string, width: number): string {
  const size = cells(text)
  if (size <= width) return text + ' '.repeat(width - size)
  const room = width < 2 ? width : width - 1
  let out = ''
  let used = 0
  for (const char of text) {
    const next = cellsOf(char)
    if (used + next > room) break
    out += char
    used += next
  }
  if (width >= 2) {
    out += '…'
    used += 1
  }
  return out + ' '.repeat(width - used)
}

/** Text broken into lines at spaces, none wider than `width`. A word that cannot fit is cut. */
export function wrap(text: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    if (line !== '' && cells(line) + 1 + cells(word) > width) {
      lines.push(line)
      line = word
    } else {
      line = line === '' ? word : `${line} ${word}`
    }
  }
  return [...lines, line].map((l) => fit(l, Math.min(width, cells(l))))
}
