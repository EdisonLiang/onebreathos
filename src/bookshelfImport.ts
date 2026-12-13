import { App, Modal, Notice, TFile } from 'obsidian'
import { onAsync } from './async'
import { extractEpubCoverToVault } from './bookshelfCover'
import { FO_SCHEMA } from './types'
import { FOLDERS, newId, sanitizeFileName } from './paths'
import { licenseGate } from './license'
import { t } from './i18n'

/** Formats mirrored from reference shelf import, plus PDF. */
export const SHELF_IMPORT_EXTENSIONS = [
  'epub',
  'txt',
  'md',
  'markdown',
  'mobi',
  'azw',
  'azw3',
  'prc',
  'pdb',
  'fb2',
  'fbz',
  'zip',
  'docx',
  'html',
  'htm',
  'xhtml',
  'pdf',
] as const

export const SHELF_IMPORT_ACCEPT = SHELF_IMPORT_EXTENSIONS.map(
  (e) => `.${e}`,
).join(',')

const ORIGINALS = `${FOLDERS.bookshelf}/原件`
const MAX_BYTES = 256 * 1024 * 1024
const MAX_BODY_CHARS = 200_000

export type ShelfImportRow = {
  name: string
  size: number
  status: '等待' | '读取中' | '保存中' | '已导入' | '失败'
  detail: string
  notePath?: string
  file?: File
}

function yamlEscape(value: string): string {
  if (/[:#{}[\],&*?|>!%@`'"\\]/.test(value) || /^\s|\s$/.test(value)) {
    return JSON.stringify(value)
  }
  return value
}

async function ensureFolder(app: App, path: string): Promise<void> {
  const parts = path.split('/')
  let cur = ''
  for (const part of parts) {
    cur = cur ? `${cur}/${part}` : part
    if (!app.vault.getAbstractFileByPath(cur)) {
      await app.vault.createFolder(cur)
    }
  }
}

function extOf(name: string): string {
  const m = /\.([^.]+)$/.exec(name)
  return (m?.[1] || '').toLowerCase()
}

function titleFromName(name: string): string {
  return sanitizeFileName(name.replace(/\.[^.]+$/, '') || name) || '未命名'
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/h[1-6]>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  } catch {
    let s = ''
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
    return s
  }
}

function getNodeRequire(): ((id: string) => unknown) | null {
  try {
    const w = window as unknown as { require?: (id: string) => unknown }
    return typeof w.require === 'function' ? w.require : null
  } catch {
    return null
  }
}

type ZipEntry = { name: string; data: Uint8Array }

/** Minimal ZIP reader (stored + deflate) for EPUB / DOCX. */
async function readZipEntries(buf: ArrayBuffer): Promise<ZipEntry[]> {
  const bytes = new Uint8Array(buf)
  const view = new DataView(buf)
  const entries: ZipEntry[] = []
  let offset = 0
  const req = getNodeRequire()
  let inflateRaw: ((data: Uint8Array) => Uint8Array) | null = null
  if (req) {
    try {
      const zlib = req('zlib') as {
        inflateRawSync: (data: Buffer) => Buffer
      }
      inflateRaw = (data) => {
        const BufferCtor = (req('buffer') as { Buffer: typeof Buffer }).Buffer
        return new Uint8Array(zlib.inflateRawSync(BufferCtor.from(data)))
      }
    } catch {
      inflateRaw = null
    }
  }

  while (offset + 30 <= bytes.length) {
    const sig = view.getUint32(offset, true)
    if (sig !== 0x04034b50) break
    const method = view.getUint16(offset + 8, true)
    const compSize = view.getUint32(offset + 18, true)
    const nameLen = view.getUint16(offset + 26, true)
    const extraLen = view.getUint16(offset + 28, true)
    const nameStart = offset + 30
    const name = decodeUtf8(bytes.subarray(nameStart, nameStart + nameLen))
    const dataStart = nameStart + nameLen + extraLen
    const compressed = bytes.subarray(dataStart, dataStart + compSize)
    let data: Uint8Array
    if (method === 0) {
      data = compressed
    } else if (method === 8 && inflateRaw) {
      try {
        data = inflateRaw(compressed)
      } catch {
        data = new Uint8Array(0)
      }
    } else {
      data = new Uint8Array(0)
    }
    if (name && !name.endsWith('/')) entries.push({ name, data })
    offset = dataStart + compSize
  }
  return entries
}

async function extractDocxText(buf: ArrayBuffer): Promise<string> {
  const entries = await readZipEntries(buf)
  const doc = entries.find((e) => e.name === 'word/activeDocument.xml')
  if (!doc) return ''
  return stripHtml(decodeUtf8(doc.data).replace(/<\/w:p>/g, '\n'))
}

async function extractEpubText(buf: ArrayBuffer): Promise<string> {
  const entries = await readZipEntries(buf)
  const byName = new Map(entries.map((e) => [e.name, e]))
  const container = byName.get('META-INF/container.xml')
  if (!container) {
    return entries
      .filter((e) => /\.(xhtml|html|htm|xml)$/i.test(e.name))
      .slice(0, 40)
      .map((e) => stripHtml(decodeUtf8(e.data)))
      .filter(Boolean)
      .join('\n\n')
  }
  const xml = decodeUtf8(container.data)
  const rootMatch =
    /full-path\s*=\s*["']([^"']+)["']/i.exec(xml) ||
    /full-path\s*=\s*([^\s>]+)/i.exec(xml)
  const opfPath = rootMatch?.[1]?.replace(/^\.\//, '') || ''
  const opf = byName.get(opfPath)
  if (!opf) return ''
  const opfDir = opfPath.includes('/')
    ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1)
    : ''
  const opfXml = decodeUtf8(opf.data)
  const hrefs: string[] = []
  const itemRe =
    /<item[^>]+href\s*=\s*["']([^"']+)["'][^>]*(?:media-type\s*=\s*["'][^"']*html[^"']*["'])?/gi
  let m: RegExpExecArray | null
  while ((m = itemRe.exec(opfXml))) {
    const href = m[1]
    if (/\.(xhtml|html|htm)$/i.test(href) || /html/i.test(m[0])) {
      hrefs.push(opfDir + href.replace(/^\.\//, ''))
    }
  }
  const unique = [...new Set(hrefs)].slice(0, 80)
  const parts: string[] = []
  for (const href of unique) {
    const entry =
      byName.get(href) ||
      byName.get(decodeURIComponent(href)) ||
      [...byName.entries()].find(([n]) => n.endsWith('/' + href.split('/').pop()!))?.[1]
    if (!entry) continue
    const text = stripHtml(decodeUtf8(entry.data))
    if (text) parts.push(text)
  }
  return parts.join('\n\n')
}

/** Best-effort PDF text: literal strings + FlateDecode streams when zlib is available. */
/** bytes → latin1 字符串（1 字节 1 字符，偏移量与字节一一对应）。 */
function toLatin1(bytes: Uint8Array): string {
  const chunk = 0x4000
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(i + chunk, bytes.length))
    let s = ''
    for (let j = 0; j < slice.length; j++) s += String.fromCharCode(slice[j])
    parts.push(s)
  }
  return parts.join('')
}

/** 解 PDF 字面量的反斜杠转义。 */
function decodePdfLiteral(s: string): string {
  let out = ''
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c !== '\\') {
      out += c
      continue
    }
    const n = s[++i]
    if (n === undefined) break
    switch (n) {
      case 'n': out += '\n'; break
      case 'r': out += '\r'; break
      case 't': out += '\t'; break
      case 'b': out += '\b'; break
      case 'f': out += '\f'; break
      case '(': out += '('; break
      case ')': out += ')'; break
      case '\\': out += '\\'; break
      case '\n': break
      default: {
        if (n >= '0' && n <= '7') {
          let oct = n
          while (oct.length < 3) {
            const d = s[i + 1]
            if (d === undefined || d < '0' || d > '7') break
            oct += d
            i++
          }
          out += String.fromCharCode(parseInt(oct, 8))
        } else {
          out += n
        }
      }
    }
  }
  return out
}

/** PDF 文本串可能是 PDFDocEncoding，也可能是 UTF-16BE（带 BOM）。 */
function decodePdfString(s: string): string {
  if (s.length >= 2 && s.charCodeAt(0) === 0xfe && s.charCodeAt(1) === 0xff) {
    let out = ''
    for (let i = 2; i + 1 < s.length; i += 2) {
      const code = (s.charCodeAt(i) << 8) | s.charCodeAt(i + 1)
      if (code === 0) continue
      out += String.fromCharCode(code)
    }
    return out
  }
  return s
}

/** 这段字面量像不像人话 —— CID 字体的字面量是二进制字形号，不是文字。 */
function looksTextual(s: string): boolean {
  if (!s.length) return false
  let good = 0
  for (const ch of s) {
    const c = ch.codePointAt(0)!
    if (
      (c >= 0x20 && c <= 0x7e) ||
      c === 0x0a ||
      c === 0x09 ||
      (c >= 0x4e00 && c <= 0x9fff) ||
      (c >= 0x3000 && c <= 0x303f) ||
      (c >= 0xff00 && c <= 0xffef)
    ) {
      good++
    }
  }
  return good / s.length >= 0.8
}

/**
 * 从 content stream 里抠出显示出来的文字。
 *
 * 只在 BT..ET 文本块里取字符串；块外的（注释、元数据）不要。
 * 十六进制串只在能解出可打印字符时收 —— 否则就是 CID 字形号。
 */
function textFromContentStream(content: string): string {
  const out: string[] = []
  const btRe = /BT([\s\S]*?)ET/g
  let m: RegExpExecArray | null
  while ((m = btRe.exec(content))) {
    const block = m[1]
    const tokRe =
      /\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]*>|\bTJ\b|\bTj\b|\bTd\b|\bTD\b|\bT\*/g
    let t: RegExpExecArray | null
    let pending: string[] = []
    while ((t = tokRe.exec(block))) {
      const tok = t[0]
      if (tok.startsWith('(')) {
        const s = decodePdfString(decodePdfLiteral(tok.slice(1, -1)))
        if (looksTextual(s)) pending.push(s)
      } else if (tok.startsWith('<')) {
        const hex = tok.slice(1, -1).replace(/\s+/g, '')
        if (hex.length % 2 === 0 && hex.length >= 4) {
          let s = ''
          let ok = true
          for (let i = 0; i < hex.length; i += 2) {
            const code = parseInt(hex.slice(i, i + 2), 16)
            if (code === 0) {
              ok = false
              break
            }
            s += String.fromCharCode(code)
          }
          if (ok && looksTextual(s)) pending.push(s)
        }
      } else if (tok === 'Td' || tok === 'TD' || tok === 'T*') {
        if (pending.length) {
          out.push(pending.join(''))
          pending = []
          out.push('\n')
        }
      }
    }
    if (pending.length) out.push(pending.join(''))
    out.push('\n')
  }
  return out.join('')
}

/**
 * PDF 文本抽取。
 *
 * 只解 content stream、只取文本显示算子里的字符串 —— 早期版本在整份文件的
 * latin1 串上扫 `(...)` 字面量，真实 PDF 抽出来 60% 是二进制垃圾。
 * 现在只解 FlateDecode/未压缩的内容流，并对 CID 字体的二进制字面量做可读性过滤。
 *
 * 导出以便离线测试（scripts/verify-pdf-extract.mjs）。
 */
export function extractPdfText(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  const raw = toLatin1(bytes)
  const texts: string[] = []

  // 1) Info 字典里的元数据（不压缩，直接可读；可能是 UTF-16BE）
  for (const key of ['Title', 'Author', 'Subject', 'Keywords']) {
    const re = new RegExp(`/${key}\\s*\\((?:\\\\.|[^\\\\()])*\\)`)
    const hit = re.exec(raw)
    if (!hit) continue
    const lit = hit[0].slice(hit[0].indexOf('(') + 1, hit[0].lastIndexOf(')'))
    const val = decodePdfString(decodePdfLiteral(lit)).trim()
    if (val) texts.push(`${key}: ${val}`)
  }

  // 2) content stream：按 obj 边界切；FlateDecode 就解，没滤镜就用原文
  const req = getNodeRequire()
  let inflate: ((data: Uint8Array) => Uint8Array) | null = null
  if (req) {
    try {
      const zlib = req('zlib') as {
        inflateSync: (data: Buffer) => Buffer
        inflateRawSync: (data: Buffer) => Buffer
      }
      const BufferCtor = (req('buffer') as { Buffer: typeof Buffer }).Buffer
      inflate = (data) => {
        const b = BufferCtor.from(data)
        try {
          return new Uint8Array(zlib.inflateSync(b))
        } catch {
          return new Uint8Array(zlib.inflateRawSync(b))
        }
      }
    } catch {
      inflate = null
    }
  }

  const streamRe = /(\d+)\s+(\d+)\s+obj([\s\S]{0,800}?)stream\r?\n/g
  let sm: RegExpExecArray | null
  while ((sm = streamRe.exec(raw))) {
    const dict = sm[3]
    const start = sm.index + sm[0].length
    const endIdx = raw.indexOf('endstream', start)
    if (endIdx < 0) continue
    let content: string
    if (/FlateDecode/.test(dict)) {
      if (!inflate) continue
      try {
        content = toLatin1(inflate(bytes.subarray(start, endIdx)))
      } catch {
        continue
      }
    } else if (/\/Filter/.test(dict)) {
      continue // 图像 / CCITT 等其它滤镜，不是文本流
    } else {
      content = raw.slice(start, endIdx)
    }
    // 解出来得像内容流才收：要有真正的文本块 + 文本算子
    if (!/BT[\s\S]{0,200000}?ET/.test(content)) continue
    if (!/\bT[jJ]\b/.test(content)) continue
    const t = textFromContentStream(content)
    if (t.trim()) texts.push(t)
  }

  return texts
    .join('\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

async function extractText(
  name: string,
  buf: ArrayBuffer,
): Promise<{ text: string; format: string; extracted: boolean }> {
  const format = extOf(name) || 'bin'
  if (['txt', 'md', 'markdown'].includes(format)) {
    return { text: decodeUtf8(new Uint8Array(buf)), format, extracted: true }
  }
  if (['html', 'htm', 'xhtml'].includes(format)) {
    return {
      text: stripHtml(decodeUtf8(new Uint8Array(buf))),
      format,
      extracted: true,
    }
  }
  if (format === 'docx') {
    const text = await extractDocxText(buf)
    return { text, format, extracted: !!text }
  }
  if (format === 'epub') {
    const text = await extractEpubText(buf)
    return { text, format, extracted: !!text }
  }
  if (format === 'pdf') {
    const text = extractPdfText(buf)
    return { text, format, extracted: text.length > 40 }
  }
  if (format === 'fb2') {
    const text = stripHtml(decodeUtf8(new Uint8Array(buf)))
    return { text, format, extracted: !!text }
  }
  // mobi/azw/zip/etc — binary shelf entry only
  return { text: '', format, extracted: false }
}

async function uniqueNotePath(app: App, title: string): Promise<string> {
  let base = `${FOLDERS.bookshelf}/${sanitizeFileName(title)}.md`
  if (!app.vault.getAbstractFileByPath(base)) return base
  for (let i = 2; i < 200; i++) {
    const p = `${FOLDERS.bookshelf}/${sanitizeFileName(title)}-${i}.md`
    if (!app.vault.getAbstractFileByPath(p)) return p
  }
  return `${FOLDERS.bookshelf}/${sanitizeFileName(title)}-${newId('book')}.md`
}

async function uniqueBinaryPath(
  app: App,
  title: string,
  format: string,
): Promise<string> {
  await ensureFolder(app, ORIGINALS)
  let base = `${ORIGINALS}/${sanitizeFileName(title)}.${format}`
  if (!app.vault.getAbstractFileByPath(base)) return base
  for (let i = 2; i < 200; i++) {
    const p = `${ORIGINALS}/${sanitizeFileName(title)}-${i}.${format}`
    if (!app.vault.getAbstractFileByPath(p)) return p
  }
  return `${ORIGINALS}/${sanitizeFileName(title)}-${newId('src')}.${format}`
}

export async function importShelfFile(
  app: App,
  file: File,
  onStatus?: (status: ShelfImportRow['status']) => void,
): Promise<{ notePath: string; title: string; format: string } | null> {
  if (!licenseGate('importShelf')) return null
  if (file.size > MAX_BYTES) throw new Error('文件超过 256 MB 上限')
  const format = extOf(file.name)
  if (!SHELF_IMPORT_EXTENSIONS.includes(format as (typeof SHELF_IMPORT_EXTENSIONS)[number])) {
    throw new Error(`不支持的格式：.${format || '?'}`)
  }
  onStatus?.('读取中')
  const buf = await file.arrayBuffer()
  const title = titleFromName(file.name)
  const { text, extracted } = await extractText(file.name, buf)

  onStatus?.('保存中')
  await ensureFolder(app, FOLDERS.bookshelf)
  const binaryPath = await uniqueBinaryPath(app, title, format || 'bin')
  await app.vault.createBinary(binaryPath, buf)

  let body = text.slice(0, MAX_BODY_CHARS).trim()
  if (!body) {
    body = extracted
      ? '_未能抽出可读正文；原件已存入书架。_'
      : `_原件已存入书架（.${format}）。可在 Obsidian 中打开附件阅读。_`
  }
  const notePath = await uniqueNotePath(app, title)
  let coverPath: string | null = null
  if (format === 'epub') {
    try {
      coverPath = await extractEpubCoverToVault(app, binaryPath, title)
    } catch {
      coverPath = null
    }
  }
  const md = [
    '---',
    `fo_schema: ${FO_SCHEMA}`,
    'fo_type: bookshelf',
    `title: ${yamlEscape(title)}`,
    `source_format: ${format}`,
    `source_file: ${yamlEscape(binaryPath)}`,
    coverPath ? `cover_file: ${yamlEscape(coverPath)}` : null,
    `imported_at: ${new Date().toISOString()}`,
    'fo_annotations: []',
    'tags:',
    '  - fo/bookshelf',
    '---',
    '',
    `# ${title}`,
    '',
    `> 原件：[[${binaryPath}]] · 格式 \`${format}\``,
    '',
    body,
    '',
  ]
    .filter((line) => line !== null)
    .join('\n')
  await app.vault.create(notePath, md)
  return { notePath, title, format }
}

export class BookshelfImportModal extends Modal {
  private rows: ShelfImportRow[] = []
  private running = false
  private onDone: (() => void) | null

  constructor(app: App, onDone?: () => void) {
    super(app)
    this.onDone = onDone ?? null
  }

  onOpen() {
    this.modalEl.addClass('fo-shelf-import-modal')
    this.setTitle(t('bookshelf.importTitle'))
    this.render()
  }

  private async choose() {
    if (this.running) return
    const input = createEl('input')
    input.type = 'file'
    input.accept = SHELF_IMPORT_ACCEPT
    input.multiple = true
    input.hidden = true
    activeDocument.body.appendChild(input)
    const files = await new Promise<FileList | null>((resolve) => {
      input.onchange = () => resolve(input.files)
      input.oncancel = () => resolve(null)
      input.click()
    })
    input.remove()
    if (!files?.length) return
    this.rows = Array.from(files).map((file) => ({
      name: file.name,
      size: file.size,
      status: '等待',
      detail: '',
      file,
    }))
    this.render()
  }

  private sizeLabel(n: number): string {
    if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`
    return `${Math.max(1, Math.ceil(n / 1024))} KB`
  }

  private summary(): string {
    const c = (s: ShelfImportRow['status']) =>
      this.rows.filter((r) => r.status === s).length
    return t('bookshelf.importSummary', {
      ok: String(c('已导入')),
      fail: String(c('失败')),
    })
  }

  private async run() {
    if (this.running) return
    if (!this.rows.some((r) => r.status === '等待' && r.file)) {
      new Notice(t('bookshelf.importPickFirst'))
      return
    }
    this.running = true
    this.render()
    for (const row of this.rows) {
      if (row.status !== '等待' || !row.file) continue
      try {
        row.status = '读取中'
        this.render()
        const result = await importShelfFile(this.app, row.file, (st) => {
          row.status = st
          this.render()
        })
        if (!result) {
          // 未授权 —— 闸门已经提示过了，这里标成失败并说明原因。
          row.status = '失败'
          row.detail = '需要激活授权'
          row.file = undefined
          return
        }
        row.status = '已导入'
        row.detail = result.notePath
        row.notePath = result.notePath
        row.file = undefined
      } catch (e) {
        row.status = '失败'
        row.detail = e instanceof Error ? e.message : String(e)
        row.file = undefined
      }
      this.render()
    }
    this.running = false
    this.render()
    new Notice(this.summary(), 8000)
  }

  onClose() {
    this.contentEl.empty()
    if (this.rows.some((r) => r.status === '已导入')) this.onDone?.()
  }

  private render() {
    const { contentEl } = this
    contentEl.empty()
    contentEl.addClass('fo-shelf-import')

    const tools = contentEl.createDiv({ cls: 'fo-shelf-import-tools' })
    tools
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: t('bookshelf.importChoose'),
        attr: { type: 'button', disabled: this.running ? 'true' : null },
      })
      .addEventListener('click', () => void this.choose())
    tools
      .createEl('button', {
        cls: 'fo-btn fo-btn-primary',
        text: this.running
          ? t('bookshelf.importRunning')
          : t('bookshelf.importStart'),
        attr: {
          type: 'button',
          disabled:
            this.running || !this.rows.some((r) => r.status === '等待')
              ? 'true'
              : null,
        },
      })
      .addEventListener('click', () => void this.run())

    contentEl.createEl('p', {
      cls: 'fo-muted fo-shelf-import-hint',
      text: t('bookshelf.importHint'),
    })

    if (!this.rows.length) {
      const empty = contentEl.createDiv({ cls: 'fo-shelf-import-empty' })
      empty.createEl('h3', { text: t('bookshelf.importEmptyTitle') })
      empty.createEl('p', {
        cls: 'fo-muted',
        text: t('bookshelf.importEmptyLede'),
      })
      empty
        .createEl('button', {
          cls: 'fo-btn fo-btn-primary',
          text: t('bookshelf.importChoose'),
          attr: { type: 'button' },
        })
        .addEventListener('click', () => void this.choose())
      return
    }

    if (this.rows.some((r) => r.status !== '等待')) {
      contentEl.createDiv({
        cls: 'fo-shelf-import-summary',
        text: this.summary(),
      })
    }

    const list = contentEl.createDiv({ cls: 'fo-shelf-import-list' })
    for (const [index, row] of this.rows.entries()) {
      const item = list.createDiv({ cls: 'fo-shelf-import-row' })
      const copy = item.createDiv()
      copy.createDiv({ cls: 'fo-shelf-import-name', text: row.name })
      copy.createDiv({
        cls: 'fo-muted',
        text: this.sizeLabel(row.size),
      })
      const side = item.createDiv({ cls: 'fo-shelf-import-side' })
      side.createSpan({
        cls: row.status === '失败' ? 'fo-shelf-import-err' : '',
        text: row.detail || row.status,
      })
      if (!this.running && row.status === '等待') {
        side
          .createEl('button', {
            cls: 'fo-btn fo-btn-ghost',
            text: '×',
            attr: { type: 'button', 'aria-label': 'remove' },
          })
          .addEventListener('click', () => {
            this.rows.splice(index, 1)
            this.render()
          })
      }
      if (row.notePath && row.status === '已导入') {
        side
          .createEl('button', {
            cls: 'fo-btn fo-btn-ghost',
            text: t('bookshelf.openNote'),
            attr: { type: 'button' },
          })
          .addEventListener('click', onAsync(async () => {
            const f = this.app.vault.getAbstractFileByPath(row.notePath!)
            if (f instanceof TFile) {
              await this.app.workspace.getLeaf(false).openFile(f)
            }
          }))
      }
    }
  }
}
