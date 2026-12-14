import { TFile, type App } from 'obsidian'
import { FOLDERS, newId, sanitizeFileName } from './paths'
import { fmStr } from './frontmatter'
import { filesUnder } from './vaultScan'
import { loadBookshelfNotes, type FoBookshelfNote } from './notes'
import { isReadableSchema } from './schema'
import { licenseGate } from './license'
import { withCacheSettled, withDeleteSettled } from './cacheSettle'
import { FO_SCHEMA } from './types'

export const NOTEBOOK_META = `${FOLDERS.notebook}/_categories.json`

export type NotebookCategory = {
  id: string
  title: string
}

export type NotebookNote = {
  id: string
  path: string
  title: string
  body: string
  categoryId: string
  tags: string[]
  /** Linked FO training project id (frontmatter `project_id`) */
  projectId: string | null
  /** Optional linked bookshelf note path */
  shelfPath: string | null
  /** Synced from bookshelf `fo_annotations[].id` when present */
  annId: string | null
  /** Optional book excerpt / 摘录 */
  excerpt: string | null
  createdAt: string
  updatedAt: string
  wordCount: number
}

export type NotebookShelfExcerpt = {
  id: string
  kind: 'note' | 'highlight'
  text: string
  thought: string
  chapter: string
  createdAt: string
  color?: string
}

/** Indexed bookshelf reader annotation surfaced in 读书笔记. */
export type ShelfReadingNote = {
  annId: string
  shelfPath: string
  bookTitle: string
  kind: 'note' | 'highlight'
  text: string
  thought: string
  chapter: string
  createdAt: string
  color?: string
  /** True when reader left a 想法 or kind=note */
  hasThought: boolean
}

/** FO domain cats (一息 读书/观影… → training domains + reading) */
export const DEFAULT_CATEGORIES: NotebookCategory[] = [
  { id: 'reading', title: '读书笔记' },
  { id: 'training', title: '训练笔记' },
  { id: 'technique', title: '技术观察' },
  { id: 'safety', title: '安全提醒' },
  { id: 'uncategorized', title: '未分类' },
]

function countWords(text: string): number {
  const t = text.replace(/\s+/g, '').trim()
  if (!t) return 0
  const cjk = (t.match(/[\u4e00-\u9fff]/g) || []).length
  const latin = t
    .replace(/[\u4e00-\u9fff]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length
  return cjk + latin
}

async function ensureNotebookFolder(app: App): Promise<void> {
  if (!app.vault.getAbstractFileByPath(FOLDERS.notebook)) {
    await app.vault.createFolder(FOLDERS.notebook)
  }
}

function normalizeCategoryId(id: string): string {
  if (id === 'scratch') return 'uncategorized'
  if (DEFAULT_CATEGORIES.some((c) => c.id === id)) return id
  return id || 'uncategorized'
}

export async function loadNotebookCategories(app: App): Promise<NotebookCategory[]> {
  await ensureNotebookFolder(app)
  const file = app.vault.getAbstractFileByPath(NOTEBOOK_META)
  if (file instanceof TFile) {
    try {
      const raw = JSON.parse(await app.vault.read(file)) as {
        categories?: NotebookCategory[]
      }
      if (Array.isArray(raw.categories) && raw.categories.length) {
        const mapped = raw.categories
          .filter((c) => c && typeof c.id === 'string' && typeof c.title === 'string')
          .map((c) => ({
            id: normalizeCategoryId(c.id),
            title: c.title.slice(0, 24),
          }))
        // Ensure FO defaults exist
        const byId = new Map(mapped.map((c) => [c.id, c]))
        for (const d of DEFAULT_CATEGORIES) {
          if (!byId.has(d.id)) byId.set(d.id, d)
        }
        return DEFAULT_CATEGORIES.map((d) => byId.get(d.id)!).concat(
          [...byId.values()].filter(
            (c) => !DEFAULT_CATEGORIES.some((d) => d.id === c.id),
          ),
        )
      }
    } catch {
      /* fall through */
    }
  }
  await saveNotebookCategories(app, DEFAULT_CATEGORIES)
  return [...DEFAULT_CATEGORIES]
}

export async function saveNotebookCategories(
  app: App,
  categories: NotebookCategory[],
): Promise<void> {
  if (!licenseGate('saveCategories')) return
  await ensureNotebookFolder(app)
  const body = JSON.stringify({ version: 1, categories }, null, 2)
  const existing = app.vault.getAbstractFileByPath(NOTEBOOK_META)
  if (existing instanceof TFile) {
    await app.vault.modify(existing, body)
  } else {
    await app.vault.create(NOTEBOOK_META, body)
  }
}

function parseFrontmatter(raw: string): {
  fm: Record<string, unknown>
  body: string
} {
  if (!raw.startsWith('---')) return { fm: {}, body: raw }
  const end = raw.indexOf('\n---', 3)
  if (end < 0) return { fm: {}, body: raw }
  const block = raw.slice(3, end).trim()
  const body = raw.slice(end + 4).replace(/^\n/, '')
  const fm: Record<string, unknown> = {}
  for (const line of block.split('\n')) {
    const m = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/)
    if (!m) continue
    const key = m[1]
    let val: unknown = m[2].trim()
    if (val === '[]' || val === 'null') val = val === 'null' ? null : []
    else if (
      typeof val === 'string' &&
      val.startsWith('[') &&
      val.endsWith(']')
    ) {
      val = val
        .slice(1, -1)
        .split(',')
        .map((s) => s.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean)
    } else if (typeof val === 'string') {
      val = val.replace(/^["']|["']$/g, '')
    }
    fm[key] = val
  }
  return { fm, body }
}

function yamlScalar(v: string | null | undefined): string {
  if (v == null || v === '') return 'null'
  if (/[:#{}[\],&*?|>!%@`]/.test(v) || /\s/.test(v)) {
    return JSON.stringify(v)
  }
  return v
}

function buildNoteFile(
  note: Omit<NotebookNote, 'path' | 'wordCount'> & { wordCount?: number },
): string {
  const tags =
    note.tags.length > 0
      ? `[${note.tags.map((t) => JSON.stringify(t)).join(', ')}]`
      : '[]'
  const titleLine = note.title.trim() ? `# ${note.title.trim()}\n\n` : ''
  const excerptBlock = note.excerpt?.trim()
    ? `\n> ${note.excerpt.trim().replace(/\n/g, '\n> ')}\n`
    : ''
  return `---
fo_schema: ${FO_SCHEMA}
fo_type: notebook_note
fo_id: ${note.id}
category: ${note.categoryId}
project_id: ${yamlScalar(note.projectId)}
shelf_path: ${yamlScalar(note.shelfPath)}
fo_ann_id: ${yamlScalar(note.annId)}
tags: ${tags}
created: ${note.createdAt}
updated: ${note.updatedAt}
---
${titleLine}${excerptBlock}${note.body.trim()}\n`
}

function titleFromBody(body: string, fmTitle?: string): string {
  if (fmTitle) return fmTitle
  const m = body.match(/^#\s+(.+)$/m)
  if (m) return m[1].trim().slice(0, 120)
  const first = body
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('#') && !l.startsWith('>'))
  return (first || '未命名').slice(0, 80)
}

function stripTitleHeading(body: string, title: string): string {
  const lines = body.split('\n')
  if (lines[0]?.match(/^#\s+/)) {
    const t = lines[0].replace(/^#\s+/, '').trim()
    if (!title || t === title) return lines.slice(1).join('\n').replace(/^\n/, '')
  }
  return body
}

function extractExcerpt(body: string): { excerpt: string | null; rest: string } {
  const lines = body.split('\n')
  const quotes: string[] = []
  let i = 0
  while (i < lines.length && (lines[i].startsWith('>') || lines[i].trim() === '')) {
    if (lines[i].startsWith('>')) {
      quotes.push(lines[i].replace(/^>\s?/, ''))
    }
    i++
  }
  if (!quotes.length) return { excerpt: null, rest: body }
  return {
    excerpt: quotes.join('\n').trim() || null,
    rest: lines.slice(i).join('\n').replace(/^\n/, ''),
  }
}

export async function listNotebookNotes(app: App): Promise<NotebookNote[]> {
  await ensureNotebookFolder(app)
  const files = filesUnder(app, FOLDERS.notebook).filter(
    (f) => !f.name.startsWith('_'),
  )
  const notes: NotebookNote[] = []
  for (const file of files) {
    try {
      const raw = await app.vault.read(file)
      const { fm, body } = parseFrontmatter(raw)
      if (!isReadableSchema(fm)) {
        console.warn(
          `[freediving-os] 跳过 schema 过新的笔记: ${file.path} (${fmStr(fm.fo_schema)})`,
        )
        continue
      }
      if (fm.fo_type && fm.fo_type !== 'notebook_note') continue
      const id =
        typeof fm.fo_id === 'string' && fm.fo_id ? fm.fo_id : file.basename
      const title = titleFromBody(
        body,
        typeof fm.title === 'string' ? fm.title : undefined,
      )
      let bodyOnly = stripTitleHeading(body, title)
      const pulled = extractExcerpt(bodyOnly)
      bodyOnly = pulled.rest
      const tags = Array.isArray(fm.tags)
        ? fm.tags.filter((t): t is string => typeof t === 'string')
        : []
      const createdAt =
        typeof fm.created === 'string'
          ? fm.created
          : new Date(file.stat.ctime).toISOString()
      const updatedAt =
        typeof fm.updated === 'string'
          ? fm.updated
          : new Date(file.stat.mtime).toISOString()
      const projectId =
        typeof fm.project_id === 'string' && fm.project_id && fm.project_id !== 'null'
          ? fm.project_id
          : null
      const shelfPath =
        typeof fm.shelf_path === 'string' && fm.shelf_path && fm.shelf_path !== 'null'
          ? fm.shelf_path
          : null
      const annId =
        typeof fm.fo_ann_id === 'string' && fm.fo_ann_id && fm.fo_ann_id !== 'null'
          ? fm.fo_ann_id
          : null
      notes.push({
        id,
        path: file.path,
        title,
        body: bodyOnly,
        categoryId: normalizeCategoryId(
          typeof fm.category === 'string' && fm.category
            ? fm.category
            : 'uncategorized',
        ),
        tags,
        projectId,
        shelfPath,
        annId,
        excerpt: pulled.excerpt,
        createdAt,
        updatedAt,
        wordCount: countWords(`${title}\n${bodyOnly}`),
      })
    } catch {
      /* skip */
    }
  }
  notes.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
  return notes
}

export async function createNotebookNote(
  app: App,
  opts?: {
    categoryId?: string
    title?: string
    body?: string
    projectId?: string | null
    shelfPath?: string | null
    annId?: string | null
    excerpt?: string | null
  },
): Promise<NotebookNote | null> {
  if (!licenseGate('newNotebookNote')) return null
  await ensureNotebookFolder(app)
  const now = new Date().toISOString()
  const id = newId('nb')
  const title = (opts?.title || '未命名笔记').slice(0, 120)
  const note: NotebookNote = {
    id,
    path: '',
    title,
    body: opts?.body || '',
    categoryId: normalizeCategoryId(opts?.categoryId || 'training'),
    tags: [],
    projectId: opts?.projectId ?? null,
    shelfPath: opts?.shelfPath ?? null,
    annId: opts?.annId ?? null,
    excerpt: opts?.excerpt ?? null,
    createdAt: now,
    updatedAt: now,
    wordCount: countWords(title),
  }
  const fileName = `${sanitizeFileName(title) || 'note'}-${id.slice(-5)}.md`
  const path = `${FOLDERS.notebook}/${fileName}`
  await withCacheSettled(app, path, () =>
    app.vault.create(path, buildNoteFile(note)),
  )
  note.path = path
  return note
}

export async function saveNotebookNote(
  app: App,
  note: NotebookNote,
): Promise<NotebookNote | null> {
  if (!licenseGate('saveNotebookNote')) return null
  const updated: NotebookNote = {
    ...note,
    categoryId: normalizeCategoryId(note.categoryId),
    updatedAt: new Date().toISOString(),
    wordCount: countWords(`${note.title}\n${note.body}`),
  }
  const content = buildNoteFile(updated)
  const existing = app.vault.getAbstractFileByPath(note.path)
  if (existing instanceof TFile) {
    await withCacheSettled(app, existing.path, () =>
      app.vault.modify(existing, content),
    )
  } else {
    await ensureNotebookFolder(app)
    const fileName = `${sanitizeFileName(note.title) || 'note'}-${note.id.slice(-5)}.md`
    updated.path = `${FOLDERS.notebook}/${fileName}`
    await withCacheSettled(app, updated.path, () =>
      app.vault.create(updated.path, content),
    )
  }
  return updated
}

export async function deleteNotebookNote(
  app: App,
  note: NotebookNote,
): Promise<void> {
  if (!licenseGate('deleteNotebookNote')) return
  const existing = app.vault.getAbstractFileByPath(note.path)
  if (existing) {
    await withDeleteSettled(app, note.path, () =>
      app.fileManager.trashFile(existing),
    )
  }
}

export function filterNotebookNotes(
  notes: NotebookNote[],
  opts: {
    query?: string
    categoryId?: string
    projectId?: string
  },
): NotebookNote[] {
  const q = (opts.query || '').trim().toLowerCase()
  return notes.filter((n) => {
    if (
      opts.categoryId &&
      opts.categoryId !== '全部' &&
      n.categoryId !== opts.categoryId
    ) {
      return false
    }
    if (opts.projectId && opts.projectId !== '全部') {
      if (opts.projectId === 'none') {
        if (n.projectId) return false
      } else if (n.projectId !== opts.projectId) {
        return false
      }
    }
    if (!q) return true
    const hay = `${n.title}\n${n.body}\n${n.tags.join(' ')}\n${n.excerpt || ''}`.toLowerCase()
    return hay.includes(q)
  })
}

/** Bookshelf entries for 读书笔记 list + detail excerpts. */
export function listNotebookShelfItems(app: App): FoBookshelfNote[] {
  return loadBookshelfNotes(app)
}

function parseAnnotationRow(
  row: unknown,
): Omit<NotebookShelfExcerpt, never> | null {
  if (!row || typeof row !== 'object') return null
  const r = row as Record<string, unknown>
  const id = typeof r.id === 'string' ? r.id : ''
  const text = typeof r.text === 'string' ? r.text : ''
  if (!id || !text) return null
  return {
    id,
    kind: r.kind === 'note' ? 'note' : 'highlight',
    text,
    thought: typeof r.note === 'string' ? r.note : '',
    chapter: typeof r.chapter === 'string' ? r.chapter : '',
    createdAt:
      typeof r.created_at === 'string'
        ? r.created_at
        : new Date().toISOString(),
    color: typeof r.color === 'string' ? r.color : undefined,
  }
}

export function loadShelfExcerpts(
  app: App,
  shelfPath: string,
): NotebookShelfExcerpt[] {
  const file = app.vault.getAbstractFileByPath(shelfPath)
  if (!(file instanceof TFile)) return []
  const meta = app.metadataCache.getFileCache(file)?.frontmatter
  const raw: unknown = meta?.fo_annotations
  if (!Array.isArray(raw)) return []
  const out: NotebookShelfExcerpt[] = []
  for (const row of raw) {
    const parsed = parseAnnotationRow(row)
    if (parsed) out.push(parsed)
  }
  // Thoughts / note-kind first so notebook detail surfaces reader 想法
  out.sort((a, b) => {
    const at = a.thought.trim() || a.kind === 'note' ? 1 : 0
    const bt = b.thought.trim() || b.kind === 'note' ? 1 : 0
    if (at !== bt) return bt - at
    return a.createdAt < b.createdAt ? 1 : -1
  })
  return out
}

/** Index all bookshelf fo_annotations for notebook 读书笔记. */
export function indexShelfReadingNotes(app: App): ShelfReadingNote[] {
  const books = loadBookshelfNotes(app)
  const out: ShelfReadingNote[] = []
  for (const book of books) {
    for (const ex of loadShelfExcerpts(app, book.path)) {
      const hasThought = !!ex.thought.trim() || ex.kind === 'note'
      out.push({
        annId: ex.id,
        shelfPath: book.path,
        bookTitle: book.title,
        kind: ex.kind,
        text: ex.text,
        thought: ex.thought,
        chapter: ex.chapter,
        createdAt: ex.createdAt,
        color: ex.color,
        hasThought,
      })
    }
  }
  out.sort((a, b) => {
    if (a.hasThought !== b.hasThought) return a.hasThought ? -1 : 1
    return a.createdAt < b.createdAt ? 1 : -1
  })
  return out
}

export function filterShelfItemsByQuery(
  books: FoBookshelfNote[],
  readingNotes: ShelfReadingNote[],
  query: string,
): FoBookshelfNote[] {
  const q = query.trim().toLowerCase()
  if (!q) return books
  const hitPaths = new Set<string>()
  for (const n of readingNotes) {
    const hay =
      `${n.bookTitle}\n${n.text}\n${n.thought}\n${n.chapter}`.toLowerCase()
    if (hay.includes(q)) hitPaths.add(n.shelfPath)
  }
  return books.filter(
    (b) => b.title.toLowerCase().includes(q) || hitPaths.has(b.path),
  )
}

/**
 * In-place 想法 edit: write `note` on shelf fo_annotations[id],
 * then sync matching 66-笔记本 note (fo_ann_id).
 */
export async function updateShelfAnnotationThought(
  app: App,
  shelfPath: string,
  annId: string,
  thought: string,
): Promise<boolean> {
  if (!licenseGate('updateAnnotation')) return false
  const file = app.vault.getAbstractFileByPath(shelfPath)
  if (!(file instanceof TFile)) return false
  const nextThought = thought.trim()
  let found = false
  let excerptText = ''
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    const raw = fm.fo_annotations
    if (!Array.isArray(raw)) return
    for (const row of raw) {
      if (!row || typeof row !== 'object') continue
      const r = row as Record<string, unknown>
      if (r.id !== annId) continue
      r.note = nextThought
      if (nextThought && r.kind !== 'note') r.kind = 'note'
      excerptText = typeof r.text === 'string' ? r.text : ''
      found = true
      break
    }
    fm.fo_annotations = raw
  })
  if (!found) return false

  // Keep indexed notebook note in sync (create if needed)
  const notes = await listNotebookNotes(app)
  const linked = notes.find((n) => n.annId === annId)
  excerptText = excerptText || linked?.excerpt || ''
  const title = (nextThought || excerptText || '读书笔记').slice(0, 80)
  if (linked) {
    await saveNotebookNote(app, {
      ...linked,
      title: nextThought ? title : linked.title,
      body: nextThought || linked.body,
      excerpt: excerptText || linked.excerpt,
      shelfPath,
      annId,
      categoryId: 'reading',
    })
  } else if (nextThought) {
    await createNotebookNote(app, {
      categoryId: 'reading',
      title,
      body: nextThought,
      shelfPath,
      annId,
      excerpt: excerptText || null,
    })
  }
  return true
}

/**
 * Idempotent sync: materialize bookshelf reader 想法 into 66-笔记本
 * (category=reading, shelf_path + fo_ann_id). Updates body/excerpt when changed.
 */
export async function syncShelfAnnotationsToNotebook(
  app: App,
): Promise<{ created: number; updated: number }> {
  if (!licenseGate('syncAnnotations')) return { created: 0, updated: 0 }
  const indexed = indexShelfReadingNotes(app).filter((n) => n.hasThought)
  if (!indexed.length) return { created: 0, updated: 0 }
  const existing = await listNotebookNotes(app)
  const byAnn = new Map(
    existing.filter((n) => n.annId).map((n) => [n.annId!, n]),
  )
  let created = 0
  let updated = 0
  for (const sn of indexed) {
    const title = (sn.thought.trim() || sn.text).slice(0, 80)
    const body = sn.thought.trim()
      ? sn.thought.trim()
      : `（书架批注 · ${sn.bookTitle}）`
    const found = byAnn.get(sn.annId)
    if (!found) {
      await createNotebookNote(app, {
        categoryId: 'reading',
        title,
        body,
        shelfPath: sn.shelfPath,
        annId: sn.annId,
        excerpt: sn.text,
      })
      created += 1
      continue
    }
    const same =
      found.body.trim() === body &&
      (found.excerpt || '') === sn.text &&
      found.shelfPath === sn.shelfPath &&
      found.categoryId === 'reading'
    if (same) continue
    await saveNotebookNote(app, {
      ...found,
      title: found.title || title,
      body,
      excerpt: sn.text,
      shelfPath: sn.shelfPath,
      categoryId: 'reading',
      annId: sn.annId,
    })
    updated += 1
  }
  return { created, updated }
}
