import { App, Modal, Notice, TFile } from 'obsidian'
import { extractEpubCoverToVault } from './bookshelfCover'
import { FO_SCHEMA } from './types'
import { FOLDERS, newId, sanitizeFileName } from './paths'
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
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!)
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
  const doc = entries.find((e) => e.name === 'word/document.xml')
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
    const href = m[1]!
    if (/\.(xhtml|html|htm)$/i.test(href) || /html/i.test(m[0]!)) {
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
function extractPdfText(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  const parts: string[] = []
  const chunk = 0x4000
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(i + chunk, bytes.length))
    let s = ''
    for (let j = 0; j < slice.length; j++) s += String.fromCharCode(slice[j]!)
    parts.push(s)
  }
  const raw = parts.join('')

  const texts: string[] = []
  const litRe = /\((?:\\.|[^\\)])*\)/g
  let lm: RegExpExecArray | null
  while ((lm = litRe.exec(raw))) {
    let s = lm[0].slice(1, -1)
    s = s
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '')
      .replace(/\\t/g, '\t')
      .replace(/\\\(/g, '(')
      .replace(/\\\)/g, ')')
      .replace(/\\\\/g, '\\')
      .replace(/\\\d{1,3}/g, '')
    if (/[\u4e00-\u9fffA-Za-z]{2,}/.test(s)) texts.push(s)
  }

  const req = getNodeRequire()
  if (req) {
    try {
      const zlib = req('zlib') as {
        inflateSync: (data: Buffer) => Buffer
      }
      const BufferCtor = (req('buffer') as { Buffer: typeof Buffer }).Buffer
      const streamRe = /stream\r?\n([\s\S]*?)endstream/g
      let sm: RegExpExecArray | null
      while ((sm = streamRe.exec(raw))) {
        const body = sm[1] || ''
        if (!/FlateDecode/.test(raw.slice(Math.max(0, sm.index - 200), sm.index))) {
          continue
        }
        const bin = BufferCtor.alloc(body.length)
        for (let i = 0; i < body.length; i++) bin[i] = body.charCodeAt(i) & 0xff
        try {
          const inflated = zlib.inflateSync(bin)
          const decoded = inflated.toString('latin1')
          const inner = decoded.match(/\((?:\\.|[^\\)])*\)/g) || []
          for (const lit of inner) {
            let s = lit.slice(1, -1)
            s = s
              .replace(/\\n/g, '\n')
              .replace(/\\r/g, '')
              .replace(/\\\(/g, '(')
              .replace(/\\\)/g, ')')
              .replace(/\\\\/g, '\\')
            if (/[\u4e00-\u9fffA-Za-z]{2,}/.test(s)) texts.push(s)
          }
          const bt = decoded.match(/BT[\s\S]*?ET/g) || []
          for (const block of bt) {
            const plain = block.replace(/[^\x20-\x7E\u4e00-\u9fff\n]/g, ' ')
            if (/[\u4e00-\u9fffA-Za-z]{4,}/.test(plain)) texts.push(plain)
          }
        } catch {
          /* skip undecodable stream */
        }
      }
    } catch {
      /* no zlib */
    }
  }

  const joined = texts.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return joined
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
): Promise<{ notePath: string; title: string; format: string }> {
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
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = SHELF_IMPORT_ACCEPT
    input.multiple = true
    input.style.display = 'none'
    document.body.appendChild(input)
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
          .addEventListener('click', async () => {
            const f = this.app.vault.getAbstractFileByPath(row.notePath!)
            if (f instanceof TFile) {
              await this.app.workspace.getLeaf(false).openFile(f)
            }
          })
      }
    }
  }
}
