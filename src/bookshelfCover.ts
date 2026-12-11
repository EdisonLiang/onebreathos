import type { App, TFile } from 'obsidian'
import ePub from 'epubjs'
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

/** Extract EPUB cover into `65-书架/封面/` and return vault path (or null). */
export async function extractEpubCoverToVault(
  app: App,
  epubPath: string,
  title: string,
): Promise<string | null> {
  if (!licenseGate('extractCover')) return null
  const file = app.vault.getAbstractFileByPath(epubPath)
  if (!file || !('extension' in file)) return null
  try {
    const buf = await app.vault.readBinary(file as TFile)
    const book = ePub(buf)
    await book.ready
    const coverUrl = await book.coverUrl()
    if (!coverUrl) {
      await book.destroy()
      return null
    }
    const res = await fetch(coverUrl)
    const bytes = await res.arrayBuffer()
    const ct = res.headers.get('content-type') || ''
    const ext = ct.includes('png')
      ? 'png'
      : ct.includes('webp')
        ? 'webp'
        : 'jpg'
    await ensureFolder(app, COVERS)
    const dest = `${COVERS}/${sanitizeFileName(title)}.${ext}`
    const existing = app.vault.getAbstractFileByPath(dest)
    if (existing) await app.vault.delete(existing)
    await app.vault.createBinary(dest, bytes)
    try {
      URL.revokeObjectURL(coverUrl)
    } catch {
      /* ignore */
    }
    await book.destroy()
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
  if (note && 'extension' in note) {
    try {
      await app.fileManager.processFrontMatter(note as TFile, (fm) => {
        fm.cover_file = path
      })
    } catch {
      /* ignore */
    }
  }
  return path
}
