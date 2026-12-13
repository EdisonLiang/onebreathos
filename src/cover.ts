import type { MarkdownPostProcessorContext } from 'obsidian'
import { t } from './i18n'
import { fmStr } from './frontmatter'
import { COVER_SEARCH_FOLDERS } from './paths'
import { findFileByName } from './vaultScan'
import type FreedivingOsPlugin from './main'

const COVER_CLASS = 'fo-note-cover'
const COVER_KEYS = ['cover', '封面', 'banner', '横幅'] as const
const TITLE_KEYS = ['title', '标题', 'name', '项目名称'] as const
const SUBTITLE_KEYS = ['subtitle', '副标题', 'tagline', '一句话', 'summary', '简介'] as const

function hasOwn(object: object | null | undefined, key: string): boolean {
  return Boolean(object) && Object.prototype.hasOwnProperty.call(object, key)
}

function firstDefined(
  object: Record<string, unknown> | null | undefined,
  keys: readonly string[],
): unknown {
  if (!object) return null
  for (const key of keys) {
    if (hasOwn(object, key) && object[key] != null) return object[key]
  }
  return null
}

function scalar(value: unknown): string {
  if (Array.isArray(value)) return value.length ? scalar(value[0]) : ''
  if (value && typeof value === 'object') {
    const o = value as { path?: string; url?: string; name?: string }
    if (typeof o.path === 'string') return o.path
    if (typeof o.url === 'string') return o.url
    if (typeof o.name === 'string') return o.name
    return ''
  }
  return value == null ? '' : fmStr(value)
}

function escapeCssUrl(value: string): string {
  return scalar(value)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/[\r\n\f]/g, '')
}

function cleanCoverLink(value: string): string {
  let text = scalar(value).trim()
  const embed = text.match(/^!\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]$/)
  if (embed) return embed[1].trim()
  const wiki = text.match(/^\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]$/)
  if (wiki) return wiki[1].trim()
  const markdown = text.match(/^!\[[^\]]*]\((.+?)(?:\s+["'][^"']*["'])?\)$/)
  if (markdown) text = markdown[1]
  return text.replace(/^<|>$/g, '').trim()
}

function normalizePosition(value: unknown): string {
  const raw = scalar(value).trim().toLowerCase()
  if (!raw) return 'center'
  const tokens = raw.split(/\s+/)
  if (tokens.length > 2) return 'center'
  const safe = tokens.every(
    (token) =>
      /^(?:left|center|right|top|bottom)$/.test(token) ||
      /^\d{1,3}(?:\.\d+)?%$/.test(token),
  )
  if (!safe) return 'center'
  return tokens.join(' ')
}

function normalizeHeight(value: unknown): string {
  const parsed = Number.parseFloat(scalar(value))
  if (!Number.isFinite(parsed)) return ''
  return `${Math.min(520, Math.max(160, parsed))}px`
}

function coverHost(sizer: Element): Element {
  return sizer.querySelector(':scope > .mod-header') || sizer
}

/**
 * 一息-like Markdown cover: show image from frontmatter cover / 封面 / banner / 横幅
 * at the top of reading view when「Markdown 封面」is enabled.
 */
export class CoverController {
  private documents = new Set<Document>()
  private destroyed = false

  constructor(private plugin: FreedivingOsPlugin) {}

  isEnabled(): boolean {
    return this.plugin.data.coverEnabled !== false
  }

  async setEnabled(enabled: boolean): Promise<void> {
    this.plugin.data.coverEnabled = Boolean(enabled)
    if (!enabled) this.cleanup()
    else this.applyOpenViews()
    await this.plugin.saveSettings()
  }

  resolveCoverUrl(value: unknown, sourcePath: string): string {
    const raw = scalar(value).trim()
    if (!raw) return ''
    if (/^(?:app:|blob:|data:image\/)/i.test(raw)) return raw
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || /^\/\//.test(raw)) return ''

    const linkPath = cleanCoverLink(raw)
    if (!linkPath) return ''
    const metadataCache = this.plugin.app.metadataCache
    let destination = metadataCache.getFirstLinkpathDest(linkPath, sourcePath)
    if (!destination && linkPath.includes('/')) {
      // 兜底：frontmatter 里的路径写错了，但同名文件在插件自有目录里找得到。
      // （以前是 `vault.getFiles()` 全库按文件名找 —— 等于把整个库的文件名清单交出去。）
      const name = linkPath.split('/').pop() ?? ''
      const sourceDir = sourcePath.includes('/')
        ? sourcePath.slice(0, sourcePath.lastIndexOf('/'))
        : ''
      destination = findFileByName(this.plugin.app, name, [
        ...(sourceDir ? [sourceDir] : []),
        ...COVER_SEARCH_FOLDERS,
      ])
    }
    if (destination && typeof this.plugin.app.vault.getResourcePath === 'function') {
      return this.plugin.app.vault.getResourcePath(destination)
    }
    return ''
  }

  process(element: HTMLElement, context: MarkdownPostProcessorContext): void {
    if (!this.isEnabled() || !element || !context) return
    if (element.closest?.('.internal-embed, .markdown-embed, .popover')) return

    const sourcePath = scalar(context.sourcePath).trim()
    if (!sourcePath) return
    const cache = this.plugin.app.metadataCache.getCache(sourcePath)
    const frontmatter = cache?.frontmatter
    if (!frontmatter) return

    const rawCover = firstDefined(frontmatter, COVER_KEYS)
    const coverUrl = this.resolveCoverUrl(rawCover, sourcePath)
    if (!coverUrl) return

    const place = (attempt = 0) => {
      if (this.destroyed || !this.isEnabled()) return
      const preview = element.closest?.('.markdown-preview-view')
      const previewSizer = preview?.querySelector('.markdown-preview-sizer')
      if (!previewSizer) {
        if (attempt < 20) {
          window.requestAnimationFrame(() => place(attempt + 1))
        }
        return
      }
      if (
        preview?.closest(
          '.internal-embed, .markdown-embed, .popover, .hover-popover',
        )
      ) {
        return
      }
      this.insertCover(
        coverHost(previewSizer),
        preview,
        sourcePath,
        frontmatter,
        coverUrl,
      )
    }
    place()
  }

  insertCover(
    host: Element,
    preview: Element | null,
    sourcePath: string,
    frontmatter: Record<string, unknown>,
    coverUrl: string,
  ): void {
    if (!host) return

    const existing = (preview || host).querySelector<HTMLElement>(
      `.${COVER_CLASS}[data-fo-managed="true"]`,
    )
    const signature = JSON.stringify([
      coverUrl,
      scalar(firstDefined(frontmatter, ['cover_position', '封面位置', 'banner_position'])),
      scalar(firstDefined(frontmatter, ['cover_height', '封面高度', 'banner_height'])),
      scalar(firstDefined(frontmatter, TITLE_KEYS)),
      scalar(firstDefined(frontmatter, SUBTITLE_KEYS)),
    ])
    if (
      existing &&
      existing.dataset.foSource === sourcePath &&
      existing.parentElement === host &&
      existing.dataset.foSignature === signature
    ) {
      return
    }
    existing?.remove()

    const doc = host.ownerDocument
    if (!doc) return
    this.documents.add(doc)

    const title =
      scalar(firstDefined(frontmatter, TITLE_KEYS)).trim() ||
      sourcePath.split('/').pop()?.replace(/\.md$/i, '') ||
      t('cover.fallbackTitle')
    const subtitle = scalar(firstDefined(frontmatter, SUBTITLE_KEYS)).trim()
    const position = normalizePosition(
      firstDefined(frontmatter, ['cover_position', '封面位置', 'banner_position']),
    )
    const height = normalizeHeight(
      firstDefined(frontmatter, ['cover_height', '封面高度', 'banner_height']),
    )

    // 用 Obsidian 的 DOM helper 建元素（跨 document 由 DOM 自动 adopt）。
    const cover = createEl('section', {
      cls: COVER_CLASS,
      attr: {
        'aria-label': `${title}封面`,
        'data-fo-managed': 'true',
        'data-fo-source': sourcePath,
        'data-fo-signature': signature,
      },
    })
    cover.style.setProperty('--fo-cover-image', `url("${escapeCssUrl(coverUrl)}")`)
    cover.style.setProperty('--fo-cover-position', position)
    if (height) cover.style.setProperty('--fo-cover-height', height)

    const kicker = createSpan({
      cls: 'fo-note-cover__kicker',
      text: t('cover.kicker'),
    })
    cover.appendChild(kicker)

    const titleEl = createEl('h1', {
      cls: 'fo-note-cover__title',
      text: title,
    })
    cover.appendChild(titleEl)

    if (subtitle) {
      const sub = createEl('p', {
        cls: 'fo-note-cover__subtitle',
        text: subtitle,
      })
      cover.appendChild(sub)
    }

    host.insertBefore(cover, host.firstChild)
    preview?.classList.add('fo-has-note-cover')
  }

  cleanup(): void {
    for (const doc of this.documents) {
      if (!doc) continue
      for (const cover of Array.from(
        doc.querySelectorAll<HTMLElement>(`.${COVER_CLASS}[data-fo-managed="true"]`),
      )) {
        const preview = cover.closest('.markdown-preview-view')
        cover.remove()
        preview?.classList.remove('fo-has-note-cover')
      }
    }
  }

  applyOpenViews(): void {
    const { workspace } = this.plugin.app
    workspace.iterateAllLeaves((leaf) => {
      const view = leaf.view as {
        getViewType?: () => string
        file?: { path: string }
        previewMode?: { renderer?: { previewEl?: HTMLElement } }
        containerEl?: HTMLElement
      }
      if (view?.getViewType?.() !== 'markdown') return
      const path = view.file?.path
      if (!path) return
      const preview =
        view.previewMode?.renderer?.previewEl ||
        view.containerEl?.querySelector('.markdown-preview-view')
      if (!preview) return
      const sizer = preview.querySelector('.markdown-preview-sizer')
      if (!sizer) return
      const cache = this.plugin.app.metadataCache.getCache(path)
      const frontmatter = cache?.frontmatter
      if (!frontmatter) return
      const rawCover = firstDefined(frontmatter, COVER_KEYS)
      const coverUrl = this.resolveCoverUrl(rawCover, path)
      if (!coverUrl) return
      this.insertCover(coverHost(sizer), preview, path, frontmatter, coverUrl)
    })
  }

  destroy(): void {
    this.destroyed = true
    this.cleanup()
    this.documents.clear()
  }
}
