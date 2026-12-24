// Server only: the text of a hotel invoice in whatever form it came — a PDF with text, a scanned PDF, a screenshot
// or photo, a Word or an Excel file. Images and scans are read here by OCR (Tesseract, on this server), so nothing
// but the redacted text lines (lib/invoice-reading.ts) ever goes to the AI: never the picture itself.
import { copyFile, mkdir, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

export type InvoiceSource = 'pdf' | 'ocr' | 'word' | 'excel'

export class InvoiceTextError extends Error {
  constructor(readonly code: 'unsupported' | 'unreadable') {
    super(code)
  }
}

/** Extensions read here, by kind. */
export const INVOICE_EXT = /\.(pdf|png|jpe?g|webp|docx|xlsx)$/i

/** Lines with a price, kept to tell a PDF with text from a scan. */
const PRICE_LINE = /\d[\d .,']*[.,]\d{2}(?!\d)/

/** Scanned pages read at most (a proforma rarely runs longer). */
const MAX_OCR_PAGES = 3

const LANGS = ['spa', 'fra', 'por', 'eng'] as const
const LANG_DIR = path.join('/tmp', 'ocr-lang')

/** Where a language package is installed (resolved like an import, so pnpm's layout is followed). */
function langPackage(l: string) {
  try {
    return path.dirname(createRequire(path.join(process.cwd(), 'package.json')).resolve(`@tesseract.js-data/${l}/package.json`))
  } catch {
    return path.join(process.cwd(), 'node_modules', '@tesseract.js-data', l)
  }
}

/** Tesseract wants all languages in one folder: the packaged files are gathered in /tmp once per instance. */
async function langPath() {
  await mkdir(LANG_DIR, { recursive: true })
  for (const l of LANGS) {
    const to = path.join(LANG_DIR, `${l}.traineddata.gz`)
    try {
      await stat(to)
    } catch {
      await copyFile(path.join(langPackage(l), '4.0.0_best_int', `${l}.traineddata.gz`), to)
    }
  }
  return LANG_DIR
}

async function ocr(images: Uint8Array[]): Promise<string> {
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker([...LANGS], 1, { langPath: await langPath(), cachePath: LANG_DIR, gzip: true })
  try {
    const out: string[] = []
    for (const img of images) out.push((await worker.recognize(Buffer.from(img))).data.text)
    return out.join('\n')
  } finally {
    await worker.terminate()
  }
}

async function pdfText(bytes: Uint8Array): Promise<{ text: string; via: InvoiceSource }> {
  const { extractText, getDocumentProxy, renderPageAsImage } = await import('unpdf')
  const pdf = await getDocumentProxy(new Uint8Array(bytes))
  const text = (await extractText(pdf, { mergePages: true })).text
  if (text.split(/\r?\n/).filter((l) => PRICE_LINE.test(l)).length >= 2) return { text, via: 'pdf' }
  // A scan: its pages are drawn and read by OCR.
  const pages: Uint8Array[] = []
  for (let p = 1; p <= Math.min(pdf.numPages, MAX_OCR_PAGES); p++)
    pages.push(await renderPageAsImage(pdf, p, { canvasImport: () => import('@napi-rs/canvas'), scale: 2 }))
  return { text: await ocr(pages), via: 'ocr' }
}

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unxml = (s: string) =>
  s.replace(/&(amp|lt|gt|quot|apos);|&#(\d+);/g, (_, n: string | undefined, d: string | undefined) => (n ? XML_ENTITIES[n] : String.fromCharCode(Number(d))))

async function wordText(bytes: Uint8Array) {
  const JSZip = (await import('jszip')).default
  const zip = await JSZip.loadAsync(bytes)
  const xml = await zip.file('word/document.xml')?.async('string')
  if (!xml) throw new InvoiceTextError('unreadable')
  // A paragraph or a table row is a line; cells of a row are kept apart.
  return unxml(
    xml
      // Paragraphs inside a table cell stay on the row's line.
      .replace(/<w:tc[ >][\s\S]*?<\/w:tc>/g, (cell) => cell.replace(/<\/w:p>/g, ' '))
      .replace(/<\/w:tc>/g, ' | ')
      .replace(/<\/w:p>|<\/w:tr>|<w:br\/>/g, '\n')
      .replace(/<w:tab\/>/g, ' ')
      .replace(/<[^>]+>/g, ''),
  )
}

async function excelText(bytes: Uint8Array) {
  const ExcelJS = (await import('exceljs')).default
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer)
  const lines: string[] = []
  book.eachSheet((sheet) => {
    sheet.eachRow((row) => {
      const cells: string[] = []
      row.eachCell((cell) => {
        const v = cell.value
        const text =
          v == null
            ? ''
            : typeof v === 'object' && 'result' in v
              ? String(v.result ?? '')
              : v instanceof Date
                ? v.toISOString().slice(0, 10)
                : typeof v === 'object' && 'richText' in v
                  ? v.richText.map((r) => r.text).join('')
                  : typeof v === 'number'
                    ? v.toFixed(2)
                    : String(cell.text ?? v)
        if (text.trim()) cells.push(text.trim())
      })
      if (cells.length) lines.push(cells.join(' | '))
    })
  })
  return lines.join('\n')
}

/** The invoice's text, by its file name's extension. */
export async function invoiceText(bytes: Uint8Array, name: string): Promise<{ text: string; via: InvoiceSource }> {
  const ext = name.toLowerCase().match(INVOICE_EXT)?.[1]
  if (!ext) throw new InvoiceTextError('unsupported')
  try {
    if (ext === 'pdf') return await pdfText(bytes)
    if (ext === 'docx') return { text: await wordText(bytes), via: 'word' }
    if (ext === 'xlsx') return { text: await excelText(bytes), via: 'excel' }
    return { text: await ocr([bytes]), via: 'ocr' }
  } catch (e) {
    if (e instanceof InvoiceTextError) throw e
    throw new InvoiceTextError('unreadable')
  }
}
