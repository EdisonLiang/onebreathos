import {
  ItemView,
  MarkdownRenderer,
  Notice,
  TFile,
  WorkspaceLeaf,
  setIcon,
  type App,
} from 'obsidian'
import ePub from 'epubjs'
import type { Book, NavItem, Rendition } from 'epubjs'
import JSZip from 'jszip'
import type FreedivingOsPlugin from './main'
import { roomLabel, t } from './i18n'
import { confirmFo } from './dialogs'
import { createFeelingNote } from './notes'
import { licenseAllowsRoom, licenseGate } from './license'
import { newId } from './paths'

export const VIEW_TYPE_FO_READER = 'freediving-os-reader'

/**
 * epub.js 的运行时形状和官方 d.ts 有出入：
 * - `book.spine` 运行时是数组（额外挂了 `get`），d.ts 只声明 Spine
 * - `rendition.manager` 运行时存在，d.ts 没声明
 * 统一在这里收口，别处不再散落 `as any`。
 */
type EpubSpine = {
  length?: number
  get?: (href: string) => { index?: number } | undefined
}

type EpubManager = {
  q?: { tick?: (cb: () => void) => unknown }
  container?: HTMLElement
  render?: (el: HTMLElement, size: { width: number; height: number }) => void
}

function epubSpine(book: Book | undefined): EpubSpine | undefined {
  return (book as unknown as { spine?: EpubSpine } | undefined)?.spine
}

function epubManager(rendition: Rendition | undefined): EpubManager | undefined {
  return (rendition as unknown as { manager?: EpubManager } | undefined)?.manager
}

export type FoReaderState = {
  notePath: string
  title?: string
}

export type FoHighlightColor = 'red' | 'sand' | 'ink' | 'violet'

export type FoShelfAnnotation = {
  id: string
  kind: 'highlight' | 'note'
  cfi: string
  text: string
  note: string
  chapter: string
  created_at: string
  /** Highlight ink — FO warm palette (石榴红 / 铅笔黄 / 墨蓝 / 紫). */
  color?: FoHighlightColor
  /** Feeling-pool inspiration text linked to this underline (记录灵感). */
  inspiration?: string
  /** Vault path of the feeling note, when saved to 感觉池. */
  feeling_path?: string
}

/** 划线 = colored underline stroke (not background fill). */
const HL_COLORS: Record<
  FoHighlightColor,
  { labelKey: string; stroke: string; strokeWidth: string; dot: string }
> = {
  red: {
    labelKey: 'bookshelf.readerHlRed',
    stroke: '#c0392b',
    strokeWidth: '2.25',
    dot: '#c0392b',
  },
  sand: {
    labelKey: 'bookshelf.readerHlSand',
    stroke: '#c4a035',
    strokeWidth: '2.25',
    dot: '#b98e49',
  },
  ink: {
    labelKey: 'bookshelf.readerHlInk',
    stroke: '#3e606e',
    strokeWidth: '2.25',
    dot: '#3e606e',
  },
  violet: {
    labelKey: 'bookshelf.readerHlViolet',
    stroke: '#7a587e',
    strokeWidth: '2.25',
    dot: '#7a587e',
  },
}

function parseHlColor(raw: unknown): FoHighlightColor {
  if (raw === 'sand' || raw === 'ink' || raw === 'violet' || raw === 'red') {
    return raw
  }
  return 'red'
}

type ReaderPayload = {
  notePath: string
  title: string
  format: string | null
  sourceFile: string | null
  body: string
  lastCfi: string | null
  lastHref: string | null
  progress: number | null
  annotations: FoShelfAnnotation[]
}

type PendingSelection = {
  cfiRange: string
  text: string
  /** Viewport coords for menu placement (from iframe selection). */
  anchor?: { left: number; top: number; right: number; bottom: number }
}

type PaperTheme = 'paper' | 'soft' | 'night' | 'auto'
type FlowMode = 'scroll' | 'paged'

type ReaderPrefs = {
  fontSize: number
  lineHeight: number
  theme: PaperTheme
  mode: FlowMode
}

/** 跳转命中处的淡黄高亮 —— EPUB 文档里没有本插件的样式表，只能走行内样式。 */
const JUMP_FLASH_BG = 'rgba(255, 243, 176, 0.85)'
const JUMP_FLASH_OFF = 'none'

const PREFS_KEY = 'fo-reader-prefs'
const PREFS_REV = 1

const PAPER: Record<Exclude<PaperTheme, 'auto'>, { bg: string; fg: string }> = {
  paper: { bg: '#ffffff', fg: '#111111' },
  soft: { bg: '#f7f4ee', fg: '#1c2420' },
  night: { bg: '#191919', fg: '#f2eee5' },
}

/** Formats we can open with epub.js (native or wrap-as-epub). */
const EPUB_NATIVE = new Set(['epub'])
const EPUB_WRAP = new Set(['txt', 'md', 'markdown', 'html', 'htm', 'xhtml'])

function defaultPrefs(): ReaderPrefs {
  return { fontSize: 18, lineHeight: 1.9, theme: 'soft', mode: 'scroll' }
}

function loadPrefs(app: App): ReaderPrefs {
  const base = defaultPrefs()
  try {
    const raw: unknown = app.loadLocalStorage(PREFS_KEY)
    if (typeof raw !== 'string' || !raw) return base
    const parsed = JSON.parse(raw) as Partial<ReaderPrefs> & { rev?: number }
    const size = Number(parsed.fontSize)
    const height = Number(parsed.lineHeight)
    return {
      fontSize: Number.isFinite(size)
        ? Math.max(14, Math.min(28, Math.round(size)))
        : base.fontSize,
      lineHeight: Number.isFinite(height)
        ? Math.max(1.5, Math.min(2.4, Math.round(height * 10) / 10))
        : base.lineHeight,
      theme: ['paper', 'soft', 'night', 'auto'].includes(String(parsed.theme))
        ? (parsed.theme as PaperTheme)
        : base.theme,
      mode: parsed.mode === 'paged' ? 'paged' : 'scroll',
    }
  } catch {
    return base
  }
}

function savePrefs(app: App, prefs: ReaderPrefs) {
  try {
    app.saveLocalStorage(PREFS_KEY, JSON.stringify({ ...prefs, rev: PREFS_REV }))
  } catch {
    /* ignore */
  }
}

function stripFrontmatter(md: string): string {
  if (!md.startsWith('---')) return md
  const end = md.indexOf('\n---', 3)
  if (end < 0) return md
  return md.slice(end + 4).replace(/^\s+/, '')
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

async function wrapTextAsEpub(
  title: string,
  bytes: ArrayBuffer,
  format: string,
): Promise<ArrayBuffer> {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  let bodyHtml: string
  if (['html', 'htm', 'xhtml'].includes(format)) {
    bodyHtml = text
  } else {
    const paras = text
      .replace(/\r\n/g, '\n')
      .split(/\n{2,}/)
      .map((p) => `<p>${escapeXml(p).replace(/\n/g, '<br/>')}</p>`)
      .join('\n')
    bodyHtml = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${escapeXml(title)}</title></head>
<body>${paras || `<p>${escapeXml(title)}</p>`}</body></html>`
  }
  const zip = new JSZip()
  zip.file(
    'mimetype',
    'application/epub+zip',
    { compression: 'STORE' },
  )
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  )
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:language>zh</dc:language>
    <dc:identifier id="bookid">fo-${Date.now()}</dc:identifier>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="ch1" href="chapter.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx"><itemref idref="ch1"/></spine>
</package>`,
  )
  zip.file(
    'OEBPS/toc.ncx',
    `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="fo-${Date.now()}"/></head>
  <docTitle><text>${escapeXml(title)}</text></docTitle>
  <navMap><navPoint id="nav1" playOrder="1"><navLabel><text>${escapeXml(title)}</text></navLabel><content src="chapter.xhtml"/></navPoint></navMap>
</ncx>`,
  )
  zip.file('OEBPS/chapter.xhtml', bodyHtml)
  return zip.generateAsync({ type: 'arraybuffer', mimeType: 'application/epub+zip' })
}

async function loadReaderPayload(
  plugin: FreedivingOsPlugin,
  notePath: string,
): Promise<ReaderPayload | null> {
  const file = plugin.app.vault.getAbstractFileByPath(notePath)
  if (!(file instanceof TFile)) return null
  const raw = await plugin.app.vault.read(file)
  const meta = plugin.app.metadataCache.getFileCache(file)?.frontmatter
  const title =
    (typeof meta?.title === 'string' && meta.title) || file.basename
  const format =
    typeof meta?.source_format === 'string' ? meta.source_format : null
  const sourceFile =
    typeof meta?.source_file === 'string' ? meta.source_file : null
  let body = stripFrontmatter(raw)
  body = body
    .replace(/^#\s+.+\n+/, '')
    .replace(/^>\s*原件：.+\n+/m, '')
    .trim()
  const progress = Number(meta?.reading_progress)
  const annotations = parseAnnotations(meta?.fo_annotations)
  return {
    notePath,
    title,
    format,
    sourceFile,
    body,
    lastCfi: typeof meta?.last_cfi === 'string' ? meta.last_cfi : null,
    lastHref: typeof meta?.last_href === 'string' ? meta.last_href : null,
    progress: Number.isFinite(progress) ? progress : null,
    annotations,
  }
}

function parseAnnotations(raw: unknown): FoShelfAnnotation[] {
  if (!Array.isArray(raw)) return []
  const out: FoShelfAnnotation[] = []
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue
    const r = row as Record<string, unknown>
    const id = typeof r.id === 'string' ? r.id : ''
    const cfi = typeof r.cfi === 'string' ? r.cfi : ''
    const text = typeof r.text === 'string' ? r.text : ''
    if (!id || !cfi) continue
    out.push({
      id,
      kind: r.kind === 'note' ? 'note' : 'highlight',
      cfi,
      text,
      note: typeof r.note === 'string' ? r.note : '',
      chapter: typeof r.chapter === 'string' ? r.chapter : '',
      created_at:
        typeof r.created_at === 'string'
          ? r.created_at
          : new Date().toISOString(),
      color: parseHlColor(r.color),
      inspiration:
        typeof r.inspiration === 'string' && r.inspiration.trim()
          ? r.inspiration
          : undefined,
      feeling_path:
        typeof r.feeling_path === 'string' && r.feeling_path.trim()
          ? r.feeling_path
          : undefined,
    })
  }
  return out
}

function flattenToc(items: NavItem[], depth = 0): { label: string; href: string; depth: number }[] {
  const out: { label: string; href: string; depth: number }[] = []
  for (const item of items || []) {
    const label = (item.label || '').trim() || '…'
    const href = item.href || ''
    if (href) out.push({ label, href, depth })
    if (item.subitems?.length) out.push(...flattenToc(item.subitems, depth + 1))
  }
  return out
}

function resolveTheme(theme: PaperTheme): Exclude<PaperTheme, 'auto'> {
  if (theme !== 'auto') return theme
  return activeDocument.body.classList.contains('theme-dark') ? 'night' : 'soft'
}

export class BookshelfReaderView extends ItemView {
  plugin: FreedivingOsPlugin
  private notePath = ''
  private title = ''
  private format: string | null = null
  private sourceFile: string | null = null
  private body = ''
  private lastCfi: string | null = null
  private lastHref: string | null = null
  private prefs = defaultPrefs()
  /** PDF: text vs original embed. EPUB uses engine. */
  private pdfMode: 'text' | 'original' = 'text'
  private scrollEl: HTMLElement | null = null
  private progressFill: HTMLElement | null = null
  private progressLabel: HTMLElement | null = null
  private chapterLabel: HTMLElement | null = null
  private tocOpen = true
  private notesOpen = true
  private notesFilter: 'all' | 'highlight' | 'note' = 'all'
  private annotations: FoShelfAnnotation[] = []
  private pending: PendingSelection | null = null
  private book: Book | null = null
  private rendition: Rendition | null = null
  private toc: { label: string; href: string; depth: number }[] = []
  private saveTimer: number | null = null
  private engineActive = false
  private locationsReady = false
  private notesListEl: HTMLElement | null = null
  private selectionBar: HTMLElement | null = null
  private underlineTip: HTMLElement | null = null
  private noteDialog: HTMLDialogElement | null = null
  private noteExcerptEl: HTMLElement | null = null
  private noteInputEl: HTMLTextAreaElement | null = null
  private noteTitleEl: HTMLElement | null = null
  private noteDeleteBtn: HTMLButtonElement | null = null
  /** Selection held while 添加笔记 dialog is open. */
  private noteDraftSelection: PendingSelection | null = null
  private editingAnnotationId: string | null = null
  /** 捕捉灵感 dialog */
  private inspDialog: HTMLDialogElement | null = null
  private inspTitleInput: HTMLInputElement | null = null
  private inspBodyInput: HTMLTextAreaElement | null = null
  private inspTypeInput: HTMLInputElement | null = null
  private inspSourceSelect: HTMLSelectElement | null = null
  private inspSourceRefInput: HTMLInputElement | null = null
  private inspProjectSelect: HTMLSelectElement | null = null
  private inspRemindInput: HTMLInputElement | null = null
  private inspDraftSelection: PendingSelection | null = null
  private currentChapter = ''
  private resizeObs: ResizeObserver | null = null
  /** Temporary body mark after 摘录 → 跳转 (cleared on next jump / timeout). */
  private jumpMarkCfi: string | null = null
  private jumpMarkTimer: number | null = null
  private tipHideTimer: number | null = null

  constructor(leaf: WorkspaceLeaf, plugin: FreedivingOsPlugin) {
    super(leaf)
    this.plugin = plugin
    this.prefs = loadPrefs(plugin.app)
  }

  getViewType() {
    return VIEW_TYPE_FO_READER
  }

  getDisplayText() {
    return this.title || t('bookshelf.readerTitle')
  }

  getIcon() {
    return 'book-open'
  }

  getState(): FoReaderState {
    return { notePath: this.notePath, title: this.title }
  }

  async setState(state: FoReaderState, result?: { history: boolean }) {
    if (state?.notePath) {
      this.notePath = state.notePath
      if (state.title) this.title = state.title
      await this.loadAndRender()
    }
    return super.setState(state, result as never)
  }

  async onOpen() {
    this.contentEl.empty()
    this.contentEl.addClass('fo-reader-host')
    if (this.notePath) await this.loadAndRender()
  }

  async onClose() {
    await this.destroyEngine()
    this.scrollEl = null
    this.progressFill = null
    this.progressLabel = null
    this.chapterLabel = null
    this.contentEl.empty()
  }

  private async destroyEngine() {
    if (this.saveTimer) {
      window.clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    if (this.jumpMarkTimer) {
      window.clearTimeout(this.jumpMarkTimer)
      this.jumpMarkTimer = null
    }
    this.jumpMarkCfi = null
    this.resizeObs?.disconnect()
    this.resizeObs = null
    const rendition = this.rendition
    const book = this.book
    this.rendition = null
    this.book = null
    this.engineActive = false
    this.locationsReady = false
    try {
      rendition?.destroy()
    } catch {
      /* ignore */
    }
    // Never block remount on archive teardown (can hang after interrupted loads).
    try {
      void book?.destroy?.()
    } catch {
      /* ignore */
    }
  }

  private progressFromLocation(loc: {
    start?: {
      cfi?: string
      href?: string
      percentage?: number
      location?: number
      index?: number
    }
    atEnd?: boolean
  }): number {
    if (loc?.atEnd) return 100
    const start = loc?.start
    // Before locations.generate finishes, epub.js reports percentage=0 for every
    // CFI (locationFromCfi → -1). Trust percentage / CFI math only when ready.
    let pct = NaN
    if (this.locationsReady) {
      if (
        typeof start?.percentage === 'number' &&
        Number.isFinite(start.percentage)
      ) {
        pct = start.percentage
      }
      if (!Number.isFinite(pct) && this.book && start?.cfi) {
        try {
          pct = this.book.locations.percentageFromCfi(start.cfi)
        } catch {
          pct = NaN
        }
      }
      if (!Number.isFinite(pct) && this.book) {
        const locIndex = Number(start?.location)
        if (Number.isFinite(locIndex)) {
          try {
            pct = this.book.locations.percentageFromLocation(locIndex)
          } catch {
            pct = NaN
          }
        }
      }
    }
    // Spine-index fallback while locations generate (and as last resort).
    if (!Number.isFinite(pct) && this.book) {
      try {
        const spine = epubSpine(this.book)
        const total = Math.max(1, spine?.length || 1)
        let idx = typeof start?.index === 'number' ? start.index : -1
        if (idx < 0 && start?.href) {
          const item = spine?.get?.(start.href)
          idx = typeof item?.index === 'number' ? item.index : -1
        }
        if (idx >= 0) pct = (idx + 0.5) / total
      } catch {
        /* ignore */
      }
    }
    if (!Number.isFinite(pct)) return 0
    return Math.max(0, Math.min(100, pct * 100))
  }

  private usesEpubEngine(): boolean {
    const fmt = (this.format || '').toLowerCase()
    if (!this.sourceFile) return false
    if (fmt === 'pdf') return false
    return EPUB_NATIVE.has(fmt) || EPUB_WRAP.has(fmt)
  }

  private async loadAndRender() {
    // 阅读器属于「周期工具」那一组 —— 未激活时不开。
    // Obsidian 会在重启后恢复上一个 leaf，这条路也要拦。
    if (!licenseAllowsRoom('bookshelf')) {
      new Notice(t('license.lockedNotice', { action: roomLabel('bookshelf') }))
      this.leaf.detach()
      return
    }
    const payload = await loadReaderPayload(this.plugin, this.notePath)
    if (!payload) {
      new Notice(t('bookshelf.readerMissing'))
      return
    }
    this.title = payload.title
    this.format = payload.format
    this.sourceFile = payload.sourceFile
    this.body = payload.body
    this.lastCfi = payload.lastCfi
    this.lastHref = payload.lastHref
    this.annotations = payload.annotations
    this.pending = null
    if (!(this.format === 'pdf' && this.sourceFile)) {
      this.pdfMode = 'text'
    }
    try {
      ;(this.leaf as { updateHeader?: () => void }).updateHeader?.()
    } catch {
      /* ignore */
    }
    await this.render()
  }

  private persistPrefs() {
    savePrefs(this.plugin.app, this.prefs)
  }

  private applyTypoToArticle(article: HTMLElement) {
    article.style.fontSize = `${this.prefs.fontSize}px`
    article.style.lineHeight = String(this.prefs.lineHeight)
    const paper = resolveTheme(this.prefs.theme)
    const { bg, fg } = PAPER[paper]
    article.style.background = bg
    article.style.color = fg
  }

  private applyTypoToRendition() {
    if (!this.rendition) return
    const paper = resolveTheme(this.prefs.theme)
    for (const name of ['paper', 'soft', 'night'] as const) {
      const p = PAPER[name]
      this.rendition.themes.register(`fo-${name}`, {
        body: {
          background: p.bg,
          color: p.fg,
          'font-size': `${this.prefs.fontSize}px !important`,
          'line-height': `${this.prefs.lineHeight} !important`,
        },
        p: { 'line-height': `${this.prefs.lineHeight} !important` },
      })
    }
    this.rendition.themes.select(`fo-${paper}`)
    this.rendition.themes.fontSize(`${this.prefs.fontSize}px`)
    this.contentEl
      .querySelector('.fo-reader')
      ?.setAttribute('data-fo-paper', paper)
  }

  private setProgress(pct: number, chapter?: string) {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)))
    if (this.progressFill) {
      this.progressFill.style.setProperty('--progress', `${clamped}%`)
      this.progressFill.parentElement?.setAttribute(
        'aria-valuenow',
        String(clamped),
      )
    }
    if (this.progressLabel) this.progressLabel.textContent = `${clamped}%`
    if (chapter) {
      this.currentChapter = chapter
      if (this.chapterLabel) this.chapterLabel.textContent = chapter
    }
  }

  private updateScrollProgress() {
    const el = this.scrollEl
    if (!el) return
    const max = Math.max(1, el.scrollHeight - el.clientHeight)
    this.setProgress((el.scrollTop / max) * 100)
  }

  private scheduleSaveProgress(cfi: string, href: string, pct: number) {
    if (this.saveTimer) window.clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => {
      void this.saveProgress(cfi, href, pct)
    }, 600)
  }

  private async saveProgress(cfi: string, href: string, pct: number) {
    // 阅读进度是自动保存 —— 未授权时安静跳过，别打断阅读。
    if (!licenseGate('saveReading', { quiet: true })) return
    const file = this.app.vault.getAbstractFileByPath(this.notePath)
    if (!(file instanceof TFile)) return
    this.lastCfi = cfi
    this.lastHref = href
    try {
      await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        fm.last_cfi = cfi
        fm.last_href = href || fm.last_href
        fm.reading_progress = Math.round(pct)
        fm.last_read_at = new Date().toISOString()
        if (this.currentChapter) fm.last_chapter = this.currentChapter
      })
    } catch (e) {
      console.warn('fo reader save progress', e)
    }
  }

  private async persistAnnotations() {
    if (!licenseGate('saveAnnotations', { quiet: true })) return
    const file = this.app.vault.getAbstractFileByPath(this.notePath)
    if (!(file instanceof TFile)) return
    try {
      await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        fm.fo_annotations = this.annotations.map((a) => ({ ...a }))
      })
    } catch (e) {
      console.warn('fo reader save annotations', e)
    }
  }

  /**
   * Paint persisted 划线 as colored horizontal underlines (epub.js underline).
   * Not background fills — FO 划线 = stroke under the glyphs.
   * Note: marks-pane `classList.add` rejects space-separated class tokens.
   */
  private paintAnnotations() {
    if (!this.rendition) return
    for (const ann of this.annotations) {
      const cfi = this.sanitizeCfi(ann.cfi) || ann.cfi
      if (!cfi) continue
      // Clear both underline (current) and legacy highlight fills.
      for (const type of ['underline', 'highlight'] as const) {
        try {
          this.rendition.annotations.remove(cfi, type)
        } catch {
          /* may not exist */
        }
        if (cfi !== ann.cfi) {
          try {
            this.rendition.annotations.remove(ann.cfi, type)
          } catch {
            /* ignore */
          }
        }
      }
      this.clearOrphanUnderlineMarks(cfi)

      const colorKey = parseHlColor(ann.color)
      const color = HL_COLORS[colorKey]
      try {
        this.rendition.annotations.underline(
          cfi,
          { id: ann.id, color: colorKey },
          () => {
            this.notesOpen = true
            this.renderNotesList()
            this.syncLayoutPanels()
          },
          // Single token only — spaces throw InvalidCharacterError in classList.add
          `fo-ul--${colorKey}`,
          {
            stroke: color.stroke,
            'stroke-opacity': '1',
            'stroke-width': color.strokeWidth,
            fill: 'none',
            'mix-blend-mode': 'normal',
          },
        )
        // marks-pane hardcodes line stroke=black — recolor after attach.
        this.applyUnderlineStrokeColor(cfi, colorKey)
      } catch (e) {
        console.warn('fo underline paint', ann.id, e)
      }
    }
    this.ensureHighlightPaneStacking()
    this.bindUnderlineHovers()
  }

  /** Force colored stroke on underline <line> nodes (marks-pane defaults to black). */
  private applyUnderlineStrokeColor(cfi: string, colorKey: FoHighlightColor) {
    const color = HL_COLORS[colorKey]
    try {
      const views =
        (
          this.rendition as {
            manager?: {
              views?: {
                _views?: { element?: HTMLElement }[]
              }
            }
          } | null
        )?.manager?.views?._views || []
      for (const v of views) {
        const svg = v.element?.querySelector?.('svg')
        if (!svg) continue
        svg.querySelectorAll('g[data-epubcfi]').forEach((g) => {
          const markCfi = g.getAttribute('data-epubcfi') || ''
          if (markCfi !== cfi) return
          if (!g.classList.contains(`fo-ul--${colorKey}`)) {
            // Still recolor if class missing but CFI matches our underline.
            if (![...g.classList].some((c) => c.startsWith('fo-ul--'))) return
          }
          g.setAttribute('stroke', color.stroke)
          g.querySelectorAll('line').forEach((line) => {
            line.setAttribute('stroke', color.stroke)
            line.setAttribute('stroke-width', color.strokeWidth)
            line.setAttribute('stroke-opacity', '1')
            line.setAttribute('stroke-linecap', 'round')
          })
          g.querySelectorAll('rect').forEach((rect) => {
            // transparent keeps a hover hit-area; none would miss pointer events
            rect.setAttribute('fill', 'transparent')
            rect.setAttribute('stroke', 'none')
          })
        })
      }
    } catch {
      /* ignore */
    }
  }

  /** Remove empty / orphaned SVG underline/highlight groups for a CFI. */
  private clearOrphanUnderlineMarks(cfi: string) {
    try {
      const views =
        (
          this.rendition as {
            manager?: {
              views?: {
                _views?: {
                  element?: HTMLElement
                  unhighlight?: (c: string) => void
                  ununderline?: (c: string) => void
                }[]
              }
            }
          } | null
        )?.manager?.views?._views || []
      for (const v of views) {
        try {
          v.ununderline?.(cfi)
        } catch {
          /* ignore */
        }
        try {
          v.unhighlight?.(cfi)
        } catch {
          /* ignore */
        }
        const svg = v.element?.querySelector?.('svg')
        if (!svg) continue
        svg.querySelectorAll('g[data-epubcfi]').forEach((g) => {
          const markCfi = g.getAttribute('data-epubcfi') || ''
          if (markCfi !== cfi && !markCfi.startsWith(cfi)) return
          // Keep jump flash marks.
          if (g.classList.contains('fo-jump-mark')) return
          g.remove()
        })
      }
    } catch {
      /* ignore */
    }
  }

  /** Keep SVG underline pane above the iframe so strokes are visible. */
  private ensureHighlightPaneStacking() {
    try {
      const views =
        (
          this.rendition as {
            manager?: { views?: { _views?: { element?: HTMLElement; pane?: { element?: HTMLElement } }[] } }
          } | null
        )?.manager?.views?._views || []
      for (const v of views) {
        const pane: HTMLElement | SVGElement | null =
          v.pane?.element ??
          v.element?.querySelector<SVGElement>(':scope > svg') ??
          null
        if (pane) {
          // HTMLElement 与 SVGElement 都支持 addClass，不用再判类型。
          pane.addClass('fo-reader-pane')
        }
        const iframe = v.element?.querySelector<HTMLElement>('iframe')
        if (iframe) iframe.style.position = iframe.style.position || 'relative'
      }
    } catch {
      /* ignore */
    }
  }

  /** Hover underlined passages → tip with note and/or 灵感. */
  private bindUnderlineHovers() {
    try {
      const views =
        (
          this.rendition as {
            manager?: { views?: { _views?: { element?: HTMLElement }[] } }
          } | null
        )?.manager?.views?._views || []
      for (const v of views) {
        const svg = v.element?.querySelector?.('svg')
        if (!svg) continue
        svg.querySelectorAll('g[class^="fo-ul--"]').forEach((g) => {
          const el = g as SVGElement & { foTipBound?: boolean }
          if (el.foTipBound) return
          el.foTipBound = true
          el.querySelectorAll('rect').forEach((rect) => {
            rect.setAttribute('fill', 'transparent')
          })
          /* 命中区域（group / rect / line 的 pointer-events）交给
             .fo-reader-pane 的 CSS 规则处理。 */
          const show = (ev: Event) => {
            const id = el.getAttribute('data-id') || ''
            const cfi = el.getAttribute('data-epubcfi') || ''
            const ann =
              this.annotations.find((a) => a.id === id) ||
              this.annotations.find((a) => a.cfi === cfi)
            if (!ann) return
            const note = (ann.note || '').trim()
            const inspiration = (ann.inspiration || '').trim()
            if (!note && !inspiration) return
            const pe = ev as PointerEvent
            this.showUnderlineTip(ann, pe.clientX, pe.clientY)
          }
          const hide = () => this.scheduleHideUnderlineTip()
          el.addEventListener('pointerenter', show)
          el.addEventListener('pointermove', show)
          el.addEventListener('pointerleave', hide)
        })
      }
    } catch {
      /* ignore */
    }
  }

  private scheduleHideUnderlineTip() {
    if (this.tipHideTimer) window.clearTimeout(this.tipHideTimer)
    this.tipHideTimer = window.setTimeout(() => {
      this.hideUnderlineTip()
      this.tipHideTimer = null
    }, 160)
  }

  private showUnderlineTip(
    ann: FoShelfAnnotation,
    clientX: number,
    clientY: number,
  ) {
    if (this.tipHideTimer) {
      window.clearTimeout(this.tipHideTimer)
      this.tipHideTimer = null
    }
    const tip = this.underlineTip
    const stage = tip?.parentElement
    if (!tip || !stage) return
    const note = (ann.note || '').trim()
    const inspiration = (ann.inspiration || '').trim()
    if (!note && !inspiration) {
      this.hideUnderlineTip()
      return
    }
    tip.empty()
    if (note) {
      const block = tip.createDiv({ cls: 'fo-reader-ul-tip-block' })
      block.createDiv({
        cls: 'fo-reader-ul-tip-label',
        text: t('bookshelf.readerTipNote'),
      })
      block.createDiv({ cls: 'fo-reader-ul-tip-body', text: note })
    }
    if (inspiration) {
      const block = tip.createDiv({ cls: 'fo-reader-ul-tip-block' })
      block.createDiv({
        cls: 'fo-reader-ul-tip-label',
        text: t('bookshelf.readerTipInspiration'),
      })
      block.createDiv({ cls: 'fo-reader-ul-tip-body', text: inspiration })
    }
    tip.removeClass('is-hidden')
    const stageBox = stage.getBoundingClientRect()
    const pad = 10
    // measure then place near cursor inside stage
    const tw = tip.offsetWidth || 220
    const th = tip.offsetHeight || 80
    let left = clientX - stageBox.left + 12
    let top = clientY - stageBox.top + 14
    if (left + tw > stageBox.width - pad) left = clientX - stageBox.left - tw - 12
    if (left < pad) left = pad
    if (top + th > stageBox.height - pad) top = clientY - stageBox.top - th - 12
    if (top < pad) top = pad
    tip.style.left = `${Math.round(left)}px`
    tip.style.top = `${Math.round(top)}px`
  }

  private hideUnderlineTip() {
    this.underlineTip?.addClass('is-hidden')
    this.underlineTip?.empty()
  }

  private positionSelectionMenu() {
    const menu = this.selectionBar
    const stage = menu?.parentElement
    if (!menu || !stage || !this.pending?.anchor) {
      menu?.style.removeProperty('left')
      menu?.style.removeProperty('top')
      menu?.style.removeProperty('bottom')
      menu?.style.removeProperty('right')
      menu?.style.removeProperty('transform')
      menu?.removeClass('fo-reader-selmenu-floating')
      return
    }
    const stageBox = stage.getBoundingClientRect()
    const a = this.pending.anchor
    const mw = menu.offsetWidth || 180
    const mh = menu.offsetHeight || 280
    let left = a.right - stageBox.left + 8
    let top = a.top - stageBox.top
    if (left + mw > stageBox.width - 8) left = a.left - stageBox.left - mw - 8
    if (left < 8) left = 8
    if (top + mh > stageBox.height - 8) top = Math.max(8, stageBox.height - mh - 8)
    if (top < 8) top = 8
    // 位置是动态值，用行内样式写；底边与位移交给 CSS 类。
    // 不走 setCssProps —— 社区目录的审核把它算成「直接写样式」
    // （obsidianmd/no-static-styles-assignment），哪怕值是算出来的。
    menu.style.left = `${Math.round(left)}px`
    menu.style.top = `${Math.round(top)}px`
    menu.addClass('fo-reader-selmenu-floating')
  }

  private showSelectionBar() {
    if (!this.selectionBar || !this.pending) return
    this.selectionBar.removeClass('is-hidden')
    window.requestAnimationFrame(() => this.positionSelectionMenu())
  }

  private hideSelectionBar() {
    this.pending = null
    this.selectionBar?.addClass('is-hidden')
  }

  /** Open 一息-like 添加笔记 dialog (quote · color · note field · save). */
  private openAddNoteDialog() {
    if (!this.pending || !this.noteDialog) return
    this.noteDraftSelection = { ...this.pending }
    this.editingAnnotationId = null
    this.selectionBar?.addClass('is-hidden')
    this.pending = null
    if (this.noteTitleEl) this.noteTitleEl.textContent = t('bookshelf.readerAddNote')
    if (this.noteExcerptEl) {
      this.noteExcerptEl.textContent = this.noteDraftSelection.text
    }
    if (this.noteInputEl) this.noteInputEl.value = ''
    this.noteDeleteBtn?.addClass('is-hidden')
    if (this.noteDeleteBtn) this.noteDeleteBtn.hidden = true
    this.setNoteDialogColor('red')
    if (!this.noteDialog.open) this.noteDialog.showModal()
    window.setTimeout(() => this.noteInputEl?.focus(), 0)
  }

  /** Edit an existing underline/note from 摘录. */
  private openEditNoteDialog(ann: FoShelfAnnotation) {
    if (!this.noteDialog) return
    this.editingAnnotationId = ann.id
    this.noteDraftSelection = {
      cfiRange: ann.cfi,
      text: ann.text,
    }
    this.selectionBar?.addClass('is-hidden')
    this.pending = null
    if (this.noteTitleEl) {
      this.noteTitleEl.textContent =
        ann.kind === 'note'
          ? t('bookshelf.readerEditNote')
          : t('bookshelf.readerEditHighlight')
    }
    if (this.noteExcerptEl) this.noteExcerptEl.textContent = ann.text
    if (this.noteInputEl) this.noteInputEl.value = ann.note || ''
    this.noteDeleteBtn?.removeClass('is-hidden')
    if (this.noteDeleteBtn) this.noteDeleteBtn.hidden = false
    this.setNoteDialogColor(parseHlColor(ann.color))
    if (!this.noteDialog.open) this.noteDialog.showModal()
    window.setTimeout(() => this.noteInputEl?.focus(), 0)
  }

  private setNoteDialogColor(color: FoHighlightColor) {
    const input = this.noteDialog?.querySelector(
      `input[name="foNoteColor"][value="${color}"]`,
    ) as HTMLInputElement | null
    if (input) input.checked = true
  }

  private getNoteDialogColor(): FoHighlightColor {
    const input = this.noteDialog?.querySelector(
      'input[name="foNoteColor"]:checked',
    ) as HTMLInputElement | null
    return parseHlColor(input?.value)
  }

  private closeNoteDialog() {
    try {
      this.noteDialog?.close()
    } catch {
      /* ignore */
    }
    this.noteDraftSelection = null
    this.editingAnnotationId = null
  }

  private mountNoteDialog(host: HTMLElement) {
    const dialog = host.createEl('dialog', {
      cls: 'fo-reader-note-dialog',
      attr: {
        'data-fo-reader-note-dialog': '1',
        'aria-labelledby': 'fo-reader-note-title',
      },
    })
    this.noteDialog = dialog
    const form = dialog.createEl('form', {
      cls: 'fo-reader-note-form',
      attr: { method: 'dialog' },
    })
    form.addEventListener('submit', (e) => e.preventDefault())

    const header = form.createEl('header', { cls: 'fo-reader-note-head' })
    const titles = header.createDiv()
    this.noteTitleEl = titles.createEl('h2', {
      text: t('bookshelf.readerAddNote'),
      attr: { id: 'fo-reader-note-title' },
    })
    const closeBtn = header.createEl('button', {
      cls: 'fo-reader-note-close',
      attr: {
        type: 'button',
        'aria-label': t('bookshelf.readerNoteClose'),
      },
      text: '×',
    })
    closeBtn.addEventListener('click', () => this.closeNoteDialog())

    this.noteExcerptEl = form.createEl('blockquote', {
      cls: 'fo-reader-note-excerpt',
    })

    const colors = form.createEl('fieldset', { cls: 'fo-reader-note-colors' })
    colors.createEl('legend', { text: t('bookshelf.readerNoteColorLegend') })
    for (const color of Object.keys(HL_COLORS) as FoHighlightColor[]) {
      const label = colors.createEl('label', { cls: 'fo-reader-note-color' })
      const input = label.createEl('input', {
        attr: {
          type: 'radio',
          name: 'foNoteColor',
          value: color,
        },
      })
      if (color === 'red') input.checked = true
      // 选中态用 class 标记（不用 :has —— 官方 CSS lint 不接受）
      const syncPicked = () => {
        label.toggleClass('is-picked', input.checked)
      }
      input.addEventListener('change', syncPicked)
      syncPicked()
      label.createEl('i', {
        cls: 'fo-reader-color-dot',
        attr: {
          style: `background:${HL_COLORS[color].dot}`,
          'aria-hidden': 'true',
        },
      })
      label.createEl('b', { text: t(HL_COLORS[color].labelKey) })
    }

    const field = form.createEl('label', { cls: 'fo-reader-note-field' })
    field.createSpan({ text: t('bookshelf.readerKindNote') })
    this.noteInputEl = field.createEl('textarea', {
      attr: {
        rows: '5',
        maxlength: '20000',
        placeholder: t('bookshelf.readerNotePlaceholder'),
      },
    })

    const footer = form.createEl('footer', { cls: 'fo-reader-note-foot' })
    this.noteDeleteBtn = footer.createEl('button', {
      cls: 'fo-btn fo-reader-note-delete is-hidden',
      text: t('bookshelf.readerDeleteAnn'),
      attr: { type: 'button', hidden: 'true' },
    })
    this.noteDeleteBtn.addEventListener('click', () => {
      const id = this.editingAnnotationId
      if (!id) return
      void this.deleteAnnotation(id, { confirm: true }).then((ok) => {
        if (ok) this.closeNoteDialog()
      })
    })
    footer.createSpan({ cls: 'fo-reader-note-spacer' })
    const saveBtn = footer.createEl('button', {
      cls: 'fo-btn fo-btn-primary fo-reader-note-save',
      text: t('bookshelf.readerSaveNote'),
      attr: { type: 'button' },
    })
    saveBtn.addEventListener('click', () => void this.saveNoteDialog())

    dialog.addEventListener('close', () => {
      this.noteDraftSelection = null
      this.editingAnnotationId = null
    })
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) this.closeNoteDialog()
    })
  }

  private mountInspirationDialog(host: HTMLElement) {
    const dialog = host.createEl('dialog', {
      cls: 'fo-reader-insp-dialog',
      attr: {
        'data-fo-reader-insp-dialog': '1',
        'aria-labelledby': 'fo-reader-insp-title',
      },
    })
    this.inspDialog = dialog
    const form = dialog.createEl('form', {
      cls: 'fo-reader-insp-form',
      attr: { method: 'dialog' },
    })
    form.addEventListener('submit', (e) => e.preventDefault())

    const head = form.createEl('header', { cls: 'fo-reader-insp-head' })
    head.createEl('h2', {
      text: t('bookshelf.readerCaptureInspiration'),
      attr: { id: 'fo-reader-insp-title' },
    })
    const closeBtn = head.createEl('button', {
      cls: 'fo-reader-note-close',
      attr: {
        type: 'button',
        'aria-label': t('bookshelf.readerInspClose'),
      },
      text: '×',
    })
    closeBtn.addEventListener('click', () => this.closeInspirationDialog())

    const field = (
      label: string,
      wide = false,
    ): HTMLElement => {
      const wrap = form.createDiv({
        cls: 'fo-reader-insp-field' + (wide ? ' is-wide' : ''),
      })
      wrap.createEl('label', { text: label })
      return wrap
    }

    const titleWrap = field(t('bookshelf.readerInspOneLiner'), true)
    this.inspTitleInput = titleWrap.createEl('input', {
      attr: {
        type: 'text',
        maxlength: '200',
        placeholder: t('bookshelf.readerInspOneLinerPh'),
      },
    })

    const bodyWrap = field(t('bookshelf.readerInspBody'), true)
    this.inspBodyInput = bodyWrap.createEl('textarea', {
      attr: {
        rows: '4',
        maxlength: '8000',
        placeholder: t('bookshelf.readerInspBodyPh'),
      },
    })

    const row1 = form.createDiv({ cls: 'fo-reader-insp-row' })
    const typeWrap = row1.createDiv({ cls: 'fo-reader-insp-field' })
    typeWrap.createEl('label', { text: t('bookshelf.readerInspType') })
    this.inspTypeInput = typeWrap.createEl('input', {
      attr: {
        type: 'text',
        list: 'fo-reader-insp-types',
        placeholder: t('bookshelf.readerInspTypePh'),
      },
    })
    const typeList = typeWrap.createEl('datalist', {
      attr: { id: 'fo-reader-insp-types' },
    })
    for (const opt of [
      t('bookshelf.readerInspirationCat'),
      t('dual.ansShort'),
      t('dual.motorShort'),
    ]) {
      typeList.createEl('option', { attr: { value: opt } })
    }

    const sourceWrap = row1.createDiv({ cls: 'fo-reader-insp-field' })
    sourceWrap.createEl('label', { text: t('bookshelf.readerInspSource') })
    this.inspSourceSelect = sourceWrap.createEl('select')
    for (const key of [
      'readerInspSourceReading',
      'readerInspSourceQuick',
      'readerInspSourceLife',
      'readerInspSourceDream',
      'readerInspSourceScreen',
      'readerInspSourceTalk',
      'readerInspSourceOther',
    ] as const) {
      const opt = t(`bookshelf.${key}`)
      this.inspSourceSelect.createEl('option', {
        text: opt,
        attr: { value: opt },
      })
    }

    const refWrap = field(t('bookshelf.readerInspSourceRef'), true)
    this.inspSourceRefInput = refWrap.createEl('input', {
      attr: { type: 'text' },
    })

    const row2 = form.createDiv({ cls: 'fo-reader-insp-row' })
    const projWrap = row2.createDiv({ cls: 'fo-reader-insp-field' })
    projWrap.createEl('label', { text: t('bookshelf.readerInspProject') })
    this.inspProjectSelect = projWrap.createEl('select')

    const remindWrap = row2.createDiv({ cls: 'fo-reader-insp-field' })
    remindWrap.createEl('label', { text: t('bookshelf.readerInspRemind') })
    this.inspRemindInput = remindWrap.createEl('input', {
      attr: { type: 'date' },
    })

    const foot = form.createEl('footer', { cls: 'fo-reader-insp-foot' })
    const saveBtn = foot.createEl('button', {
      cls: 'fo-btn fo-btn-primary fo-reader-insp-save',
      attr: { type: 'button' },
    })
    saveBtn.createSpan({ text: '✓ ' })
    saveBtn.createSpan({ text: t('bookshelf.readerInspSubmit') })
    saveBtn.addEventListener('click', () => void this.saveInspirationDialog())

    dialog.addEventListener('close', () => {
      this.inspDraftSelection = null
    })
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) this.closeInspirationDialog()
    })
  }

  private async saveNoteDialog() {
    const note = (this.noteInputEl?.value || '').trim()
    const color = this.getNoteDialogColor()
    if (!this.editingAnnotationId && !note) {
      new Notice(t('bookshelf.readerNoteRequired'))
      this.noteInputEl?.focus()
      return
    }
    if (this.editingAnnotationId) {
      const existing = this.annotations.find(
        (a) => a.id === this.editingAnnotationId,
      )
      if (!existing) return
      const ann: FoShelfAnnotation = {
        ...existing,
        note,
        kind: note ? 'note' : 'highlight',
        color,
      }
      this.annotations = this.annotations.map((a) =>
        a.id === ann.id ? ann : a,
      )
      this.paintAnnotations()
      await this.persistAnnotations()
      this.notesOpen = true
      this.renderNotesList()
      this.syncLayoutPanels()
      this.closeNoteDialog()
      new Notice(t('bookshelf.readerNoteSaved'))
      return
    }
    const sel = this.noteDraftSelection
    if (!sel || !this.rendition) return
    await this.commitAnnotation({
      kind: 'note',
      color,
      noteText: note,
      selection: sel,
    })
    this.closeNoteDialog()
  }

  private async addAnnotation(
    kind: 'highlight' | 'note',
    color: FoHighlightColor = 'red',
  ) {
    if (kind === 'note') {
      this.openAddNoteDialog()
      return
    }
    if (!this.pending || !this.rendition) return
    await this.commitAnnotation({
      kind: 'highlight',
      color,
      noteText: '',
      selection: this.pending,
    })
  }

  private async commitAnnotation(opts: {
    kind: 'highlight' | 'note'
    color: FoHighlightColor
    noteText: string
    selection: PendingSelection
  }) {
    if (!this.rendition) return
    const { cfiRange, text } = opts.selection
    const prev = this.annotations.find((a) => a.cfi === cfiRange)
    const mergedNote =
      opts.kind === 'note' && opts.noteText
        ? opts.noteText
        : prev?.note || opts.noteText || ''
    const ann: FoShelfAnnotation = {
      id: prev?.id || newId('ann'),
      kind: mergedNote ? 'note' : 'highlight',
      cfi: cfiRange,
      text,
      note: mergedNote,
      chapter: this.currentChapter || prev?.chapter || '',
      created_at: prev?.created_at || new Date().toISOString(),
      color: parseHlColor(opts.color),
      inspiration: prev?.inspiration,
      feeling_path: prev?.feeling_path,
    }
    this.annotations = [
      ann,
      ...this.annotations.filter((a) => a.cfi !== cfiRange),
    ]
    this.paintAnnotations()
    await this.persistAnnotations()
    this.hideSelectionBar()
    this.notesOpen = true
    this.renderNotesList()
    this.syncLayoutPanels()
    const colorLabel = t(HL_COLORS[ann.color || 'red'].labelKey)
    new Notice(
      ann.kind === 'note' && opts.kind === 'note'
        ? t('bookshelf.readerNoteSaved')
        : t('bookshelf.readerHighlightSavedColor', { color: colorLabel }),
    )
  }

  /** Open 捕捉灵感 dialog (一息-like · maps to FO 感觉池). */
  private openCaptureInspirationDialog() {
    if (!this.pending || !this.inspDialog) return
    this.inspDraftSelection = { ...this.pending }
    this.selectionBar?.addClass('is-hidden')
    this.pending = null
    const quote = this.inspDraftSelection.text.trim()
    const chapter = this.currentChapter ? ` · ${this.currentChapter}` : ''
    const book = this.title || t('bookshelf.readerTitle')
    if (this.inspTitleInput) this.inspTitleInput.value = ''
    if (this.inspBodyInput) {
      this.inspBodyInput.value = quote ? `> ${quote}` : ''
    }
    if (this.inspTypeInput) this.inspTypeInput.value = ''
    if (this.inspSourceSelect) {
      this.inspSourceSelect.value = t('bookshelf.readerInspSourceReading')
    }
    if (this.inspSourceRefInput) {
      this.inspSourceRefInput.value = `《${book}》${chapter}`
    }
    this.refreshInspProjectOptions()
    if (this.inspRemindInput) this.inspRemindInput.value = ''
    if (!this.inspDialog.open) this.inspDialog.showModal()
    window.setTimeout(() => this.inspTitleInput?.focus(), 0)
  }

  private refreshInspProjectOptions() {
    const sel = this.inspProjectSelect
    if (!sel) return
    const active = this.plugin.getActiveProject()?.id ?? ''
    sel.empty()
    sel.createEl('option', {
      text: t('bookshelf.readerInspNoProject'),
      attr: { value: '' },
    })
    for (const p of this.plugin.projects) {
      const opt = sel.createEl('option', {
        text: p.title || p.id,
        attr: { value: p.id },
      })
      if (p.id === active) opt.selected = true
    }
  }

  private closeInspirationDialog() {
    try {
      this.inspDialog?.close()
    } catch {
      /* ignore */
    }
    this.inspDraftSelection = null
  }

  private async saveInspirationDialog() {
    const title = (this.inspTitleInput?.value || '').replace(/\s+/g, ' ').trim()
    if (!title) {
      new Notice(t('bookshelf.readerInspTitleRequired'))
      this.inspTitleInput?.focus()
      return
    }
    if ([...title].length > 200) {
      new Notice(t('bookshelf.readerInspTitleTooLong'))
      this.inspTitleInput?.focus()
      return
    }
    const sel = this.inspDraftSelection
    if (!sel) return
    const body = (this.inspBodyInput?.value || '').trim()
    const category =
      (this.inspTypeInput?.value || '').trim() ||
      t('bookshelf.readerInspirationCat')
    const source =
      this.inspSourceSelect?.value || t('bookshelf.readerInspSourceReading')
    const sourceRef = (this.inspSourceRefInput?.value || '').trim()
    const projectId = this.inspProjectSelect?.value || null
    const remindAt = (this.inspRemindInput?.value || '').trim()
    const inspirationText = body
      ? `${title}\n\n${body}`
      : title
    try {
      const feelingFile = await createFeelingNote(this.app, {
        text: title,
        body,
        project_id: projectId,
        track: 'ans',
        category,
        source,
        source_ref: sourceRef,
        remind_at: remindAt,
      })
      if (!feelingFile) return
      // metadataCache can lag on brand-new notes — brief settle then refresh
      await new Promise<void>((r) => window.setTimeout(r, 80))
      await this.plugin.refreshFromVault()
      const prev = this.annotations.find((a) => a.cfi === sel.cfiRange)
      const ann: FoShelfAnnotation = {
        id: prev?.id || newId('ann'),
        kind: prev?.note ? 'note' : 'highlight',
        cfi: sel.cfiRange,
        text: sel.text.trim(),
        note: prev?.note || '',
        chapter: this.currentChapter || prev?.chapter || '',
        created_at: prev?.created_at || new Date().toISOString(),
        color: prev?.color || 'red',
        inspiration: inspirationText,
        feeling_path: feelingFile.path,
      }
      this.annotations = [
        ann,
        ...this.annotations.filter((a) => a.cfi !== sel.cfiRange),
      ]
      this.paintAnnotations()
      await this.persistAnnotations()
      this.hideSelectionBar()
      this.notesOpen = true
      this.renderNotesList()
      this.syncLayoutPanels()
      this.closeInspirationDialog()
      new Notice(t('bookshelf.readerInspirationSaved'))
    } catch (e) {
      console.warn('fo inspiration', e)
      new Notice(t('bookshelf.readerInspirationFail'))
    }
  }

  private async deleteAnnotation(id: string, opts?: { confirm?: boolean }) {
    const ann = this.annotations.find((a) => a.id === id)
    if (!ann) return false
    if (opts?.confirm !== false) {
      const label =
        ann.kind === 'note'
          ? t('bookshelf.readerDeleteNoteConfirm')
          : t('bookshelf.readerDeleteHighlightConfirm')
      if (!(await confirmFo(this.app, label))) return false
    }
    this.hideUnderlineTip()
    this.annotations = this.annotations.filter((a) => a.id !== id)
    if (this.rendition && ann.cfi) {
      for (const type of ['underline', 'highlight'] as const) {
        try {
          this.rendition.annotations.remove(ann.cfi, type)
        } catch {
          /* ignore */
        }
      }
      this.clearOrphanUnderlineMarks(ann.cfi)
    }
    if (this.editingAnnotationId === id) {
      this.editingAnnotationId = null
    }
    await this.persistAnnotations()
    this.renderNotesList()
    this.syncLayoutPanels()
    new Notice(
      ann.kind === 'note'
        ? t('bookshelf.readerNoteDeleted')
        : t('bookshelf.readerHighlightDeleted'),
    )
    return true
  }

  /** Strip trailing junk so `epubcfi(...)` stays valid for spine.get / display. */
  private sanitizeCfi(raw: string): string {
    const s = (raw || '').trim()
    if (!s) return ''
    // Keep only the balanced epubcfi(...) token (drops trailing corruption like "x").
    const m = s.match(/^epubcfi\(.*\)/)
    if (m) return m[0]
    return s
  }

  private clearDomJumpFlash() {
    try {
      const contents =
        (
          this.rendition as {
            getContents?: () => { document?: Document }[]
          } | null
        )?.getContents?.() || []
      for (const c of contents) {
        const doc = c?.document
        if (!doc) continue
        doc.querySelectorAll('.fo-jump-flash').forEach((el) => {
          el.classList.remove('fo-jump-flash')
          const html = el as HTMLElement
          const saved = html.dataset.foJumpStyle
          if (saved == null) {
            html.style.removeProperty('background')
            return
          }
          let prev: Record<string, string> = {}
          try {
            prev = JSON.parse(saved) as Record<string, string>
          } catch {
            /* ignore */
          }
          html.style.background = prev.background ?? ''
          html.style.outline = prev.outline ?? ''
          html.style.boxShadow = prev.boxShadow ?? ''
          html.style.border = prev.border ?? ''
          delete html.dataset.foJumpStyle
        })
      }
    } catch {
      /* ignore */
    }
  }

  private applyDomJumpFlash(cfi: string, quote?: string) {
    try {
      const contents =
        (
          this.rendition as {
            getContents?: () => {
              document?: Document
              range?: (cfi: string) => Range | null
            }[]
          } | null
        )?.getContents?.() || []
      const idMatch = cfi.match(/\[([^\]]+)\]/)
      const id = idMatch?.[1]
      const needle = (quote || '').trim()
      for (const c of contents) {
        const doc = c?.document
        if (!doc) continue
        let el: Element | null = null
        // Prefer quote match in body (true passage) over CFI element id.
        if (needle && needle.length >= 4) {
          const snippet = needle.slice(0, Math.min(28, needle.length))
          const walker = doc.createTreeWalker(
            doc.body || doc,
            NodeFilter.SHOW_TEXT,
          )
          let node: Node | null
          while ((node = walker.nextNode())) {
            const text = (node.textContent || '').replace(/\s+/g, '')
            const sn = snippet.replace(/\s+/g, '')
            if (text.includes(sn) && node.parentElement) {
              el = node.parentElement
              break
            }
          }
        }
        if (!el && id) {
          el =
            doc.getElementById(id) ||
            doc.querySelector(`[id="${CSS.escape(id)}"]`)
        }
        if (!el && c?.range) {
          try {
            const range = c.range(cfi)
            const common = range?.commonAncestorContainer
            el =
              common?.nodeType === Node.ELEMENT_NODE
                ? (common as Element)
                : common?.parentElement || null
          } catch {
            /* ignore */
          }
        }
        if (el) {
          const html = el as HTMLElement
          // Pale yellow only — no border/outline.
          // 不往 EPUB 文档里注入 <style>（插件不该动态塞样式表），直接上行内样式：
          // 行内样式能压住 EPUB 的普通规则，和原来那张注入表的效果一致。
          if (html.dataset.foJumpStyle == null) {
            html.dataset.foJumpStyle = JSON.stringify({
              background: html.style.background,
              outline: html.style.outline,
              boxShadow: html.style.boxShadow,
              border: html.style.border,
            })
          }
          html.classList.add('fo-jump-flash')
          html.style.background = JUMP_FLASH_BG
          html.style.outline = JUMP_FLASH_OFF
          html.style.boxShadow = JUMP_FLASH_OFF
          html.style.border = JUMP_FLASH_OFF
          try {
            html.scrollIntoView({
              block: 'center',
              behavior: 'smooth',
            })
          } catch {
            /* ignore */
          }
        }
      }
    } catch (e) {
      console.warn('fo jump flash', e)
    }
  }

  private clearJumpMark() {
    if (this.jumpMarkTimer) {
      window.clearTimeout(this.jumpMarkTimer)
      this.jumpMarkTimer = null
    }
    this.clearDomJumpFlash()
    const cfi = this.jumpMarkCfi
    this.jumpMarkCfi = null
    if (this.rendition && cfi) {
      try {
        this.rendition.annotations.remove(cfi, 'highlight')
      } catch {
        /* ignore */
      }
      // Restore durable 划线 marks (remove may have cleared them on same CFI).
      this.paintAnnotations()
    }
  }

  /** Gold flash on the jumped passage; stays until next jump or ~4.5s. */
  private markJumpTarget(cfi: string, quote?: string) {
    if (!this.rendition) return
    const clean = this.sanitizeCfi(cfi) || cfi
    this.clearJumpMark()
    this.jumpMarkCfi = clean
    try {
      this.rendition.annotations.highlight(
        clean,
        { foJump: 1 },
        undefined,
        'fo-jump-mark',
        {
          fill: 'rgba(255, 243, 176, 0.9)',
          'fill-opacity': '0.85',
          'mix-blend-mode': 'multiply',
          stroke: 'none',
        },
      )
    } catch (e) {
      console.warn('fo jump highlight', e)
    }
    this.applyDomJumpFlash(clean, quote)
    this.jumpMarkTimer = window.setTimeout(() => {
      this.clearJumpMark()
    }, 4500)
  }

  private ensureEpubQueuesLive() {
    const rendition = this.rendition as
      | {
          q?: { tick?: (cb: () => void) => unknown; running?: unknown; paused?: boolean; run?: () => unknown }
          manager?: { q?: { tick?: (cb: () => void) => unknown; running?: unknown; paused?: boolean; run?: () => unknown } }
        }
      | null
    if (!rendition) return
    this.patchEpubQueueTick(rendition.q)
    this.patchEpubQueueTick(rendition.manager?.q)
    for (const q of [rendition.q, rendition.manager?.q]) {
      if (!q) continue
      q.running = false
      q.paused = false
      try {
        void q.run?.()
      } catch {
        /* ignore */
      }
    }
  }

  /** Navigate reader to a CFI / href with timeout + chapter fallback. */
  private async displayReaderTarget(
    target?: string,
    fallbacks: string[] = [],
  ): Promise<boolean> {
    if (!this.rendition) return false
    this.ensureEpubQueuesLive()
    const tries = [target, ...fallbacks]
      .map((x) => (x || '').trim())
      .filter(Boolean)
    const seen = new Set<string>()
    for (const raw of tries) {
      const candidate = raw.startsWith('epubcfi(')
        ? this.sanitizeCfi(raw)
        : raw
      if (!candidate || seen.has(candidate)) continue
      seen.add(candidate)
      try {
        await this.withTimeout(
          this.rendition.display(candidate),
          8000,
          'jump',
        )
        return true
      } catch {
        /* try next */
      }
    }
    return false
  }

  private async jumpToAnnotation(ann: FoShelfAnnotation) {
    if (!this.rendition) {
      new Notice(t('bookshelf.readerJumpFail'))
      return
    }
    const cfi = this.sanitizeCfi(ann.cfi)
    const fallbacks: string[] = []
    if (cfi && cfi !== ann.cfi) fallbacks.push(cfi)
    // Chapter label → TOC href (when CFI is broken / stale).
    if (ann.chapter) {
      const hit = this.toc.find(
        (c) =>
          c.label === ann.chapter ||
          c.label.includes(ann.chapter) ||
          ann.chapter.includes(c.label),
      )
      if (hit?.href) fallbacks.push(hit.href)
    }
    // Spine section from CFI when possible.
    if (cfi && this.book) {
      try {
        const section = this.book.spine?.get(cfi)
        if (section?.href) fallbacks.push(section.href)
      } catch {
        /* ignore */
      }
    }
    const target = cfi || ann.cfi
    const ok = await this.displayReaderTarget(target, fallbacks)
    if (!ok) {
      new Notice(t('bookshelf.readerJumpFail'))
      return
    }
    // Persist repaired CFI if sanitize fixed it and jump succeeded.
    if (cfi && cfi !== ann.cfi) {
      ann.cfi = cfi
      void this.persistAnnotations()
      this.paintAnnotations()
    }
    // Let continuous views settle, then mark the passage in the body.
    await new Promise<void>((r) => window.setTimeout(r, 180))
    if (this.rendition) {
      try {
        await this.rendition.display(this.sanitizeCfi(ann.cfi) || target)
      } catch {
        /* already on page */
      }
      await new Promise<void>((r) => window.setTimeout(r, 80))
      this.markJumpTarget(ann.cfi, ann.text)
    }
  }

  private renderNotesList() {
    const list = this.notesListEl
    if (!list) return
    list.empty()
    const rows = this.annotations.filter((a) => {
      if (this.notesFilter === 'all') return true
      return a.kind === this.notesFilter
    })
    const counts = list.parentElement?.querySelector(
      '[data-fo-ann-counts]',
    ) as HTMLElement | null
    if (counts) {
      const h = this.annotations.filter((a) => a.kind === 'highlight').length
      const n = this.annotations.filter((a) => a.kind === 'note').length
      counts.textContent = t('bookshelf.readerAnnCounts', {
        all: String(this.annotations.length),
        h: String(h),
        n: String(n),
      })
    }
    if (!rows.length) {
      list.createDiv({
        cls: 'fo-muted fo-reader-notes-empty',
        text: t('bookshelf.readerNotesEmpty'),
      })
      return
    }
    for (const ann of rows) {
      const card = list.createDiv({ cls: 'fo-reader-ann' })
      const kindRow = card.createDiv({ cls: 'fo-reader-ann-kind-row' })
      kindRow.createEl('i', {
        cls: 'fo-reader-color-dot',
        attr: {
          style: `background:${HL_COLORS[parseHlColor(ann.color)].dot}`,
          'aria-hidden': 'true',
        },
      })
      kindRow.createDiv({
        cls: 'fo-reader-ann-kind',
        text:
          ann.kind === 'note'
            ? t('bookshelf.readerKindNote')
            : t('bookshelf.readerKindHighlight'),
      })
      card.createDiv({ cls: 'fo-reader-ann-text', text: ann.text })
      if (ann.note) {
        card.createDiv({ cls: 'fo-reader-ann-note', text: ann.note })
      }
      if (ann.chapter) {
        card.createDiv({ cls: 'fo-muted', text: ann.chapter })
      }
      const actions = card.createDiv({ cls: 'fo-reader-ann-actions' })
      actions
        .createEl('button', {
          cls: 'fo-btn fo-btn-ghost',
          text: t('bookshelf.readerJump'),
          attr: { type: 'button' },
        })
        .addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          void this.jumpToAnnotation(ann)
        })
      actions
        .createEl('button', {
          cls: 'fo-btn fo-btn-ghost',
          text: t('bookshelf.readerEditNote'),
          attr: { type: 'button' },
        })
        .addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          this.openEditNoteDialog(ann)
        })
      actions
        .createEl('button', {
          cls: 'fo-btn fo-btn-ghost',
          text: t('bookshelf.readerDeleteAnn'),
          attr: { type: 'button' },
        })
        .addEventListener('click', () =>
          void this.deleteAnnotation(ann.id, { confirm: true }),
        )
    }
  }

  private syncLayoutPanels() {
    const layout = this.contentEl.querySelector('.fo-reader-layout')
    if (!layout) return
    layout.classList.toggle('toc-open', this.tocOpen && this.usesEpubEngine())
    layout.classList.toggle(
      'notes-open',
      this.notesOpen && this.usesEpubEngine(),
    )
  }

  private async loadEpubBytes(): Promise<ArrayBuffer | null> {
    if (!this.sourceFile) return null
    const file = this.app.vault.getAbstractFileByPath(this.sourceFile)
    if (!(file instanceof TFile)) return null
    const buf = await this.app.vault.readBinary(file)
    const fmt = (this.format || file.extension || '').toLowerCase()
    if (EPUB_NATIVE.has(fmt)) return buf
    if (EPUB_WRAP.has(fmt)) {
      return wrapTextAsEpub(this.title, buf, fmt === 'markdown' ? 'md' : fmt)
    }
    return null
  }

  /** epub.js queues work on rAF; Obsidian/CDP often starves it — use setTimeout. */
  private patchEpubQueueTick(queue: { tick?: (cb: () => void) => unknown } | null | undefined) {
    if (!queue) return
    queue.tick = (cb: () => void) => {
      window.setTimeout(cb, 0)
      return 0
    }
  }

  private async withTimeout<T>(
    promise: Promise<T>,
    ms: number,
    label: string,
  ): Promise<T> {
    let timer: number | undefined
    try {
      return await Promise.race([
        promise,
        new Promise<T>((_, reject) => {
          timer = window.setTimeout(
            () => reject(new Error(`fo epub timeout: ${label}`)),
            ms,
          )
        }),
      ])
    } finally {
      if (timer) window.clearTimeout(timer)
    }
  }

  private async mountEpub(viewer: HTMLElement) {
    await this.destroyEngine()
    const bytes = await this.loadEpubBytes()
    if (!bytes) {
      viewer.createDiv({
        cls: 'fo-empty',
        text: t('bookshelf.readerMissingOriginal'),
      })
      return
    }
    this.engineActive = true
    this.locationsReady = false
    viewer.addClass('fo-reader-epub--engine')
    const stage = viewer.closest<HTMLElement>('.fo-reader-stage')
    stage?.addClass('fo-reader-stage--epub')

    // Continuous manager needs a non-zero pixel box before renderTo.
    const host = stage || viewer
    const ensureBox = () => {
      const w = Math.max(
        viewer.clientWidth,
        host.clientWidth,
        viewer.parentElement?.clientWidth || 0,
        320,
      )
      const h = Math.max(
        viewer.clientHeight,
        host.clientHeight,
        Math.floor((host.parentElement?.clientHeight || 0) * 0.7),
        420,
      )
      viewer.style.width = `${w}px`
      viewer.style.height = `${h}px`
      return { w, h }
    }
    let { w, h } = ensureBox()
    // Drop stale containers from interrupted mounts so scroll binds to the live one.
    viewer.querySelectorAll('.epub-container').forEach((el) => el.remove())

    const book = ePub(bytes)
    this.book = book
    await book.ready

    const paged = this.prefs.mode === 'paged'
    // continuous + scrolled-doc → wheel/trackpad scrolls the whole book.
    const rendition = book.renderTo(viewer, {
      width: w,
      height: h,
      manager: paged ? 'default' : 'continuous',
      flow: paged ? 'paginated' : 'scrolled-doc',
      spread: 'none',
      allowScriptedContent: false,
    })
    this.rendition = rendition
    // epub.js schedules its queue on rAF; Obsidian often starves it. Switch to
    // setTimeout and re-kick so start/attach actually run.
    const rq = rendition.q as {
      tick?: (cb: () => void) => unknown
      running?: boolean | Promise<unknown>
      paused?: boolean
      run?: () => Promise<unknown>
      clear?: () => void
      _q?: unknown[]
    }
    this.patchEpubQueueTick(rq)
    rq.running = false
    rq.paused = false
    try {
      void rq.run?.()
    } catch {
      /* ignore */
    }

    try {
      await this.withTimeout(
        rendition.started,
        6000,
        'started',
      )
    } catch (e) {
      console.warn('fo epub started', e)
      try {
        if (!epubManager(rendition)) {
          ;(rendition as { start?: () => void }).start?.()
        }
      } catch (err) {
        console.warn('fo epub start fallback', err)
      }
    }

    // Let queued attachTo finish before deciding to render manually.
    await new Promise<void>((r) => window.setTimeout(r, 0))
    await new Promise<void>((r) => window.setTimeout(r, 0))

    let manager = epubManager(rendition)
    this.patchEpubQueueTick(manager?.q)
    // attachTo may still be stuck; ensure stage container exists once.
    if (manager && !manager.container && typeof manager.render === 'function') {
      try {
        // Prevent a late queued attach from creating a second empty container.
        rq.clear?.()
        rq._q = []
        rq.running = false
        manager.render(viewer, { width: w, height: h })
      } catch (err) {
        console.warn('fo epub attach', err)
      }
    }
    manager = epubManager(rendition)
    // Drop duplicate containers only — never remove the manager's live node
    // (it may still be empty before the first section displays).
    if (manager?.container) {
      viewer.querySelectorAll('.epub-container').forEach((el) => {
        if (el !== manager.container) el.remove()
      })
    }
    if (this.book !== book || this.rendition !== rendition) return

    this.applyTypoToRendition()

    const nav = await book.loaded.navigation
    this.toc = flattenToc(nav.toc || [])
    this.renderTocList()

    const onRelocated = (loc: {
      start?: {
        cfi?: string
        href?: string
        percentage?: number
        location?: number
        index?: number
      }
      atEnd?: boolean
    }) => {
      if (this.book !== book || this.rendition !== rendition) return
      const cfi = loc?.start?.cfi || ''
      const href = loc?.start?.href || ''
      const hasPos = !!(
        cfi ||
        href ||
        typeof loc?.start?.index === 'number' ||
        loc?.atEnd
      )
      const pct = this.progressFromLocation(loc)
      const chapter =
        this.toc.find(
          (c) =>
            href &&
            (href.includes(c.href) ||
              c.href.includes(href.split('#')[0])),
        )?.label ||
        href ||
        t('bookshelf.readerChapter')
      // Skip transient empty locations that would clobber % back to 0.
      if (hasPos) this.setProgress(pct, chapter)
      else if (chapter) {
        this.currentChapter = chapter
        if (this.chapterLabel) this.chapterLabel.textContent = chapter
      }
      if (cfi && hasPos) this.scheduleSaveProgress(cfi, href, pct)
    }
    rendition.on('relocated', onRelocated)

    const refreshProgressFromEngine = () => {
      if (this.book !== book || this.rendition !== rendition) return
      try {
        const cur = rendition.currentLocation() as {
          start?: {
            cfi?: string
            href?: string
            percentage?: number
            location?: number
            index?: number
          }
          atEnd?: boolean
        } | null
        if (cur?.start) onRelocated(cur)
      } catch {
        /* ignore */
      }
    }

    const displayTarget = async (target?: string) => {
      await this.withTimeout(
        rendition.display(target),
        10000,
        target ? 'display-target' : 'display',
      )
    }

    try {
      if (this.lastCfi) await displayTarget(this.lastCfi)
      else if (this.lastHref) await displayTarget(this.lastHref)
      else await displayTarget()
    } catch {
      try {
        if (this.lastHref && this.lastCfi) await displayTarget(this.lastHref)
        else await displayTarget()
      } catch (e) {
        console.warn('fo epub display', e)
      }
    }
    if (this.book !== book || this.rendition !== rendition) return
    refreshProgressFromEngine()

    // Defer locations (large books block UI); spine % works immediately.
    window.setTimeout(() => {
      if (this.book !== book) return
      void book.locations
        .generate(1600)
        .then(() => {
          if (this.book !== book) return
          this.locationsReady = true
          refreshProgressFromEngine()
        })
        .catch((e) => console.warn('fo locations', e))
    }, 400)

    this.paintAnnotations()
    // Continuous views finish layout after first paint — re-apply so rects exist.
    window.setTimeout(() => {
      if (this.rendition === rendition) this.paintAnnotations()
    }, 250)

    const resize = () => {
      if (this.rendition !== rendition) return
      try {
        ;({ w, h } = ensureBox())
        if (w > 0 && h > 0) rendition.resize(w, h)
      } catch {
        /* ignore */
      }
    }
    window.setTimeout(resize, 0)
    this.resizeObs = new ResizeObserver(() => resize())
    this.resizeObs.observe(host)

    // Also refresh % while continuous container scrolls (relocated can lag).
    const bindScrollProgress = () => {
      const container = (epubManager(rendition)?.container ||
        viewer.querySelector('.epub-container:not(:empty)') ||
        viewer.querySelector('.epub-container'))
      if (
        !container ||
        (container as HTMLElement & { foProgBound?: boolean }).foProgBound
      ) {
        return
      }
      ;(container as HTMLElement & { foProgBound?: boolean }).foProgBound = true
      container.addEventListener(
        'scroll',
        () => refreshProgressFromEngine(),
        { passive: true },
      )
    }
    bindScrollProgress()
    rendition.on('rendered', () => {
      bindScrollProgress()
      // Re-paint after section attach so 划线 colors survive view recycle.
      window.setTimeout(() => {
        if (this.rendition === rendition) this.paintAnnotations()
      }, 40)
    })

    rendition.on('selected', (cfiRange: string, contents: {
      range?: (cfi: string) => Range | null
      window?: Window
      document?: Document
    }) => {
      let text = ''
      let anchor: PendingSelection['anchor']
      try {
        const range = contents.range?.(cfiRange) || null
        text = range?.toString()?.trim() || ''
        const frame = contents.window?.frameElement as HTMLElement | null
        const rect = range?.getBoundingClientRect?.()
        if (frame && rect && (rect.width || rect.height)) {
          const box = frame.getBoundingClientRect()
          anchor = {
            left: box.left + rect.left,
            top: box.top + rect.top,
            right: box.left + rect.right,
            bottom: box.top + rect.bottom,
          }
        }
      } catch {
        text = ''
      }
      if (!text) return
      this.pending = { cfiRange, text, anchor }
      this.showSelectionBar()
    })

    this.registerDomEvent(viewer, 'keydown', (e: KeyboardEvent) => {
      if (!this.rendition || this.prefs.mode !== 'paged') return
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault()
        void this.rendition.next()
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault()
        void this.rendition.prev()
      }
    })
    viewer.tabIndex = 0
  }

  private tocListEl: HTMLElement | null = null

  private renderTocList() {
    const list = this.tocListEl
    if (!list) return
    list.empty()
    if (!this.toc.length) {
      list.createDiv({
        cls: 'fo-muted',
        text: t('bookshelf.readerTocEmpty'),
      })
      return
    }
    for (const item of this.toc) {
      const row = list.createEl('button', {
        cls: 'fo-reader-toc-item',
        text: item.label,
        attr: {
          type: 'button',
          style: `padding-left:${0.55 + item.depth * 0.75}rem`,
        },
      })
      row.addEventListener('click', () => {
        void this.displayReaderTarget(item.href)
      })
    }
  }

  private bumpFont(delta: number) {
    this.prefs.fontSize = Math.max(
      14,
      Math.min(28, this.prefs.fontSize + delta),
    )
    this.persistPrefs()
    const label = this.contentEl.querySelector('[data-fo-reader-size]')
    if (label) label.textContent = String(this.prefs.fontSize)
    if (this.engineActive) this.applyTypoToRendition()
    const article = this.contentEl.querySelector<HTMLElement>('.fo-reader-article')
    if (article) this.applyTypoToArticle(article)
  }

  private setLineHeight(value: number) {
    this.prefs.lineHeight = Math.max(
      1.5,
      Math.min(2.4, Math.round(value * 10) / 10),
    )
    this.persistPrefs()
    const label = this.contentEl.querySelector('[data-fo-reader-lh]')
    if (label) label.textContent = this.prefs.lineHeight.toFixed(1)
    if (this.engineActive) this.applyTypoToRendition()
    const article = this.contentEl.querySelector<HTMLElement>('.fo-reader-article')
    if (article) this.applyTypoToArticle(article)
  }

  private setTheme(theme: PaperTheme) {
    this.prefs.theme = theme
    this.persistPrefs()
    this.contentEl
      .querySelectorAll('[data-fo-theme]')
      .forEach((el) => {
        el.classList.toggle(
          'is-active',
          el.getAttribute('data-fo-theme') === theme,
        )
      })
    if (this.engineActive) this.applyTypoToRendition()
    const article = this.contentEl.querySelector<HTMLElement>('.fo-reader-article')
    if (article) this.applyTypoToArticle(article)
    const paper = resolveTheme(theme)
    this.contentEl
      .querySelector('.fo-reader')
      ?.setAttribute('data-fo-paper', paper)
  }

  private async setFlowMode(mode: FlowMode) {
    if (this.prefs.mode === mode) return
    this.prefs.mode = mode
    this.persistPrefs()
    // remount engine to apply flow
    if (this.engineActive) await this.render()
    else {
      this.contentEl
        .querySelectorAll('[data-fo-flow]')
        .forEach((el) => {
          el.classList.toggle(
            'is-active',
            el.getAttribute('data-fo-flow') === mode,
          )
        })
    }
  }

  private async render() {
    await this.destroyEngine()
    const root = this.contentEl
    root.empty()
    root.addClass('fo-reader-host')
    this.tocListEl = null
    this.notesListEl = null
    this.selectionBar = null

    const paper = resolveTheme(this.prefs.theme)
    const page = root.createDiv({
      cls: 'fo-reader',
      attr: { 'data-fo-reader': '1', 'data-fo-paper': paper },
    })

    const head = page.createEl('header', { cls: 'fo-reader-masthead' })
    const back = head.createEl('button', {
      cls: 'fo-btn fo-btn-ghost fo-reader-back',
      attr: { type: 'button', 'aria-label': t('bookshelf.readerBack') },
    })
    setIcon(back.createSpan(), 'arrow-left')
    back.createSpan({ text: t('bookshelf.readerBack') })
    back.addEventListener('click', () => {
      void this.plugin.openRoom('bookshelf')
      this.leaf.detach()
    })

    const identity = head.createDiv({ cls: 'fo-reader-identity' })
    identity.createDiv({
      cls: 'fo-eyebrow',
      text: this.format
        ? t('bookshelf.readerSource', {
            format: this.format.toUpperCase(),
          })
        : t('bookshelf.readerTitle'),
    })
    identity.createEl('h1', { text: this.title })
    this.chapterLabel = identity.createDiv({
      cls: 'fo-reader-chapter fo-muted',
      text: t('bookshelf.readerChapter'),
    })

    const loc = head.createDiv({ cls: 'fo-reader-location' })
    loc.createSpan({ text: t('bookshelf.readerProgress') })
    const bar = loc.createDiv({
      cls: 'fo-reader-progress',
      attr: {
        role: 'progressbar',
        'aria-valuemin': '0',
        'aria-valuemax': '100',
        'aria-valuenow': '0',
      },
    })
    this.progressFill = bar.createDiv({ cls: 'fo-reader-progress-fill' })
    // 进度初值由 CSS 的 .fo-reader-progress-fill（width: var(--progress, 0%)）兜住，
    // 这里不再写死行内样式 —— 社区目录的审核不认「直接写样式」。
    this.progressLabel = loc.createEl('b', { text: '0%' })

    const tools = page.createDiv({ cls: 'fo-reader-toolbar' })

    if (this.usesEpubEngine()) {
      const tocBtn = tools.createEl('button', {
        cls:
          'fo-btn fo-btn-ghost' + (this.tocOpen ? ' is-active' : ''),
        text: t('bookshelf.readerToc'),
        attr: { type: 'button', 'data-fo-reader-toc-btn': '1' },
      })
      tocBtn.addEventListener('click', () => {
        this.tocOpen = !this.tocOpen
        tocBtn.classList.toggle('is-active', this.tocOpen)
        this.syncLayoutPanels()
      })
      const notesBtn = tools.createEl('button', {
        cls:
          'fo-btn fo-btn-ghost' + (this.notesOpen ? ' is-active' : ''),
        text: t('bookshelf.readerExcerpts'),
        attr: { type: 'button', 'data-fo-reader-notes-btn': '1' },
      })
      notesBtn.addEventListener('click', () => {
        this.notesOpen = !this.notesOpen
        notesBtn.classList.toggle('is-active', this.notesOpen)
        this.syncLayoutPanels()
      })
    }

    tools
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: 'A−',
        attr: { type: 'button' },
      })
      .addEventListener('click', () => this.bumpFont(-1))
    tools.createSpan({
      cls: 'fo-reader-size',
      text: String(this.prefs.fontSize),
      attr: { 'data-fo-reader-size': '1' },
    })
    tools
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: 'A+',
        attr: { type: 'button' },
      })
      .addEventListener('click', () => this.bumpFont(1))

    const lh = tools.createDiv({ cls: 'fo-reader-lh' })
    lh.createSpan({ text: t('bookshelf.readerLineHeight') })
    const range = lh.createEl('input', {
      attr: {
        type: 'range',
        min: '15',
        max: '24',
        step: '1',
        value: String(Math.round(this.prefs.lineHeight * 10)),
      },
    })
    const lhLabel = lh.createSpan({
      text: this.prefs.lineHeight.toFixed(1),
      attr: { 'data-fo-reader-lh': '1' },
    })
    range.addEventListener('input', () => {
      const v = Number(range.value) / 10
      lhLabel.textContent = v.toFixed(1)
      this.setLineHeight(v)
    })

    const themes = tools.createDiv({
      cls: 'fo-reader-themes',
      attr: { role: 'group', 'aria-label': t('bookshelf.readerTheme') },
    })
    for (const theme of ['paper', 'soft', 'night', 'auto'] as PaperTheme[]) {
      const b = themes.createEl('button', {
        cls:
          'fo-btn fo-btn-ghost fo-reader-theme' +
          (this.prefs.theme === theme ? ' is-active' : ''),
        text: t(`bookshelf.readerTheme_${theme}`),
        attr: { type: 'button', 'data-fo-theme': theme },
      })
      b.addEventListener('click', () => this.setTheme(theme))
    }

    if (this.usesEpubEngine()) {
      const flow = tools.createDiv({ cls: 'fo-reader-flow' })
      for (const mode of ['scroll', 'paged'] as FlowMode[]) {
        const b = flow.createEl('button', {
          cls:
            'fo-btn fo-btn-ghost' +
            (this.prefs.mode === mode ? ' is-active' : ''),
          text:
            mode === 'scroll'
              ? t('bookshelf.readerFlowScroll')
              : t('bookshelf.readerFlowPaged'),
          attr: { type: 'button', 'data-fo-flow': mode },
        })
        b.addEventListener('click', () => void this.setFlowMode(mode))
      }

      if (this.prefs.mode === 'paged') {
        const pages = tools.createDiv({ cls: 'fo-reader-page-btns' })
        pages
          .createEl('button', {
            cls: 'fo-btn fo-btn-ghost',
            text: '‹',
            attr: { type: 'button', 'aria-label': 'prev' },
          })
          .addEventListener('click', () => void this.rendition?.prev())
        pages
          .createEl('button', {
            cls: 'fo-btn fo-btn-ghost',
            text: '›',
            attr: { type: 'button', 'aria-label': 'next' },
          })
          .addEventListener('click', () => void this.rendition?.next())
      }
    }

    if (this.format === 'pdf' && this.sourceFile) {
      const modeWrap = tools.createDiv({ cls: 'fo-reader-modes' })
      const textBtn = modeWrap.createEl('button', {
        cls:
          'fo-btn fo-btn-ghost' +
          (this.pdfMode === 'text' ? ' is-active' : ''),
        text: t('bookshelf.readerModeText'),
        attr: { type: 'button' },
      })
      const origBtn = modeWrap.createEl('button', {
        cls:
          'fo-btn fo-btn-ghost' +
          (this.pdfMode === 'original' ? ' is-active' : ''),
        text: t('bookshelf.readerModeOriginal'),
        attr: { type: 'button' },
      })
      textBtn.addEventListener('click', () => {
        this.pdfMode = 'text'
        void this.render()
      })
      origBtn.addEventListener('click', () => {
        this.pdfMode = 'original'
        void this.render()
      })
    }

    // Toolbar 「笔记」 removed — use selection 添加笔记 + 摘录 panel instead.

    const layout = page.createDiv({
      cls: 'fo-reader-layout',
      attr: { 'data-fo-reader-layout': '1' },
    })

    if (this.usesEpubEngine()) {
      const tocPanel = layout.createDiv({
        cls: 'fo-reader-toc',
        attr: { 'data-fo-reader-toc': '1' },
      })
      tocPanel.createEl('h2', { text: t('bookshelf.readerToc') })
      this.tocListEl = tocPanel.createDiv({ cls: 'fo-reader-toc-list' })
    }

    const stage = layout.createDiv({
      cls: 'fo-reader-stage',
      attr: { 'data-fo-reader-stage': '1' },
    })
    this.scrollEl = stage

    // Selection popup (一息-like vertical menu · FO warm paper, no product-copy).
    this.selectionBar = stage.createDiv({
      cls: 'fo-reader-selmenu is-hidden',
      attr: {
        'data-fo-reader-selbar': '1',
        role: 'menu',
        'aria-label': t('bookshelf.readerSelMenu'),
      },
    })
    this.selectionBar.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    const addMenuItem = (
      label: string,
      onClick: () => void,
      opts?: { color?: FoHighlightColor },
    ) => {
      const btn = this.selectionBar!.createEl('button', {
        cls: 'fo-reader-selmenu-item',
        attr: { type: 'button', role: 'menuitem' },
      })
      if (opts?.color) {
        btn.createEl('i', {
          cls: 'fo-reader-color-dot',
          attr: {
            style: `background:${HL_COLORS[opts.color].dot}`,
            'aria-hidden': 'true',
          },
        })
      }
      btn.createSpan({ text: label })
      btn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        onClick()
      })
      return btn
    }
    for (const color of Object.keys(HL_COLORS) as FoHighlightColor[]) {
      addMenuItem(
        t('bookshelf.readerHlWith', {
          color: t(HL_COLORS[color].labelKey),
        }),
        () => void this.addAnnotation('highlight', color),
        { color },
      )
    }
    addMenuItem(t('bookshelf.readerAddNote'), () => this.openAddNoteDialog())
    addMenuItem(t('bookshelf.readerSaveInspiration'), () =>
      this.openCaptureInspirationDialog(),
    )
    // 存为素材 / 问 AI / 拆解本段 — omit (no FO feature / removed).

    // Hover tip for underlined passages (note · 灵感).
    this.underlineTip = stage.createDiv({
      cls: 'fo-reader-ul-tip is-hidden',
      attr: { role: 'tooltip', 'data-fo-reader-ul-tip': '1' },
    })
    this.underlineTip.addEventListener('pointerenter', () => {
      if (this.tipHideTimer) {
        window.clearTimeout(this.tipHideTimer)
        this.tipHideTimer = null
      }
    })
    this.underlineTip.addEventListener('pointerleave', () => {
      this.scheduleHideUnderlineTip()
    })

    // 添加笔记 + 捕捉灵感 dialogs (一息-like · FO warm paper, no product copy).
    this.mountNoteDialog(stage)
    this.mountInspirationDialog(stage)

    this.registerDomEvent(activeDocument, 'pointerdown', (e) => {
      if (this.noteDialog?.open || this.inspDialog?.open) return
      if (!this.selectionBar || this.selectionBar.hasClass('is-hidden')) return
      if (this.selectionBar.contains(e.target as Node)) return
      this.hideSelectionBar()
    })

    if (this.usesEpubEngine()) {
      const notesPanel = layout.createDiv({
        cls: 'fo-reader-notes',
        attr: { 'data-fo-reader-notes': '1' },
      })
      const notesHead = notesPanel.createDiv({ cls: 'fo-reader-notes-head' })
      notesHead.createEl('h2', { text: t('bookshelf.readerExcerpts') })
      notesHead.createDiv({
        cls: 'fo-muted',
        attr: { 'data-fo-ann-counts': '1' },
      })
      const filters = notesPanel.createDiv({ cls: 'fo-reader-notes-filters' })
      for (const f of ['all', 'highlight', 'note'] as const) {
        const label =
          f === 'all'
            ? t('bookshelf.readerFilterAll')
            : f === 'highlight'
              ? t('bookshelf.readerKindHighlight')
              : t('bookshelf.readerKindNote')
        const b = filters.createEl('button', {
          cls:
            'fo-btn fo-btn-ghost' +
            (this.notesFilter === f ? ' is-active' : ''),
          text: label,
          attr: { type: 'button' },
        })
        b.addEventListener('click', () => {
          this.notesFilter = f
          filters
            .querySelectorAll('button')
            .forEach((el) => el.classList.remove('is-active'))
          b.classList.add('is-active')
          this.renderNotesList()
        })
      }
      this.notesListEl = notesPanel.createDiv({ cls: 'fo-reader-notes-list' })
      this.renderNotesList()
    }

    this.syncLayoutPanels()

    if (this.format === 'pdf' && this.pdfMode === 'original' && this.sourceFile) {
      const file = this.app.vault.getAbstractFileByPath(this.sourceFile)
      if (file instanceof TFile) {
        const url = this.app.vault.getResourcePath(file)
        stage.createEl('iframe', {
          cls: 'fo-reader-pdf',
          attr: { src: url, title: this.title },
        })
      } else {
        stage.createDiv({
          cls: 'fo-empty',
          text: t('bookshelf.readerMissingOriginal'),
        })
      }
      stage.addEventListener('scroll', () => this.updateScrollProgress(), {
        passive: true,
      })
    } else if (this.usesEpubEngine()) {
      const viewer = stage.createDiv({
        cls: 'fo-reader-epub',
        attr: { 'data-fo-reader-epub': '1' },
      })
      try {
        await this.mountEpub(viewer)
      } catch (e) {
        console.error(e)
        viewer.empty()
        viewer.createDiv({
          cls: 'fo-empty',
          text: t('bookshelf.readerEpubFail'),
        })
        // fallback article
        const article = stage.createDiv({ cls: 'fo-reader-article' })
        this.applyTypoToArticle(article)
        await MarkdownRenderer.render(
          this.app,
          this.body || t('bookshelf.readerEmptyBody'),
          article,
          this.notePath,
          this,
        )
      }
    } else {
      stage.addEventListener('scroll', () => this.updateScrollProgress(), {
        passive: true,
      })
      const article = stage.createDiv({
        cls: 'fo-reader-article',
        attr: { 'data-fo-reader-article': '1' },
      })
      this.applyTypoToArticle(article)
      await MarkdownRenderer.render(
        this.app,
        this.body?.trim() ? this.body : t('bookshelf.readerEmptyBody'),
        article,
        this.notePath,
        this,
      )
      window.requestAnimationFrame(() => this.updateScrollProgress())
    }
  }
}

/** Open (or focus) the FO in-app reader for a shelf note. */
export async function openBookshelfReader(
  plugin: FreedivingOsPlugin,
  notePath: string,
): Promise<void> {
  const payload = await loadReaderPayload(plugin, notePath)
  if (!payload) {
    new Notice(t('bookshelf.readerMissing'))
    return
  }
  const { workspace } = plugin.app
  const existing = workspace.getLeavesOfType(VIEW_TYPE_FO_READER)
  let leaf = existing[0] ?? null
  if (!leaf) {
    leaf = workspace.getLeaf('tab')
  }
  await leaf.setViewState({
    type: VIEW_TYPE_FO_READER,
    active: true,
    state: { notePath, title: payload.title } satisfies FoReaderState,
  })
  void workspace.revealLeaf(leaf)
  const view = leaf.view
  if (view instanceof BookshelfReaderView) {
    await view.setState(
      { notePath, title: payload.title },
      { history: false },
    )
  }
}
