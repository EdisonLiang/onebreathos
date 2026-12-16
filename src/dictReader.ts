import { Notice, TFile, type App } from 'obsidian'
import type FreedivingOsPlugin from './main'
import { FOLDERS, sanitizeFileName } from './paths'
import { hydrateDictEntry } from './dictMcp'
import type { DictEntry } from './resourcesRoom'
import { t } from './i18n'

/**
 * 词典词条的全屏阅读。
 *
 * 复用书架那套阅读器（freediving-os-reader）：正文写成一份 markdown 副本，
 * 阅读器用 Obsidian 的 MarkdownRenderer 渲染它，划线与阅读进度照常写回这份笔记。
 *
 * 副本放在词典缓存下面，**不进 65-书架** —— 书架房间会平铺扫那个目录，
 * 词典条目不是「书」，混进去会让书架多出一堆看不懂的条目。
 */
export const DICT_READER_FOLDER = `${FOLDERS.dictCache}/阅读`

/**
 * `[[concept/xxx|标签]]` → `标签`。
 *
 * 阅读器里没有 wiki 处理器，这些链接会变成指向不存在笔记的断链 ——
 * 全屏阅读要的是干净的正文，不是断掉的引用。
 */
function plainWikilinks(md: string): string {
  return md.replace(
    /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,
    (_m, slug: string, label?: string) => {
      const text = (label ?? slug.split('/').pop() ?? slug).trim()
      return text || slug
    },
  )
}

function yamlEscape(value: string): string {
  if (/[:#{}[\],&*?|>!%@`'"\\]/.test(value) || /^\s|\s$/.test(value)) {
    return JSON.stringify(value)
  }
  return value
}

async function ensureFolder(app: App, path: string): Promise<void> {
  const parts = path.split('/').filter(Boolean)
  let cur = ''
  for (const part of parts) {
    cur = cur ? `${cur}/${part}` : part
    if (app.vault.getAbstractFileByPath(cur)) continue
    try {
      await app.vault.createFolder(cur)
    } catch {
      /* 并发创建时可能已经在了 */
    }
  }
}

/**
 * 副本笔记的路径。
 *
 * 同名同页 → 覆盖原来那份（进度与划线留着）；
 * 同名不同页 → 加序号另开一份，不覆盖别人的阅读记录。
 */
async function uniqueNotePath(
  app: App,
  title: string,
  slug: string,
): Promise<string> {
  const base = `${DICT_READER_FOLDER}/${sanitizeFileName(title)}.md`
  const existing = app.vault.getAbstractFileByPath(base)
  if (!(existing instanceof TFile)) return base
  let raw = ''
  try {
    raw = await app.vault.read(existing)
  } catch {
    raw = ''
  }
  if (raw.includes(`fo_slug: ${slug}`)) return base
  for (let i = 2; i < 200; i++) {
    const p = `${DICT_READER_FOLDER}/${sanitizeFileName(title)}-${i}.md`
    if (!app.vault.getAbstractFileByPath(p)) return p
  }
  return `${DICT_READER_FOLDER}/${sanitizeFileName(title)}-${Date.now()}.md`
}

/** 把一条词条的正文写成阅读器能读的 markdown 笔记。 */
export async function writeDictReaderNote(
  app: App,
  opts: { slug: string; title: string; body: string },
): Promise<string> {
  await ensureFolder(app, DICT_READER_FOLDER)
  const md = [
    '---',
    `title: ${yamlEscape(opts.title)}`,
    `fo_slug: ${yamlEscape(opts.slug)}`,
    'fo_annotations: []',
    '---',
    '',
    plainWikilinks(opts.body).trim(),
    '',
  ].join('\n')
  const path = await uniqueNotePath(app, opts.title, opts.slug)
  const existing = app.vault.getAbstractFileByPath(path)
  if (existing instanceof TFile) {
    await app.vault.modify(existing, md)
  } else {
    await app.vault.create(path, md)
  }
  return path
}

/**
 * 打开一条词条的全屏阅读。
 *
 * 正文还没落地时先补全（顺带把 pages/<slug>.json 缓存写好），再落副本、开阅读器。
 */
export async function openDictPageReader(
  plugin: FreedivingOsPlugin,
  opts: { slug: string; title: string; entry: DictEntry },
): Promise<boolean> {
  let body = opts.entry.body || ''
  if (body.trim().length < 80) {
    try {
      const next = await hydrateDictEntry(plugin, opts.entry)
      body = next.body || body
    } catch {
      /* 离线：手上有什么算什么 */
    }
  }
  if (!body.trim()) {
    new Notice(t('resources.dictFullscreenEmpty'))
    return false
  }
  try {
    const path = await writeDictReaderNote(plugin.app, {
      slug: opts.slug,
      title: opts.title,
      body,
    })
    await plugin.openBookshelfReader(path)
    return true
  } catch (e) {
    new Notice(
      t('resources.dictFullscreenFail', {
        err: e instanceof Error ? e.message : String(e),
      }),
    )
    return false
  }
}
