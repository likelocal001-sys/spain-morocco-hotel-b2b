/**
 * Turns one worksheet of an order Excel into a plain model the browser can draw as it looks in Excel:
 * column widths, row heights, merged cells, fonts and colours (rich text runs too), fills, borders,
 * alignment, number formats and pictures. Hidden rows and columns are left out; the print area, when
 * the sheet has one, bounds what is drawn.
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- exceljs objects are loosely typed. */

export interface SheetRun {
  text: string
  style: CssStyle
}

export type CssStyle = Record<string, string | number>

export interface SheetCell {
  key: string
  rowSpan: number
  colSpan: number
  runs: SheetRun[]
  style: CssStyle
}

export interface SheetRow {
  height: number
  cells: SheetCell[]
}

export interface SheetImage {
  src: { data: Uint8Array; type: string }
  left: number
  top: number
  width: number
  height: number
}

export interface SheetModel {
  name: string
  columns: number[]
  rows: SheetRow[]
  images: SheetImage[]
}

/** Office theme colours, in the order cells refer to them (light 1, dark 1, light 2, dark 2, accents, links). */
const DEFAULT_THEME = ['FFFFFF', '000000', 'EEECE1', '1F497D', '4F81BD', 'C0504D', '9BBB59', '8064A2', '4BACC6', 'F79646', '0000FF', '800080']

/** Legacy indexed palette (0–63), plus 64/65 for the system text and window colours. */
const INDEXED = [
  '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF',
  '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF',
  '800000', '008000', '000080', '808000', '800080', '008080', 'C0C0C0', '808080',
  '9999FF', '993366', 'FFFFCC', 'CCFFFF', '660066', 'FF8080', '0066CC', 'CCCCFF',
  '000080', 'FF00FF', 'FFFF00', '00FFFF', '800080', '800000', '008080', '0000FF',
  '00CCFF', 'CCFFFF', 'CCFFCC', 'FFFF99', '99CCFF', 'FF99CC', 'CC99FF', 'FFCC99',
  '3366FF', '33CCCC', '99CC00', 'FFCC00', 'FF9900', 'FF6600', '666699', '969696',
  '003366', '339966', '003300', '333300', '993300', '993366', '333399', '333333',
  '000000', 'FFFFFF',
]

/** Theme colours read from the workbook's theme part, falling back to the default Office theme. */
export function themeColors(themeXml?: string): string[] {
  const scheme = themeXml?.match(/<a:clrScheme[\s\S]*?<\/a:clrScheme>/)?.[0]
  if (!scheme) return DEFAULT_THEME
  const pick = (tag: string, i: number) => {
    const part = scheme.match(new RegExp(`<a:${tag}>([\\s\\S]*?)</a:${tag}>`))?.[1] ?? ''
    return (part.match(/srgbClr val="([0-9A-Fa-f]{6})"/)?.[1] ?? part.match(/lastClr="([0-9A-Fa-f]{6})"/)?.[1] ?? DEFAULT_THEME[i]).toUpperCase()
  }
  return ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].map(pick)
}

function applyTint(hex: string, tint: number) {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  let h = 0
  let s = 0
  let l = (max + min) / 2
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    h /= 6
  }
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint
  const hue = (p: number, q: number, t: number) => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  let out: number[]
  if (s === 0) out = [l, l, l]
  else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s
    const p = 2 * l - q
    out = [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)]
  }
  return out.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('').toUpperCase()
}

/** CSS colour of an exceljs colour ({argb} | {theme, tint} | {indexed}), or undefined when it has none. */
export function cssColor(color: any, theme: string[]): string | undefined {
  if (!color) return undefined
  let hex: string | undefined
  if (typeof color.argb === 'string' && /^[0-9A-Fa-f]{8}$/.test(color.argb)) hex = color.argb.slice(2)
  else if (typeof color.theme === 'number') hex = theme[color.theme]
  else if (typeof color.indexed === 'number') hex = INDEXED[color.indexed]
  if (!hex) return undefined
  if (typeof color.tint === 'number' && color.tint) hex = applyTint(hex, color.tint)
  return `#${hex.toUpperCase()}`
}

const pt = (n: number) => Math.round((n * 96) / 72 * 10) / 10

function fontStyle(font: any, theme: string[]): CssStyle {
  const out: CssStyle = {}
  if (!font) return out
  if (font.bold) out.fontWeight = 700
  if (font.italic) out.fontStyle = 'italic'
  const lines = [font.underline && 'underline', font.strike && 'line-through'].filter(Boolean)
  if (lines.length) out.textDecoration = lines.join(' ')
  if (typeof font.size === 'number') out.fontSize = `${pt(font.size)}px`
  const color = cssColor(font.color, theme)
  if (color) out.color = color
  if (font.vertAlign === 'superscript') out.verticalAlign = 'super'
  if (font.vertAlign === 'subscript') out.verticalAlign = 'sub'
  return out
}

const BORDER: Record<string, string> = {
  thin: '1px solid',
  hair: '1px solid',
  dotted: '1px dotted',
  dashed: '1px dashed',
  dashDot: '1px dashed',
  dashDotDot: '1px dashed',
  medium: '2px solid',
  mediumDashed: '2px dashed',
  mediumDashDot: '2px dashed',
  mediumDashDotDot: '2px dashed',
  slantDashDot: '2px dashed',
  thick: '3px solid',
  double: '3px double',
}

function borderCss(side: any, theme: string[]): string | undefined {
  if (!side?.style || !BORDER[side.style]) return undefined
  return `${BORDER[side.style]} ${cssColor(side.color, theme) ?? '#000000'}`
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** A date written with an Excel number format (the common date and time codes). */
export function formatDate(d: Date, numFmt = ''): string {
  const y = d.getUTCFullYear()
  const mo = d.getUTCMonth()
  const day = d.getUTCDate()
  const wd = d.getUTCDay()
  const hh = d.getUTCHours()
  const mm = d.getUTCMinutes()
  // [$-F800] is Windows' long date format; [$-F400] its time format.
  if (/\[\$-F800\]/i.test(numFmt)) return `${DAYS[wd]}, ${MONTHS[mo]} ${day}, ${y}`
  if (/\[\$-F400\]/i.test(numFmt)) return `${hh}:${String(mm).padStart(2, '0')}`
  const fmt = numFmt.replace(/\[[^\]]*\]/g, '').split(';')[0]
  if (!fmt || fmt === 'General' || !/[ymdhs]/i.test(fmt.replace(/"[^"]*"/g, ''))) {
    return `${y}-${String(mo + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }
  const pad = (n: number) => String(n).padStart(2, '0')
  let out = ''
  let prevHour = false
  const tokens = fmt.match(/"[^"]*"|\\.|yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s|AM\/PM|./gi) ?? []
  for (const tok of tokens) {
    const low = tok.toLowerCase()
    if (tok.startsWith('"')) out += tok.slice(1, -1)
    else if (tok.startsWith('\\')) out += tok.slice(1)
    else if (low === 'yyyy') out += y
    else if (low === 'yy') out += pad(y % 100)
    else if (low === 'mmmm') out += MONTHS[mo]
    else if (low === 'mmm') out += MONTHS[mo].slice(0, 3)
    else if (low === 'mm') out += prevHour ? pad(mm) : pad(mo + 1)
    else if (low === 'm') out += prevHour ? String(mm) : String(mo + 1)
    else if (low === 'dddd') out += DAYS[wd]
    else if (low === 'ddd') out += DAYS[wd].slice(0, 3)
    else if (low === 'dd') out += pad(day)
    else if (low === 'd') out += String(day)
    else if (low === 'hh') out += pad(hh)
    else if (low === 'h') out += String(hh)
    else if (low === 'ss') out += pad(d.getUTCSeconds())
    else if (low === 's') out += String(d.getUTCSeconds())
    else if (low === 'am/pm') out += hh < 12 ? 'AM' : 'PM'
    else out += tok
    if (/^h/i.test(tok)) prevHour = true
    else if (/^[yd]/i.test(tok)) prevHour = false
  }
  return out
}

function formatNumber(n: number, numFmt = ''): string {
  const fmt = numFmt.replace(/\[[^\]]*\]/g, '').split(';')[0]
  if (!fmt || fmt === 'General' || fmt === '@') return String(n)
  const percent = fmt.includes('%')
  const value = percent ? n * 100 : n
  const decimals = fmt.match(/\.(0+)/)?.[1].length ?? 0
  let body = value.toFixed(decimals)
  if (fmt.includes(',')) {
    const [int, dec] = body.split('.')
    body = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (dec ? `.${dec}` : '')
  }
  const literal = (part: string) => part.replace(/"([^"]*)"/g, '$1').replace(/\\(.)/g, '$1').replace(/[#0,.%?]/g, '')
  const [before, after] = fmt.split(/[#0][#0,.]*%?/)
  return `${literal(before ?? '')}${body}${percent ? '%' : ''}${literal(after ?? '')}`
}

/** Text of a value as Excel shows it with the cell's number format. */
export function displayValue(value: any, numFmt?: string): string {
  if (value == null) return ''
  if (value instanceof Date) return formatDate(value, numFmt)
  if (typeof value === 'number') return formatNumber(value, numFmt)
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  const text = String(value)
  // Text formats such as "TON" @ wrap the text with fixed words.
  const textFmt = numFmt?.split(';')[3] ?? numFmt
  if (textFmt && textFmt.includes('@')) return textFmt.replace(/"([^"]*)"/g, '$1').replace(/\\(.)/g, '$1').replace('@', text)
  return text
}

function cellRuns(cell: any, theme: string[]): SheetRun[] {
  let v = cell.value
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if (Array.isArray(v.richText)) {
      return v.richText.map((part: any) => ({ text: String(part.text ?? ''), style: part.font ? fontStyle(part.font, theme) : {} }))
    }
    if ('result' in v) v = v.result
    else if ('text' in v) v = typeof v.text === 'object' && Array.isArray(v.text?.richText) ? v.text.richText.map((p: any) => p.text).join('') : v.text
    else if ('error' in v) v = v.error
    else v = null
  }
  const text = displayValue(v, cell.numFmt)
  return text ? [{ text, style: {} }] : []
}

function parseRange(range: string) {
  const m = range.replace(/\$/g, '').match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/i)
  if (!m) return undefined
  const col = (s: string) => [...s.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0)
  return { top: Number(m[2]), left: col(m[1]), bottom: Number(m[4] ?? m[2]), right: col(m[3] ?? m[1]) }
}

const colPx = (chars: number) => Math.round(chars * 7 + 5)

/** Builds the model of a worksheet (an exceljs Worksheet). */
export function sheetModel(ws: any, theme: string[] = DEFAULT_THEME, images: { data: Uint8Array; type: string }[] = []): SheetModel {
  const merges = ((ws.model?.merges ?? []) as string[]).map(parseRange).filter((m): m is NonNullable<typeof m> => Boolean(m))
  // The drawn area: the print area when set, otherwise every row and column in use.
  const printArea = typeof ws.pageSetup?.printArea === 'string' ? parseRange(ws.pageSetup.printArea.split(',')[0].replace(/^.*!/, '')) : undefined
  let lastRow = printArea?.bottom ?? 0
  let lastCol = printArea?.right ?? 0
  if (!printArea) {
    for (let r = 1; r <= ws.rowCount; r++) {
      ws.getRow(r).eachCell({ includeEmpty: false }, (cell: any, c: number) => {
        if (cell.value != null && cell.value !== '') {
          lastRow = Math.max(lastRow, r)
          lastCol = Math.max(lastCol, c)
        }
      })
    }
    for (const m of merges) {
      if (m.top <= lastRow) lastRow = Math.max(lastRow, m.bottom)
      if (m.left <= lastCol) lastCol = Math.max(lastCol, m.right)
    }
  }
  const firstRow = printArea?.top ?? 1
  const firstCol = printArea?.left ?? 1

  const defaultWidth = ws.properties?.defaultColWidth ?? 8.43
  const defaultHeight = ws.properties?.defaultRowHeight ?? 15
  const colVisible = (c: number) => !ws.getColumn(c).hidden
  const rowVisible = (r: number) => !ws.getRow(r).hidden
  const visibleCols = Array.from({ length: Math.max(0, lastCol - firstCol + 1) }, (_, i) => firstCol + i).filter(colVisible)
  const visibleRows = Array.from({ length: Math.max(0, lastRow - firstRow + 1) }, (_, i) => firstRow + i).filter(rowVisible)
  const colWidth = (c: number) => colPx(ws.getColumn(c).width ?? defaultWidth)
  const rowHeight = (r: number) => pt(ws.getRow(r).height ?? defaultHeight)

  const masterOf = new Map<string, { rowSpan: number; colSpan: number; right: number; bottom: number }>()
  const covered = new Set<string>()
  for (const m of merges) {
    if (m.bottom < firstRow || m.top > lastRow || m.right < firstCol || m.left > lastCol) continue
    const rows = visibleRows.filter((r) => r >= m.top && r <= m.bottom)
    const cols = visibleCols.filter((c) => c >= m.left && c <= m.right)
    if (!rows.length || !cols.length) continue
    masterOf.set(`${rows[0]}:${cols[0]}`, { rowSpan: rows.length, colSpan: cols.length, right: cols.at(-1)!, bottom: rows.at(-1)! })
    for (const r of rows) for (const c of cols) if (r !== rows[0] || c !== cols[0]) covered.add(`${r}:${c}`)
  }

  // Each shared edge is decided once from both sides, so neighbours never draw it differently.
  const sideOf = (r: number, c: number, side: 'top' | 'bottom' | 'left' | 'right') => borderCss(ws.getCell(r, c).border?.[side], theme)
  const edge = {
    top: (r: number, c: number) => sideOf(r, c, 'top') ?? (r > firstRow ? sideOf(r - 1, c, 'bottom') : undefined),
    bottom: (r: number, c: number) => sideOf(r, c, 'bottom') ?? (r < lastRow ? sideOf(r + 1, c, 'top') : undefined),
    left: (r: number, c: number) => sideOf(r, c, 'left') ?? (c > firstCol ? sideOf(r, c - 1, 'right') : undefined),
    right: (r: number, c: number) => sideOf(r, c, 'right') ?? (c < lastCol ? sideOf(r, c + 1, 'left') : undefined),
  }

  const rows: SheetRow[] = visibleRows.map((r) => {
    const cells: SheetCell[] = []
    for (const c of visibleCols) {
      const key = `${r}:${c}`
      if (covered.has(key)) continue
      const merge = masterOf.get(key)
      const cell = ws.getCell(r, c)
      const style: CssStyle = { ...fontStyle(cell.font, theme) }
      const fill = cell.fill
      if (fill?.type === 'pattern' && fill.pattern && fill.pattern !== 'none') {
        const bg = cssColor(fill.fgColor, theme) ?? cssColor(fill.bgColor, theme)
        if (bg) style.backgroundColor = bg
      } else if (fill?.type === 'gradient' && fill.stops?.length) {
        const bg = cssColor(fill.stops[0].color, theme)
        if (bg) style.backgroundColor = bg
      }
      const al = cell.alignment ?? {}
      const value = cell.value
      const numeric = typeof value === 'number' || value instanceof Date || (value && typeof value === 'object' && (typeof value.result === 'number' || value.result instanceof Date))
      const horizontal = al.horizontal && al.horizontal !== 'general' ? al.horizontal : numeric ? 'right' : 'left'
      style.textAlign = horizontal === 'centerContinuous' || horizontal === 'distributed' ? 'center' : horizontal === 'fill' || horizontal === 'justify' ? 'left' : horizontal
      style.verticalAlign = al.vertical === 'top' ? 'top' : al.vertical === 'middle' || al.vertical === 'center' ? 'middle' : 'bottom'
      style.whiteSpace = al.wrapText ? 'pre-wrap' : 'pre'
      if (al.indent) style.paddingLeft = `${al.indent * 9 + 2}px`
      const bottomRow = merge?.bottom ?? r
      const rightCol = merge?.right ?? c
      const top = edge.top(r, c)
      const bottom = edge.bottom(bottomRow, c)
      const left = edge.left(r, c)
      const right = edge.right(r, rightCol)
      if (top) style.borderTop = top
      if (bottom) style.borderBottom = bottom
      if (left) style.borderLeft = left
      if (right) style.borderRight = right
      cells.push({ key, rowSpan: merge?.rowSpan ?? 1, colSpan: merge?.colSpan ?? 1, runs: cellRuns(cell, theme), style })
    }
    return { height: rowHeight(r), cells }
  })

  // Pictures (e.g. the agency logo), placed by their anchor cells.
  const colLeft = (col0: number) => visibleCols.filter((c) => c < col0 + 1).reduce((s, c) => s + colWidth(c), 0)
  const rowTop = (row0: number) => visibleRows.filter((r) => r < row0 + 1).reduce((s, r) => s + rowHeight(r), 0)
  const emu = (n?: number) => (n ?? 0) / 9525
  const placed: SheetImage[] = []
  for (const im of (ws.getImages?.() ?? []) as any[]) {
    const src = images[Number(im.imageId)]
    const tl = im.range?.tl
    if (!src || !tl) continue
    const left = colLeft(tl.nativeCol ?? Math.floor(tl.col ?? 0)) + emu(tl.nativeColOff)
    const top = rowTop(tl.nativeRow ?? Math.floor(tl.row ?? 0)) + emu(tl.nativeRowOff)
    const br = im.range?.br
    const ext = im.range?.ext
    const width = br ? colLeft(br.nativeCol ?? Math.floor(br.col)) + emu(br.nativeColOff) - left : ext ? ext.width : 0
    const height = br ? rowTop(br.nativeRow ?? Math.floor(br.row)) + emu(br.nativeRowOff) - top : ext ? ext.height : 0
    if (width > 0 && height > 0) placed.push({ src, left, top, width, height })
  }

  return { name: ws.name, columns: visibleCols.map(colWidth), rows, images: placed }
}

/** Reads a workbook and builds the model of one of its sheets (by name, else the first visible one). */
export async function loadSheetModel(data: ArrayBuffer, sheetName?: string): Promise<{ model: SheetModel; sheets: string[] }> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(data)
  const visible = wb.worksheets.filter((ws) => ws && (!ws.state || ws.state === 'visible'))
  const ws = visible.find((s) => s.name === sheetName) ?? visible[0]
  if (!ws) throw new Error('empty workbook')
  const anyWb = wb as any
  const theme = themeColors(anyWb._themes?.theme1)
  const media: { data: Uint8Array; type: string }[] = []
  for (const im of ws.getImages()) {
    const id = Number(im.imageId)
    const m = wb.getImage(id) as { buffer?: ArrayBuffer | Uint8Array; extension?: string } | undefined
    if (!m?.buffer) continue
    media[id] = {
      data: m.buffer instanceof Uint8Array ? m.buffer : new Uint8Array(m.buffer),
      type: m.extension === 'jpg' || m.extension === 'jpeg' ? 'image/jpeg' : `image/${m.extension ?? 'png'}`,
    }
  }
  return { model: sheetModel(ws, theme, media), sheets: visible.map((s) => s.name) }
}
