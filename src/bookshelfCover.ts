import { requestUrl, TFile, type App } from 'obsidian'
import ePub, { type Book } from 'epubjs'
import { FOLDERS, sanitizeFileName } from './paths'
import { licenseGate } from './license'

const COVERS = `${FOLDERS.bookshelf}/封面`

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

/**
 * epub.js 没把封面路径写进类型定义 —— 按它内部的 book.cover 取（就是
 * archive.getBlob() 需要的 zip 内路径）。
 */
function epubCoverPath(book: Book): string | null {
  const cover = (book as unknown as { cover?: unknown }).cover
  return typeof cover === 'string' && cover ? cover : null
}

/**
 * 取封面原始字节。
 *
 * epub.js 给的 coverUrl 是 blob: URL —— Obsidian 的网络约定是不用 fetch，
 * 而 requestUrl 也不认 blob:。归档 epub 直接从 zip 里读；非归档 epub（给的是
 * http 地址）才退回 requestUrl。
 */
async function readEpubCoverBytes(
  book: Book,
  coverUrl: string,
): Promise<ArrayBuffer> {
  const path = epubCoverPath(book)
  if (path && book.archive) {
    const blob = await book.archive.getBlob(path)
    return await blob.arrayBuffer()
  }
  const res = await requestUrl({ url: coverUrl, throw: false })
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`cover fetch failed: ${res.status}`)
  }
  return res.arrayBuffer
}

/** Extract EPUB cover into `65-书架/封面/` and return vault path (or null). */
export async function extractEpubCoverToVault(
  app: App,
  epubPath: string,
  title: string,
): Promise<string | null> {
  if (!licenseGate('extractCover')) return null
  const file = app.vault.getAbstractFileByPath(epubPath)
  if (!(file instanceof TFile)) return null
  try {
    const buf = await app.vault.readBinary(file)
    const book = ePub(buf)
    await book.ready
    const coverUrl = await book.coverUrl()
    if (!coverUrl) {
      book.destroy()
      return null
    }
    const bytes = await readEpubCoverBytes(book, coverUrl)
    const lower = (epubCoverPath(book) ?? '').toLowerCase()
    const ext = lower.endsWith('.png')
      ? 'png'
      : lower.endsWith('.webp')
        ? 'webp'
        : 'jpg'
    await ensureFolder(app, COVERS)
    const dest = `${COVERS}/${sanitizeFileName(title)}.${ext}`
    const existing = app.vault.getAbstractFileByPath(dest)
    if (existing) await app.fileManager.trashFile(existing)
    await app.vault.createBinary(dest, bytes)
    try {
      URL.revokeObjectURL(coverUrl)
    } catch {
      /* ignore */
    }
    book.destroy()
    return dest
  } catch (e) {
    console.warn('fo cover extract', e)
    return null
  }
}

/** If note has epub source but no cover_file, try extract and write frontmatter. */
export async function ensureShelfCover(
  app: App,
  notePath: string,
  sourceFile: string | null,
  format: string | null,
  title: string,
  coverFile: string | null,
): Promise<string | null> {
  if (!licenseGate('ensureCover')) return null
  if (coverFile && app.vault.getAbstractFileByPath(coverFile)) return coverFile
  if (!sourceFile || (format || '').toLowerCase() !== 'epub') return coverFile
  const path = await extractEpubCoverToVault(app, sourceFile, title)
  if (!path) return coverFile
  const note = app.vault.getAbstractFileByPath(notePath)
  if (note instanceof TFile) {
    try {
      await app.fileManager.processFrontMatter(note, (fm: Record<string, unknown>) => {
        fm.cover_file = path
      })
    } catch {
      /* ignore */
    }
  }
  return path
}
