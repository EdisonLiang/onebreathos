import { TFile, type App } from 'obsidian'
import type FreedivingOsPlugin from './main'
import { FOLDERS, sanitizeFileName } from './paths'
import { FO_SCHEMA } from './types'
import { licenseGate } from './license'
import { isUnauthorizedError } from './authErrors'
import {
  DICT_ENTRIES,
  type DictEntry,
} from './resourcesRoom'

/**
 * 知识库 MCP 服务器 id —— 从用户自己的配置里解析，**不写死**。
 *
 * 写死一个具体 id 等于把维护者的私有工作区打进发布产物：别人装了插件也接不上
 * 词典/锦囊的联网能力（他配的服务器 id 不一样），而且发布出去的字节里带着
 * 不属于他的标识 —— 端点 URL 更是会随 README 一起出现在社区目录页面上。
 *
 * 规则（按优先级）：
 *  1. id / name 里带 divebuddy · dive · 知识库 · 词典 · kb 的那台
 *  2. 第一台启用的 http / sse 服务器
 *  3. 都没有 → ''（调用会得到 'server not found'，功能自动降级到本地种子）
 */
export function kbServerId(plugin: FreedivingOsPlugin): string {
  const servers = plugin.data.mcpServers || []
  const usable = servers.filter(
    (s) => s.enabled && (s.transport === 'http' || s.transport === 'sse'),
  )
  const named = usable.find((s) =>
    /divebuddy|dive|知识库|词典|\bkb\b/i.test(`${s.id} ${s.name}`),
  )
  return (named ?? usable[0])?.id ?? ''
}

export const WIKI_TREE_PATH = `${FOLDERS.dictCache}/wiki-tree.json`
/** Per-slug full article bodies + link meta (offline 资料目录). */
export const WIKI_PAGES_DIR = `${FOLDERS.dictCache}/pages`

export type WikiPageCache = {
  version: 1
  id: string
  slug: string
  title: string
  summary: string
  body: string
  bodyFull: true
  linksTo?: WikiRef[]
  linkedFrom?: WikiRef[]
  sources?: WikiRef[]
  knowledgeId?: string
  kbId?: string | null
  fetchedAt: string
}

/** Older JSON page path. New pages land in the Markdown note, not here. */
export function wikiPageCachePath(slug: string): string {
  const parts = String(slug || 'index')
    .split('/')
    .map((p) => sanitizeFileName(p) || 'page')
    .filter(Boolean)
  const segs = parts.length ? parts : ['index']
  return `${WIKI_PAGES_DIR}/${segs.join('/')}.json`
}

/** DiveBuddy wiki_index group types → FO drawer order (dive knowledge IA). */
export const WIKI_TYPE_ORDER = [
  'concept',
  'entity',
  'summary',
  'synthesis',
  'comparison',
] as const

/** Chinese labels for wiki directory types (freediving copy, not product EN). */
export const WIKI_TYPE_LABELS: Record<string, string> = {
  concept: '概念',
  entity: '实体',
  summary: '文献摘要',
  synthesis: '综合',
  comparison: '对照',
}

const JUNK_MENU_IDS = new Set(['wiki-index', 'wiki', 'index'])

export type DictSourceKind = 'static' | 'cache' | 'mcp'

export type WikiMenu = {
  id: string
  title: string
  /** Wiki directory total when items[] are truncated by API limit */
  total?: number
}

export type WikiNode = {
  id: string
  /**
   * Tab / group id — first segment of concept category_path
   * (e.g. 免疫学概念), or legacy wiki-type / classifier id.
   */
  menuId: string
  /**
   * Drawer category id — second path segment when present
   * (`免疫学概念::巨噬细胞亚群`), else same as menuId.
   */
  categoryId?: string
  /** Concept directory path under 概念, e.g. ["呼吸操作","调息法"] */
  categoryPath?: string[]
  slug: string
  title: string
  summary: string
  body: string
  /**
   * True when `body` was filled from DiveBuddy `wiki_read_page` / `read_document`
   * (full article). Index/search seeds leave this false so the catalogue can hydrate.
   */
  bodyFull?: boolean
  /** Outbound wiki links from wiki_read `<links_to>` / body `[[slug|label]]`. */
  linksTo?: WikiRef[]
  /** Backlinks from wiki_read `<linked_from>`. */
  linkedFrom?: WikiRef[]
  /** Source docs from wiki_read `<sources><source knowledge_id>`. */
  sources?: WikiRef[]
  /** Document id when node is backed by list_documents / read_document */
  knowledgeId?: string
  updatedAt: string
}

/** Clickable wiki / source ref shown in catalogue reader. */
export type WikiRef = {
  slug: string
  title: string
  /** wiki page vs source document */
  kind?: 'wiki' | 'source'
  knowledgeId?: string
}

export type WikiTreeCache = {
  version: 1
  kbId: string | null
  kbName: string | null
  syncedAt: string
  menus: WikiMenu[]
  nodes: WikiNode[]
  /** Directory totals from wiki_index groups (may exceed cached nodes until harvest finishes). */
  directoryTotals?: {
    concept?: number
    entity?: number
    summary?: number
  }
}

export type DictCatalogState = {
  source: DictSourceKind
  status: 'idle' | 'loading' | 'ready' | 'error'
  error: string | null
  /** 上次失败是不是「没授权」——界面据此显示「未授权」而不是技术细节 */
  errorKind?: 'unauthorized' | 'other'
  kbId: string | null
  kbName: string | null
  menus: WikiMenu[]
  nodes: WikiNode[]
  /** Flat entries derived from nodes (search / legacy helpers) */
  entries: DictEntry[]
  loadedAt: string | null
  /** wiki_index group totals (concept may exceed nodes until search harvest finishes) */
  directoryTotals?: WikiTreeCache['directoryTotals']
}

export function emptyDictCatalog(): DictCatalogState {
  return {
    source: 'static',
    status: 'idle',
    error: null,
    kbId: null,
    kbName: null,
    menus: staticMenus(),
    nodes: staticNodes(),
    entries: [...DICT_ENTRIES],
    loadedAt: null,
  }
}

function staticMenus(): WikiMenu[] {
  const seen = new Set<string>()
  const menus: WikiMenu[] = []
  for (const e of DICT_ENTRIES) {
    if (seen.has(e.category)) continue
    seen.add(e.category)
    menus.push({ id: e.category, title: e.category })
  }
  return menus
}

function staticNodes(): WikiNode[] {
  return DICT_ENTRIES.map((e) => ({
    id: e.id,
    menuId: e.category,
    slug: e.id,
    title: e.title,
    summary: e.body.slice(0, 120),
    body: e.body,
    updatedAt: '',
  }))
}

function sanitize(s: string): string {
  return String(s || '')
    .replace(/Bearer\s+[A-Za-z0-9_\-./+=]+/gi, 'Bearer ***')
    .replace(/mcp_[A-Za-z0-9_-]+/g, 'mcp_***')
}

function stripFence(text: string): string {
  let t = text.trim()
  if (!t.startsWith('```')) return t
  const nl = t.indexOf('\n')
  t = (nl >= 0 ? t.slice(nl + 1) : '').trim()
  const fence = t.lastIndexOf('```')
  if (fence >= 0) t = t.slice(0, fence).trim()
  return t
}

/** Drop a trailing `session_id:` line without scanning the whole payload as a regex. */
function stripTrailingSessionId(text: string): string {
  const idx = text.lastIndexOf('\nsession_id:')
  if (idx < 0) return text
  const tail = text.slice(idx + 1)
  if (tail.length > 80 || !/^session_id:\s*\S+\s*$/i.test(tail)) return text
  return text.slice(0, idx).trimEnd()
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function parseJsonish(text: string): unknown {
  const cleaned = stripTrailingSessionId(stripFence(text))
  if (!cleaned) return null
  if (cleaned.startsWith('{') || cleaned.startsWith('[')) {
    const parsed = tryParseJson(cleaned)
    if (parsed !== undefined) return parsed
  }
  // Bracket slice, not /\{[\s\S]*\}/ — that regex locks the Obsidian UI on a big wiki_index body.
  const objStart = cleaned.indexOf('{')
  const objEnd = cleaned.lastIndexOf('}')
  if (objStart >= 0 && objEnd > objStart) {
    const parsed = tryParseJson(cleaned.slice(objStart, objEnd + 1))
    if (parsed !== undefined) return parsed
  }
  const arrStart = cleaned.indexOf('[')
  const arrEnd = cleaned.lastIndexOf(']')
  if (arrStart >= 0 && arrEnd > arrStart) {
    const parsed = tryParseJson(cleaned.slice(arrStart, arrEnd + 1))
    if (parsed !== undefined) return parsed
  }
  return null
}

function headHas(text: string, re: RegExp): boolean {
  return re.test(text.slice(0, 500))
}

function classifyMenuTitle(hay: string): string {
  const h = hay.toLowerCase()
  if (/frenzel|valsalva|均衡|equaliz|eustach|耳压/.test(h)) return '均衡'
  if (/co[₂2]|carbon|缺氧|hypox|oxygen|屏气|breath-?hold|脾脏|心率/.test(h))
    return '生理与气体'
  if (/\blmc\b|blackout|浅水黑蒙|昏厥|motor control/.test(h)) return '安全与黑蒙'
  if (/rescue|救援|急救|fatal|drown|溺水|高压医学|急诊/.test(h)) return '安全与救援'
  if (/finning|技术|technique|dyn|训练/.test(h)) return '技术'
  if (/mask|面镜|配重|buoyancy|装备|gear/.test(h)) return '装备'
  if (/基因型|遗传|巴瑶/.test(h)) return '生理与气体'
  return '知识库'
}

function isWikiTypeId(id: string): boolean {
  return (WIKI_TYPE_ORDER as readonly string[]).includes(
    String(id || '').toLowerCase(),
  )
}

function wikiTypeKey(raw: string): string {
  return (sanitizeFileName(raw || '') || 'wiki').toLowerCase()
}

/** Prefer Chinese wiki-type label; keep custom non-type titles. */
export function wikiMenuTitle(id: string, explicit?: string): string {
  const key = wikiTypeKey(id)
  if (WIKI_TYPE_LABELS[key]) return WIKI_TYPE_LABELS[key]
  const ex = (explicit || '').trim()
  if (ex && !isWikiTypeId(ex)) return ex
  return ex || id || key
}

/** Prefer wiki directory total; fall back to cached node count. */
export function menuEntryCount(menu: WikiMenu, nodes: WikiNode[]): number {
  const cached = nodes.filter((n) => n.menuId === menu.id).length
  if (typeof menu.total === 'number' && menu.total > cached) return menu.total
  return cached
}

/** True when catalog is concept category_path taxonomy (not wiki-type roots). */
export function hasConceptSubcatTaxonomy(nodes: WikiNode[]): boolean {
  return nodes.some((n) => Array.isArray(n.categoryPath) && n.categoryPath.length > 0)
}

export function nodeGroupId(n: WikiNode): string {
  return n.categoryPath?.[0] || n.menuId
}

export function nodeCategoryId(n: WikiNode): string {
  if (n.categoryId) return n.categoryId
  const path = n.categoryPath
  if (path && path.length >= 2) return `${path[0]}::${path[1]}`
  return nodeGroupId(n)
}

export function nodeCategoryLabel(n: WikiNode): string {
  const path = n.categoryPath
  if (path && path.length >= 2) return path[1]
  if (path && path.length === 1) return path[0]
  return n.menuId
}

/** Nodes belonging to a drawer facet (group tab + optional subcat). */
export function nodesForDictFacet(
  nodes: WikiNode[],
  facetId: string,
  groupId?: string,
): WikiNode[] {
  if (facetId.includes('::')) {
    return nodes.filter((n) => nodeCategoryId(n) === facetId)
  }
  if (groupId && groupId !== '全部' && groupId !== facetId) {
    return nodes.filter(
      (n) => nodeGroupId(n) === groupId && nodeCategoryLabel(n) === facetId,
    )
  }
  return nodes.filter((n) => nodeGroupId(n) === facetId || n.menuId === facetId)
}

/**
 * Drawer facets for concept IA:
 * - 全部 → first-level category_path drawers
 * - tab G → second-level under G (or G itself when flat)
 */
export function buildConceptDrawerFacets(
  nodes: WikiNode[],
  menus: WikiMenu[],
  group: string,
): Array<{ id: string; label: string; groupId: string; count: number }> {
  if (group === '全部') {
    return menus
      .map((m) => ({
        id: m.id,
        label: m.title,
        groupId: m.id,
        count: menuEntryCount(m, nodes),
      }))
      .filter((f) => f.count > 0)
  }
  const under = nodes.filter((n) => nodeGroupId(n) === group)
  const sub = new Map<string, { label: string; count: number }>()
  for (const n of under) {
    const path = n.categoryPath || [n.menuId]
    const label = path[1] || path[0] || group
    const id = path[1] ? `${path[0]}::${path[1]}` : path[0] || group
    const cur = sub.get(id) || { label, count: 0 }
    cur.count += 1
    sub.set(id, cur)
  }
  return [...sub.entries()]
    .map(([id, v]) => ({
      id,
      label: v.label,
      groupId: group,
      count: v.count,
    }))
    .filter((f) => f.count > 0)
    .sort(
      (a, b) =>
        b.count - a.count || a.label.localeCompare(b.label, 'zh'),
    )
}

/**
 * Clean drawer taxonomy:
 * - Prefer concept category_path first-level menus when present
 * - Else wiki-type roots / classifier (legacy)
 */
export function normalizeDictMenus(
  menus: WikiMenu[],
  nodes: WikiNode[],
): WikiMenu[] {
  if (hasConceptSubcatTaxonomy(nodes)) {
    const counts = new Map<string, number>()
    for (const n of nodes) {
      const id = nodeGroupId(n)
      counts.set(id, (counts.get(id) || 0) + 1)
    }
    const byId = new Map<string, WikiMenu>()
    for (const m of menus) {
      if (isWikiTypeId(m.id)) continue // drop 概念/实体/文献摘要 roots
      if (!byId.has(m.id)) {
        byId.set(m.id, { id: m.id, title: m.title || m.id, total: m.total })
      }
    }
    for (const [id, count] of counts) {
      if (isWikiTypeId(id)) continue
      const prev = byId.get(id)
      if (!prev) byId.set(id, { id, title: id, total: count })
      else if (prev.total == null || count > prev.total) prev.total = count
    }
    return [...byId.values()]
      .filter((m) => (counts.get(m.id) || 0) > 0)
      .sort(
        (a, b) =>
          (counts.get(b.id) || 0) - (counts.get(a.id) || 0) ||
          a.title.localeCompare(b.title, 'zh'),
      )
  }

  const counts = new Map<string, number>()
  for (const n of nodes) {
    const id = n.menuId
    counts.set(id, (counts.get(id) || 0) + 1)
  }

  const byId = new Map<string, WikiMenu>()
  for (const m of menus) {
    const key = isWikiTypeId(m.id) ? wikiTypeKey(m.id) : m.id
    const prev = byId.get(key)
    if (!prev) {
      byId.set(key, {
        id: key,
        title: wikiMenuTitle(key, m.title),
        total: m.total,
      })
    } else if (
      typeof m.total === 'number' &&
      (prev.total == null || m.total > prev.total)
    ) {
      prev.total = m.total
    }
  }
  for (const id of counts.keys()) {
    if (!byId.has(id) && (counts.get(id) || 0) > 0) {
      byId.set(id, { id, title: wikiMenuTitle(id) })
    }
  }

  let list = [...byId.values()]
  const hasWikiTypes = list.some((m) => isWikiTypeId(m.id))

  if (hasWikiTypes) {
    list = list.filter((m) => isWikiTypeId(m.id))
  } else {
    list = list.filter((m) => {
      const id = m.id.toLowerCase()
      if (JUNK_MENU_IDS.has(id) || m.title === 'Wiki') {
        return (counts.get(m.id) || 0) > 1
      }
      return true
    })
  }

  list = list.filter((m) => menuEntryCount(m, nodes) > 0)

  list.sort((a, b) => {
    const ia = (WIKI_TYPE_ORDER as readonly string[]).indexOf(a.id)
    const ib = (WIKI_TYPE_ORDER as readonly string[]).indexOf(b.id)
    if (ia >= 0 || ib >= 0) {
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib)
    }
    return a.title.localeCompare(b.title, 'zh')
  })
  return list
}

function nodeToEntry(n: WikiNode): DictEntry {
  const group = nodeGroupId(n)
  const cat = nodeCategoryId(n)
  const pathTags = (n.categoryPath || []).slice(0, 3)
  return {
    id: n.id,
    title: n.title,
    en: n.slug.toUpperCase().slice(0, 42),
    category: (cat) || group,
    tags: ['wiki', 'DiveBuddy', ...pathTags],
    scene: group,
    body: n.body || n.summary,
  }
}

export function activeDictMenus(plugin: FreedivingOsPlugin): WikiMenu[] {
  const c = plugin.dictCatalog
  if ((c.source === 'mcp' || c.source === 'cache') && c.menus.length) {
    return normalizeDictMenus(c.menus, c.nodes)
  }
  if ((c.source === 'mcp' || c.source === 'cache') && c.nodes.length) {
    return normalizeDictMenus([], c.nodes)
  }
  return staticMenus()
}

export function activeDictNodes(
  plugin: FreedivingOsPlugin,
  menuId: string,
): WikiNode[] {
  const c = plugin.dictCatalog
  const nodes =
    (c.source === 'mcp' || c.source === 'cache') && c.nodes.length
      ? c.nodes
      : staticNodes()
  if (menuId === '全部') return nodes
  if (menuId.includes('::')) {
    return nodes.filter((n) => nodeCategoryId(n) === menuId)
  }
  return nodes.filter(
    (n) => n.menuId === menuId || nodeGroupId(n) === menuId,
  )
}

export function activeDictEntries(plugin: FreedivingOsPlugin): DictEntry[] {
  const c = plugin.dictCatalog
  if ((c.source === 'mcp' || c.source === 'cache') && c.entries.length) {
    return c.entries
  }
  return DICT_ENTRIES
}

/** Categories for legacy filters — menu titles. */
export function activeDictCategories(plugin: FreedivingOsPlugin): string[] {
  return activeDictMenus(plugin).map((m) => m.title)
}

async function ensureFolderTree(app: App, folderPath: string): Promise<void> {
  const parts = folderPath.split('/').filter(Boolean)
  let acc = ''
  for (const p of parts) {
    acc = acc ? `${acc}/${p}` : p
    if (!app.vault.getAbstractFileByPath(acc)) {
      await app.vault.createFolder(acc)
    }
  }
}

async function ensureCacheFolder(app: App): Promise<void> {
  await ensureFolderTree(app, FOLDERS.dictCache)
}

export async function readWikiPageCache(
  app: App,
  slug: string,
): Promise<WikiPageCache | null> {
  const path = wikiPageCachePath(slug)
  const file = app.vault.getAbstractFileByPath(path)
  if (!(file instanceof TFile)) return null
  try {
    const raw = await app.vault.read(file)
    const data = JSON.parse(raw) as WikiPageCache
    if (
      data?.version !== 1 ||
      !data.bodyFull ||
      typeof data.body !== 'string' ||
      !data.body
    ) {
      return null
    }
    return data
  } catch {
    return null
  }
}

export async function writeWikiPageCache(
  app: App,
  page: WikiPageCache,
): Promise<string | null> {
  return landPageArticle(app, page)
}

/**
 * Fold one fetched page into its Obsidian note under `60-资源/词典/`.
 * The drawer and 资料目录 read that note. A body that is no longer the
 * keyword tree is the user's copy and is not replaced. The JSON page is
 * removed once the note is the only copy.
 */
async function landPageArticle(
  app: App,
  page: WikiPageCache,
): Promise<string | null> {
  const text = (page.body || '').replace(/\r\n/g, '\n').trim()
  if (!page.slug || !page.bodyFull || !text) return null
  if (!licenseGate('cacheDict', { quiet: true })) return null
  const path = dictNotePath(page.slug)
  await ensureFolderTree(app, path.split('/').slice(0, -1).join('/'))
  const existing = app.vault.getAbstractFileByPath(path)
  if (!(existing instanceof TFile)) {
    const group = page.slug.split('/').filter(Boolean)[0] || '未分类'
    const fm = [
      `fo_schema: ${FO_SCHEMA}`,
      'fo_type: dict_keyword',
      `fo_slug: ${yamlQuote(page.slug)}`,
      `title: ${yamlQuote(page.title || page.slug)}`,
      `menu: ${yamlQuote(group)}`,
      'category_path:',
      `  - ${yamlQuote(group)}`,
    ].join('\n')
    await app.vault.create(path, `---\n${fm}\n---\n\n${text}\n`)
  } else {
    const raw = await app.vault.read(existing)
    const split = splitNote(raw)
    if (split && treeOwnedByFrontmatter(split.fm, split.body)) {
      const next = `---\n${split.fm.trim()}\n---\n\n${text}\n`
      if (next !== raw.replace(/\r\n/g, '\n')) {
        await app.vault.modify(existing, next)
      }
    }
  }
  const note = await readDictNoteArticle(app, page.slug)
  if (!note || note.treeOwned || !note.body.trim()) return null
  const json = app.vault.getAbstractFileByPath(wikiPageCachePath(page.slug))
  if (json instanceof TFile) await app.vault.delete(json)
  return path
}

/** One pass: every JSON page becomes the Markdown note, then the JSON goes. */
async function landCachedWikiPages(plugin: FreedivingOsPlugin): Promise<void> {
  const files = plugin.app.vault
    .getFiles()
    .filter(
      (f) => f.path.startsWith(`${WIKI_PAGES_DIR}/`) && f.extension === 'json',
    )
  for (const file of files) {
    try {
      const page = JSON.parse(await plugin.app.vault.read(file)) as WikiPageCache
      const path = await landPageArticle(plugin.app, page)
      if (!path) continue
      const node = plugin.dictCatalog.nodes.find((n) => n.slug === page.slug)
      if (node) {
        const note = await readDictNoteArticle(plugin.app, page.slug)
        if (note && !note.treeOwned && note.body.trim()) {
          applyArticleToCatalog(plugin, node.id, note.body)
        }
      }
    } catch {
      /* leave this JSON; the note stays as it was */
    }
  }
}

async function applyPageCacheToCatalog(
  plugin: FreedivingOsPlugin,
  nodeId: string,
  page: WikiPageCache,
): Promise<void> {
  const idx = plugin.dictCatalog.nodes.findIndex((n) => n.id === nodeId)
  if (idx < 0) return
  const prev = plugin.dictCatalog.nodes[idx]
  plugin.dictCatalog.nodes[idx] = {
    ...prev,
    title: page.title || prev.title,
    body: page.body,
    bodyFull: true,
    summary: (page.summary || prev.summary || page.body.slice(0, 200)).slice(
      0,
      200,
    ),
    linksTo: page.linksTo ?? prev.linksTo,
    linkedFrom: page.linkedFrom ?? prev.linkedFrom,
    sources: page.sources ?? prev.sources,
    updatedAt: page.fetchedAt || prev.updatedAt,
  }
  plugin.dictCatalog.entries = plugin.dictCatalog.nodes.map(nodeToEntry)
}

async function persistNodePageCache(
  plugin: FreedivingOsPlugin,
  node: WikiNode,
): Promise<string | null> {
  if (!node.slug || !node.body || !node.bodyFull) return null
  const page: WikiPageCache = {
    version: 1,
    id: node.id,
    slug: node.slug,
    title: node.title,
    summary: node.summary || '',
    body: node.body,
    bodyFull: true,
    linksTo: node.linksTo,
    linkedFrom: node.linkedFrom,
    sources: node.sources,
    knowledgeId: node.knowledgeId,
    kbId: plugin.dictCatalog.kbId,
    fetchedAt: node.updatedAt || new Date().toISOString(),
  }
  return writeWikiPageCache(plugin.app, page)
}

export async function readWikiTreeCache(
  app: App,
): Promise<WikiTreeCache | null> {
  const file = app.vault.getAbstractFileByPath(WIKI_TREE_PATH)
  if (!(file instanceof TFile)) return null
  try {
    const raw = await app.vault.read(file)
    const data = JSON.parse(raw) as WikiTreeCache
    if (data?.version !== 1 || !Array.isArray(data.menus) || !Array.isArray(data.nodes)) {
      return null
    }
    return data
  } catch {
    return null
  }
}

/**
 * Knowledge base id for 锦囊. Uses a value already on the catalog, then the
 * local wiki cache, then one `list_knowledge_bases` call.
 */
export async function resolveDiveBuddyKbId(
  plugin: FreedivingOsPlugin,
): Promise<string | null> {
  if (plugin.dictCatalog.kbId) return plugin.dictCatalog.kbId
  const cached = await readWikiTreeCache(plugin.app)
  if (cached?.kbId) {
    plugin.dictCatalog.kbId = cached.kbId
    if (cached.kbName) plugin.dictCatalog.kbName = cached.kbName
    return cached.kbId
  }
  const sid = kbServerId(plugin)
  if (!sid) return null
  if (!plugin.mcp.isConnected(sid)) {
    try {
      await plugin.mcp.connect(sid)
    } catch {
      return null
    }
  }
  const text = plugin.mcp.toolText(
    await plugin.mcp.callTool(sid, 'list_knowledge_bases', {}),
  )
  if (headHas(text, /rate limit/i)) return null
  const json = parseJsonish(text) as {
    knowledge_bases?: Array<{ id?: string; name?: string }>
  } | null
  const kb = json?.knowledge_bases?.[0]
  let kbId = typeof kb?.id === 'string' ? kb.id : null
  if (!kbId) {
    const m = text.match(/"id"\s*:\s*"([0-9a-f-]{36})"/i)
    if (m) kbId = m[1]
  }
  if (!kbId) return null
  plugin.dictCatalog.kbId = kbId
  if (typeof kb?.name === 'string') plugin.dictCatalog.kbName = kb.name
  return kbId
}

export async function writeWikiTreeCache(
  app: App,
  cache: WikiTreeCache,
): Promise<void> {
  if (!licenseGate('cacheDict', { quiet: true })) return
  await ensureCacheFolder(app)
  const body = JSON.stringify(cache, null, 2)
  const existing = app.vault.getAbstractFileByPath(WIKI_TREE_PATH)
  if (existing instanceof TFile) {
    await app.vault.modify(existing, body)
  } else {
    await app.vault.create(WIKI_TREE_PATH, body)
  }
}

export type DictKeywordSyncResult = {
  /** Markdown notes now in the keyword folder, including ones this sync did not touch. */
  notes: number
  created: number
  updated: number
  /** Existing note bodies left alone because they no longer match the tree. */
  keptBodies: number
  /** Cache entries the index did not list (local extras, including 未分类). */
  extras: number
  pages: number
}

function yamlQuote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ')}"`
}

function keywordPath(node: Pick<WikiNode, 'menuId' | 'categoryPath'>): string[] {
  if (node.categoryPath?.length) return node.categoryPath
  return [node.menuId || '未分类']
}

/** Nested list of the category path. Not the article and not the summary. */
export function keywordTreeBody(title: string, path: string[]): string {
  const lines = [`# ${title}`, '']
  const segs = path.length ? path : ['未分类']
  segs.forEach((seg, i) => {
    lines.push(`${'  '.repeat(i)}- ${seg}`)
  })
  return `${lines.join('\n')}\n`
}

function dictNotePath(slug: string): string {
  const safe = slug
    .split('/')
    .map((part) => sanitizeFileName(part) || 'entry')
    .join('/')
  return `${FOLDERS.dictNotes}/${safe}.md`
}

/** The one Markdown note for a keyword. Drawer and catalogue both read this file. */
export function dictKeywordNotePath(slug: string): string {
  return dictNotePath(slug)
}

export async function readDictNoteArticle(
  app: App,
  slug: string,
): Promise<{ path: string; body: string; treeOwned: boolean } | null> {
  if (!slug) return null
  const path = dictNotePath(slug)
  const file = app.vault.getAbstractFileByPath(path)
  if (!(file instanceof TFile)) return null
  const raw = await app.vault.read(file)
  const split = splitNote(raw)
  if (!split) return { path, body: raw.trim(), treeOwned: false }
  return {
    path,
    body: split.body.replace(/^\n/, '').trim(),
    treeOwned: treeOwnedByFrontmatter(split.fm, split.body),
  }
}

/**
 * Write the article into the keyword note.
 * A body that is no longer the generated keyword tree stays as the user left it.
 * Returns the note path. Does not write a second copy.
 */
async function writeDictArticleIntoNote(
  plugin: FreedivingOsPlugin,
  node: WikiNode,
  article: string,
): Promise<string | null> {
  const text = article.replace(/\r\n/g, '\n').trim()
  if (!node.slug || !text) return null
  if (!licenseGate('cacheDict', { quiet: true })) return null
  const path = dictNotePath(node.slug)
  const nextRaw = `---\n${dictNoteFrontmatter(node)}\n---\n\n${text}\n`
  await ensureFolderTree(plugin.app, path.split('/').slice(0, -1).join('/'))
  const existing = plugin.app.vault.getAbstractFileByPath(path)
  if (!(existing instanceof TFile)) {
    await plugin.app.vault.create(path, nextRaw)
    return path
  }
  const raw = await plugin.app.vault.read(existing)
  const split = splitNote(raw)
  if (!split || !treeOwnedByFrontmatter(split.fm, split.body)) return path
  if (nextRaw !== raw.replace(/\r\n/g, '\n')) {
    await plugin.app.vault.modify(existing, nextRaw)
  }
  return path
}

function applyArticleToCatalog(
  plugin: FreedivingOsPlugin,
  nodeId: string,
  body: string,
): void {
  const idx = plugin.dictCatalog.nodes.findIndex((n) => n.id === nodeId)
  if (idx < 0) return
  const prev = plugin.dictCatalog.nodes[idx]
  plugin.dictCatalog.nodes[idx] = {
    ...prev,
    body,
    bodyFull: true,
    linksTo: prev.linksTo ?? [],
    linkedFrom: prev.linkedFrom ?? [],
    updatedAt: prev.updatedAt,
  }
  plugin.dictCatalog.entries = plugin.dictCatalog.nodes.map(nodeToEntry)
}

function dictNoteFrontmatter(node: WikiNode): string {
  const path = keywordPath(node)
  return [
    `fo_schema: ${FO_SCHEMA}`,
    'fo_type: dict_keyword',
    `fo_slug: ${yamlQuote(node.slug)}`,
    `title: ${yamlQuote(node.title)}`,
    `menu: ${yamlQuote(path[0] || '未分类')}`,
    'category_path:',
    ...path.map((seg) => `  - ${yamlQuote(seg)}`),
  ].join('\n')
}

function unquoteYaml(value: string): string {
  return value.replace(/\\"/g, '"').replace(/\\\\/g, '\\')
}

function treeOwnedByFrontmatter(fm: string, body: string): boolean {
  const titleMatch = fm.match(/^title:\s*"((?:\\.|[^"])*)"/m)
  const title = titleMatch ? unquoteYaml(titleMatch[1]) : ''
  const path: string[] = []
  let inPath = false
  for (const line of fm.split('\n')) {
    if (line.startsWith('category_path:')) {
      inPath = true
      continue
    }
    if (!inPath) continue
    const item = line.match(/^\s+-\s+"((?:\\.|[^"])*)"/)
    if (!item) break
    path.push(unquoteYaml(item[1]))
  }
  const trimmed = body.replace(/\r\n/g, '\n').trim()
  if (!trimmed) return true
  return trimmed === keywordTreeBody(title, path).trim()
}

function splitNote(raw: string): { fm: string; body: string } | null {
  if (!raw.startsWith('---\n')) return null
  const end = raw.indexOf('\n---', 4)
  if (end < 0) return null
  return {
    fm: raw.slice(4, end),
    body: raw.slice(end + 4).replace(/^\n/, ''),
  }
}

/**
 * Pull the published wiki index and store the keyword tree as Markdown notes.
 * Summaries and article bodies are not written. Local extras and 未分类 stay.
 * A note body that no longer matches the tree we wrote is left as the user edited it.
 * One cache write, after every index page has been read.
 */
export async function syncDictKeywordNotes(
  plugin: FreedivingOsPlugin,
  opts?: { onPage?: (page: number) => void; onNotes?: (done: number, total: number) => void },
): Promise<DictKeywordSyncResult> {
  if (!licenseGate('cacheDict')) {
    throw new Error('未授权')
  }
  const sid = kbServerId(plugin)
  if (!sid) throw new Error('没有可用的词典服务器')
  if (!plugin.mcp.isConnected(sid)) await plugin.mcp.connect(sid)
  const kbId = await resolveDiveBuddyKbId(plugin)
  if (!kbId) throw new Error('词库服务器没有知识库')
  const kbName = plugin.dictCatalog.kbName
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    plugin.mcp.toolText(await plugin.mcp.callTool(sid, name, args))

  let pages = 0
  const merged = await fetchWikiIndexUncapped(call, kbId, {
    onPage: (page) => {
      pages = page
      opts?.onPage?.(page)
    },
  })
  if (merged?.unpublished) throw new Error('词库尚未发布')
  if (!merged?.groups.length) throw new Error('词库服务器没有词条')
  const parsed = parseWikiIndexFromGroups(merged.groups)
  if (!parsed.nodes.length) throw new Error('词库服务器没有词条')

  const prev = await readWikiTreeCache(plugin.app)
  const prevNodes = prev?.nodes || []
  const prevBySlug = new Map(
    prevNodes.filter((n) => n.slug).map((n) => [n.slug, n] as const),
  )
  const now = new Date().toISOString()
  const seen = new Set<string>()
  const nodes: WikiNode[] = []
  for (const n of parsed.nodes) {
    if (!n.slug || seen.has(n.slug)) continue
    seen.add(n.slug)
    const old = prevBySlug.get(n.slug)
    if (old) {
      nodes.push({
        ...old,
        menuId: n.menuId,
        categoryId: n.categoryId ?? old.categoryId,
        categoryPath: n.categoryPath ?? old.categoryPath,
        title: n.title || old.title,
        summary: old.summary,
        body: old.body,
        knowledgeId: old.knowledgeId,
      })
      continue
    }
    nodes.push({
      id: n.id,
      menuId: n.menuId,
      categoryId: n.categoryId,
      categoryPath: n.categoryPath,
      slug: n.slug,
      title: n.title,
      summary: '',
      body: '',
      bodyFull: false,
      updatedAt: now,
    })
  }
  let extras = 0
  for (const old of prevNodes) {
    if (!old.slug || seen.has(old.slug)) continue
    seen.add(old.slug)
    extras += 1
    nodes.push(old)
  }

  const menus = hasConceptSubcatTaxonomy(nodes)
    ? rebuildMenusFromConceptNodes(nodes)
    : normalizeDictMenus(parsed.menus, nodes)
  const directoryTotals: WikiTreeCache['directoryTotals'] = {}
  for (const g of merged.groups) {
    const key = wikiTypeKey(g.type || '')
    if (
      (key === 'concept' || key === 'entity' || key === 'summary') &&
      typeof g.total === 'number'
    ) {
      directoryTotals[key] = g.total
    }
  }
  const tree: WikiTreeCache = {
    version: 1,
    kbId,
    kbName: kbName || prev?.kbName || null,
    syncedAt: now,
    menus,
    nodes,
    directoryTotals,
  }
  await writeWikiTreeCache(plugin.app, tree)

  await ensureFolderTree(plugin.app, FOLDERS.dictNotes)
  let created = 0
  let updated = 0
  let keptBodies = 0
  const total = nodes.length
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    if (!node.slug) continue
    const path = dictNotePath(node.slug)
    const nextBody = keywordTreeBody(node.title, keywordPath(node))
    const nextRaw = `---\n${dictNoteFrontmatter(node)}\n---\n\n${nextBody}`
    await ensureFolderTree(plugin.app, path.split('/').slice(0, -1).join('/'))
    const existing = plugin.app.vault.getAbstractFileByPath(path)
    if (!(existing instanceof TFile)) {
      await plugin.app.vault.create(path, nextRaw)
      created += 1
    } else {
      const raw = await plugin.app.vault.read(existing)
      const split = splitNote(raw)
      // A note that is not the tree we wrote stays as the user left it.
      if (!split || !treeOwnedByFrontmatter(split.fm, split.body)) {
        keptBodies += 1
      } else if (nextRaw !== raw.replace(/\r\n/g, '\n')) {
        await plugin.app.vault.modify(existing, nextRaw)
        updated += 1
      }
    }
    if (i % 20 === 19) {
      opts?.onNotes?.(i + 1, total)
      await sleepMs(0)
    }
  }
  opts?.onNotes?.(total, total)
  applyCache(plugin, tree, 'mcp')
  const notes = plugin.app.vault
    .getMarkdownFiles()
    .filter((f) => f.path.startsWith(`${FOLDERS.dictNotes}/`)).length
  return { notes, created, updated, keptBodies, extras, pages }
}

function applyCache(
  plugin: FreedivingOsPlugin,
  cache: WikiTreeCache,
  source: DictSourceKind,
): DictCatalogState {
  const menus = normalizeDictMenus(cache.menus, cache.nodes)
  const state: DictCatalogState = {
    source,
    status: 'ready',
    error: null,
    kbId: cache.kbId,
    kbName: cache.kbName,
    menus,
    nodes: cache.nodes,
    entries: cache.nodes.map(nodeToEntry),
    loadedAt: cache.syncedAt,
    directoryTotals: cache.directoryTotals,
  }
  plugin.dictCatalog = state
  return state
}

/**
 * Load the vault cache. Opening a page stops there.
 * A forced refresh (资料分类) is what reads wiki_index from the server.
 * Concurrent callers share one in-flight promise (force coalesces after).
 */
export async function ensureDictCatalog(
  plugin: FreedivingOsPlugin,
  opts?: { force?: boolean },
): Promise<DictCatalogState> {
  const force = !!opts?.force
  if (plugin.dictEnsurePromise) {
    if (!force) return plugin.dictEnsurePromise
    try {
      await plugin.dictEnsurePromise
    } catch {
      /* continue into forced resync */
    }
  }
  const run = runEnsureDictCatalog(plugin, { force })
  // 存进 dictEnsurePromise 的是 finally 包装后的**新** Promise，回调里必须跟同一个
  // 引用比 —— 跟 `run` 比永远不相等，这个 in-flight promise 就再也不会被释放，
  // 之后每次拿到的都是早已 settled 的旧快照（旧的 source='cache'），
  // 渲染侧会拿它跟当前 catalog 比出假差异，把界面推进无限重绘。
  const tracked: Promise<DictCatalogState> = run.finally(() => {
    if (plugin.dictEnsurePromise === tracked) plugin.dictEnsurePromise = null
  })
  plugin.dictEnsurePromise = tracked
  return tracked
}

async function runEnsureDictCatalog(
  plugin: FreedivingOsPlugin,
  opts: { force: boolean },
): Promise<DictCatalogState> {
  const force = opts.force
  // Opening the page must not start another server pull. applyCache() used to
  // reset source to 'cache' on every call, so a live MCP connection fell
  // through into a full sync, wrote the file, re-rendered, and synced again.
  // That loop pegs the UI thread and clicks stop landing.
  if (!force && plugin.dictCatalog.status === 'error') {
    return plugin.dictCatalog
  }
  if (
    !force &&
    plugin.dictCatalog.status === 'ready' &&
    plugin.dictCatalog.nodes.length > 0 &&
    plugin.dictCatalog.source !== 'static'
  ) {
    return plugin.dictCatalog
  }
  const sid = kbServerId(plugin)
  const cfg = plugin.data.mcpServers.find((s) => s.id === sid)

  // Opening the drawer or the catalogue must not call wiki_index.
  // 「资料分类」 passes force; that is the server read.
  if (!force) {
    const cached = await readWikiTreeCache(plugin.app)
    if (cached?.nodes?.length) {
      applyCache(plugin, cached, 'cache')
      await landCachedWikiPages(plugin)
      return plugin.dictCatalog
    }
    if (plugin.dictCatalog.nodes.length && plugin.dictCatalog.source !== 'static') {
      return plugin.dictCatalog
    }
    plugin.dictCatalog = { ...emptyDictCatalog(), status: 'ready', source: 'static' }
    return plugin.dictCatalog
  }

  if (!cfg || !cfg.enabled) {
    if (plugin.dictCatalog.nodes.length && plugin.dictCatalog.source !== 'static') {
      return plugin.dictCatalog
    }
    plugin.dictCatalog = { ...emptyDictCatalog(), status: 'ready', source: 'static' }
    return plugin.dictCatalog
  }

  plugin.dictCatalog = {
    ...plugin.dictCatalog,
    status: 'loading',
    error: null,
  }

  try {
    if (!plugin.mcp.isConnected(kbServerId(plugin))) {
      await plugin.mcp.connect(kbServerId(plugin))
    }
    const tree = await syncWikiTreeFromMcp(plugin)
    await writeWikiTreeCache(plugin.app, tree)
    applyCache(plugin, tree, 'mcp')
    await landCachedWikiPages(plugin)
    return plugin.dictCatalog
  } catch (e) {
    const msg = sanitize(e instanceof Error ? e.message : String(e))
    const kind: 'unauthorized' | 'other' = isUnauthorizedError(e)
      ? 'unauthorized'
      : 'other'
    // Prefer existing cache over static on sync failure
    const cached = await readWikiTreeCache(plugin.app)
    if (cached?.nodes?.length) {
      const st = applyCache(plugin, cached, 'cache')
      st.error = msg
      st.errorKind = kind
      plugin.dictCatalog = st
      await landCachedWikiPages(plugin)
      return plugin.dictCatalog
    }
    plugin.dictCatalog = {
      ...emptyDictCatalog(),
      status: 'error',
      error: msg,
      errorKind: kind,
      source: 'static',
    }
    return plugin.dictCatalog
  }
}

async function syncWikiTreeFromMcp(
  plugin: FreedivingOsPlugin,
): Promise<WikiTreeCache> {
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    plugin.mcp.toolText(await plugin.mcp.callTool(kbServerId(plugin), name, args))

  const kbText = await call('list_knowledge_bases', {})
  if (headHas(kbText, /rate limit/i)) {
    throw new Error('DiveBuddy MCP rate limit — retry shortly; using local cache')
  }
  const kbJson = parseJsonish(kbText) as {
    knowledge_bases?: Array<{ id?: string; name?: string }>
  } | null
  const kb = kbJson?.knowledge_bases?.[0]
  let kbId = typeof kb?.id === 'string' ? kb.id : null
  let kbName = typeof kb?.name === 'string' ? kb.name : null
  if (!kbId) {
    const m = kbText.match(/"id"\s*:\s*"([0-9a-f-]{36})"/i)
    if (m) kbId = m[1]
  }
  if (!kbName) {
    const m = kbText.match(/"name"\s*:\s*"([^"]+)"/)
    if (m) kbName = m[1]
  }
  if (!kbId) {
    throw new Error(
      sanitize(
        kbText.trim().slice(0, 160) || 'no knowledge base on DiveBuddy MCP',
      ),
    )
  }

  // Prefer published wiki TOC — dictionary drawers use **concept** category_path.
  // DiveBuddy wiki_index: max 200/type/request + next_cursor; paginate until complete
  // (or until cursor stops advancing). Search harvest runs in background after cache write.
  let menus: WikiMenu[] = []
  let nodes: WikiNode[] = []
  let fromConceptSubcats = false
  let directoryTotals: WikiTreeCache['directoryTotals']
  try {
    const merged = await fetchWikiIndexUncapped(call, kbId)
    if (merged && !merged.unpublished) {
      const parsed = parseWikiIndexFromGroups(merged.groups)
      menus = parsed.menus
      fromConceptSubcats = hasConceptSubcatTaxonomy(
        parsed.nodes as WikiNode[],
      )
      const fromWikiDirectory = parsed.menus.some((m) => isWikiTypeId(m.id))
      const now = new Date().toISOString()
      for (const n of parsed.nodes) {
        nodes.push({
          ...n,
          summary: '',
          body: '',
          updatedAt: now,
        })
      }
      directoryTotals = {}
      for (const g of merged.groups) {
        const key = wikiTypeKey(g.type || '')
        if (
          (key === 'concept' || key === 'entity' || key === 'summary') &&
          typeof g.total === 'number'
        ) {
          directoryTotals[key] = g.total
        }
      }
      if (fromConceptSubcats || fromWikiDirectory) {
        /* keep parsed tree; skip doc classifier */
      }
    }
  } catch {
    /* wiki optional */
  }

  // Seed index page only when wiki directory is empty
  if (!nodes.length) {
    try {
      const indexBody = await readWikiBody(plugin, 'index', kbId)
      if (indexBody && indexBody.length > 40) {
        menus = [{ id: 'wiki-index', title: 'Wiki' }]
        nodes = [
          {
            id: 'mcp:wiki:index',
            menuId: 'wiki-index',
            slug: 'index',
            title: 'Wiki Index',
            summary: indexBody.slice(0, 160),
            body: indexBody,
            updatedAt: new Date().toISOString(),
          },
        ]
      }
    } catch {
      /* ignore */
    }
  }

  // Docs → topic menus only when concept/wiki directory TOC is unavailable
  if (!fromConceptSubcats && !nodes.some((n) => isWikiTypeId(n.menuId))) {
    const docTree = await buildTreeFromDocuments(plugin, kbId)
    const byId = new Map(nodes.map((n) => [n.id, n]))
    for (const n of docTree.nodes) byId.set(n.id, n)
    nodes = [...byId.values()]
    const menuMap = new Map(menus.map((m) => [m.id, m]))
    for (const m of docTree.menus) menuMap.set(m.id, m)
    menus = [...menuMap.values()]
  }

  if (!nodes.length) throw new Error('MCP returned no wiki/dict nodes')

  // Index rows update category and title. Summaries and article bodies stay
  // as stored. Entries the index does not list stay in the cache.
  const prevNodes = (await readWikiTreeCache(plugin.app))?.nodes || []
  const prevBySlug = new Map(
    prevNodes.filter((n) => n.slug).map((n) => [n.slug, n] as const),
  )
  const seen = new Set<string>()
  const kept: WikiNode[] = []
  for (const n of nodes) {
    if (!n.slug || seen.has(n.slug)) continue
    seen.add(n.slug)
    const old = prevBySlug.get(n.slug)
    if (old) {
      kept.push({
        ...old,
        menuId: n.menuId,
        categoryId: n.categoryId ?? old.categoryId,
        categoryPath: n.categoryPath ?? old.categoryPath,
        title: n.title || old.title,
        summary: old.summary,
        body: old.body,
        knowledgeId: old.knowledgeId || n.knowledgeId,
      })
      continue
    }
    kept.push({
      ...n,
      summary: '',
      body: '',
      bodyFull: false,
    })
  }
  for (const old of prevNodes) {
    if (!old.slug || seen.has(old.slug)) continue
    seen.add(old.slug)
    kept.push(old)
  }
  nodes = kept
  if (hasConceptSubcatTaxonomy(nodes)) {
    menus = rebuildMenusFromConceptNodes(nodes)
  }
  menus = normalizeDictMenus(menus, nodes)

  return {
    version: 1,
    kbId,
    kbName,
    syncedAt: new Date().toISOString(),
    menus,
    nodes,
    directoryTotals,
  }
}

/** Same pause 锦囊 leaves between batches, so a click can land between pages. */
const DICT_SYNC_PAUSE_MS = 400

function sleepMs(ms: number): Promise<void> {
  return new Promise((r) => window.setTimeout(r, ms))
}

/** One row of `list_documents`. Shared with 锦囊. */
export type KbDoc = {
  id: string
  title: string
  description: string
  parse_status?: string
}

/**
 * Page DiveBuddy documents the way 锦囊 does.
 * `page` + `page_size` are the arguments the server actually honors.
 * Stop when the page is short, the running count reaches `total`, or 40 pages.
 */
export async function listAllKbDocuments(
  plugin: FreedivingOsPlugin,
  kbId: string,
  opts?: {
    pageSize?: number
    pauseMs?: number
    onProgress?: (p: { docsTotal: number; docsDone: number }) => void
  },
): Promise<KbDoc[]> {
  const docs: KbDoc[] = []
  let page = 1
  const pageSize = Math.max(1, Math.min(100, opts?.pageSize ?? 100))
  const pauseMs = Math.max(0, opts?.pauseMs ?? 0)
  for (;;) {
    const raw = await plugin.mcp.callTool(kbServerId(plugin), 'list_documents', {
      knowledge_base_id: kbId,
      page,
      page_size: pageSize,
    })
    const text = plugin.mcp.toolText(raw)
    let parsed: {
      documents?: KbDoc[]
      total?: number
    } = {}
    try {
      parsed = JSON.parse(text) as typeof parsed
    } catch {
      break
    }
    const batch = Array.isArray(parsed.documents) ? parsed.documents : []
    for (const d of batch) {
      if (!d?.id) continue
      docs.push({
        id: String(d.id),
        title: String(d.title || d.id),
        description: String(d.description || ''),
        parse_status: d.parse_status,
      })
    }
    const total = typeof parsed.total === 'number' ? parsed.total : docs.length
    opts?.onProgress?.({ docsTotal: total, docsDone: docs.length })
    if (docs.length >= total || batch.length < pageSize) break
    page += 1
    if (page > 40) break
    if (pauseMs) await sleepMs(pauseMs)
  }
  return docs
}

/**
 * One `wiki_index` page. The tool accepts `next_cursor` and `offset`;
 * `next_cursor` wins, so this client sends only that. The first call
 * omits it. Each response holds at most 200 rows per type.
 */
async function readWikiIndexPage(
  call: (name: string, args?: Record<string, unknown>) => Promise<string>,
  kbId: string,
  cursor?: string,
): Promise<{ groups: WikiIndexGroup[]; unpublished?: boolean }> {
  const args: Record<string, unknown> = {
    knowledge_base_id: kbId,
    limit: WIKI_INDEX_PAGE_MAX,
  }
  if (cursor) args.next_cursor = cursor
  const text = await call('wiki_index', args)
  if (headHas(text, /not published/i)) return { groups: [], unpublished: true }
  if (headHas(text, /rate limit/i)) {
    throw new Error('词库服务限流，稍后再试')
  }
  let json: { groups?: WikiIndexGroup[] }
  try {
    json = JSON.parse(text) as { groups?: WikiIndexGroup[] }
  } catch {
    throw new Error('词库索引不是完整的一页')
  }
  if (!Array.isArray(json.groups)) return { groups: [] }
  return { groups: json.groups }
}

/** Background: fill concept slugs beyond wiki_index page via wiki_search (no client cap). */
export async function expandDictCatalogViaSearch(
  plugin: FreedivingOsPlugin,
): Promise<DictCatalogState | null> {
  const kbId = plugin.dictCatalog.kbId
  if (!kbId) return null
  const conceptTotal = (
    await readWikiTreeCache(plugin.app)
  )?.directoryTotals?.concept
  const conceptCached = plugin.dictCatalog.nodes.filter((n) =>
    String(n.slug || '').startsWith('concept/'),
  ).length
  if (typeof conceptTotal === 'number' && conceptCached >= conceptTotal) {
    return plugin.dictCatalog
  }
  if (conceptCached >= 2000) return plugin.dictCatalog // safety

  const call = async (name: string, args: Record<string, unknown> = {}) =>
    plugin.mcp.toolText(await plugin.mcp.callTool(kbServerId(plugin), name, args))

  if (!plugin.mcp.isConnected(kbServerId(plugin))) {
    await plugin.mcp.connect(kbServerId(plugin))
  }

  const already = new Set(plugin.dictCatalog.nodes.map((n) => n.slug))
  const harvested = await harvestConceptPagesViaSearch(call, kbId, already)
  if (!harvested.length) return plugin.dictCatalog

  const now = new Date().toISOString()
  const nodes = [...plugin.dictCatalog.nodes]
  for (const h of harvested) {
    const id = `mcp:wiki:${h.slug}`
    if (nodes.some((n) => n.id === id)) continue
    nodes.push({
      id,
      menuId: '未分类',
      categoryId: '未分类',
      categoryPath: ['未分类'],
      slug: h.slug,
      title: h.title || h.slug,
      summary: (h.summary || '').slice(0, 200),
      body: h.summary || h.title || h.slug,
      updatedAt: now,
    })
  }
  const menus = hasConceptSubcatTaxonomy(nodes)
    ? rebuildMenusFromConceptNodes(nodes)
    : normalizeDictMenus(plugin.dictCatalog.menus, nodes)
  const cached = await readWikiTreeCache(plugin.app)
  const tree: WikiTreeCache = {
    version: 1,
    kbId,
    kbName: plugin.dictCatalog.kbName,
    syncedAt: now,
    menus,
    nodes,
    directoryTotals: cached?.directoryTotals,
  }
  await writeWikiTreeCache(plugin.app, tree)
  return applyCache(plugin, tree, 'mcp')
}

/** True when cache still only has the directory/search blurb, not full wiki text. */
export function needsFullWikiBody(node: WikiNode | undefined | null): boolean {
  if (!node) return false
  if (!(node.id.startsWith('mcp:wiki:') || node.slug)) return false
  // Full body without relationship fields → re-read once for backlinks/sources.
  if (node.bodyFull && node.body) {
    return node.linkedFrom === undefined && node.linksTo === undefined
  }
  return true
}

async function readWikiPageRaw(
  plugin: FreedivingOsPlugin,
  slug: string,
  kbId: string,
): Promise<string> {
  const args = {
    slug,
    knowledge_base_id: kbId,
  }
  let text = ''
  try {
    text = plugin.mcp.toolText(
      await plugin.mcp.callTool(kbServerId(plugin), 'wiki_read_page', args),
    )
  } catch {
    text = ''
  }
  // Some DiveBuddy builds expose `wiki_read` as the article reader.
  if (!text || !hasSubstantialWikiBody(text)) {
    try {
      text =
        plugin.mcp.toolText(
          await plugin.mcp.callTool(kbServerId(plugin), 'wiki_read', args),
        ) || text
    } catch {
      /* keep wiki_read_page result */
    }
  }
  return text
}

async function readWikiBody(
  plugin: FreedivingOsPlugin,
  slug: string,
  kbId: string,
): Promise<string> {
  return parseWikiPage(await readWikiPageRaw(plugin, slug, kbId)).body
}

function hasSubstantialWikiBody(raw: string): boolean {
  const c =
    raw.match(/<content>([\s\S]*?)<\/content>/i)?.[1] ||
    raw.match(/<body>([\s\S]*?)<\/body>/i)?.[1] ||
    raw.match(/<markdown>([\s\S]*?)<\/markdown>/i)?.[1] ||
    raw.match(/<text>([\s\S]*?)<\/text>/i)?.[1]
  return !!(c && c.replace(/<\/?[^>]+>/g, '').trim().length > 120)
}

/** Parse DiveBuddy wiki_read_page XML into body + relationship refs. */
export function parseWikiPage(text: string): {
  body: string
  summary: string
  linksTo: WikiRef[]
  linkedFrom: WikiRef[]
  sources: WikiRef[]
} {
  const summaryRaw =
    text.match(/<summary>([\s\S]*?)<\/summary>/i)?.[1]?.trim() || ''
  const contentRaw =
    text.match(/<content>([\s\S]*)<\/content>/i)?.[1] ||
    text.match(/<body>([\s\S]*)<\/body>/i)?.[1] ||
    text.match(/<markdown>([\s\S]*)<\/markdown>/i)?.[1] ||
    text.match(/<text>([\s\S]*)<\/text>/i)?.[1] ||
    text.match(/<article>([\s\S]*)<\/article>/i)?.[1] ||
    (summaryRaw && !/<content|<body|<markdown|<text|<article/i.test(text)
      ? summaryRaw
      : text)
  // Keep [[slug|label]] for inline wiki links; strip other XML tags.
  const body = contentRaw
    .replace(/<\/?(?:wiki_page|metadata|relationships|sources|source|summary|content|body|markdown|text|article|links_to|linked_from|link|type|aliases|knowledge_base_id)(?:\s[^>]*)?>/gi, '')
    .replace(/<[^>[]+>/g, '')
    .replace(/\s+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 24000)

  const linksTo = parseWikiRelList(
    text.match(/<links_to>([\s\S]*?)<\/links_to>/i)?.[1] || '',
  )
  const linkedFrom = parseWikiRelList(
    text.match(/<linked_from>([\s\S]*?)<\/linked_from>/i)?.[1] || '',
  )
  const sourceIds = [
    ...(text.matchAll(/<source\b[^>]*knowledge_id="([^"]+)"/gi) || []),
  ].map((m) => m[1])
  const sources: WikiRef[] = sourceIds.map((id) => {
    const fromBack = linkedFrom.find(
      (r) =>
        r.knowledgeId === id ||
        r.slug === id ||
        r.slug === `summary/${id}` ||
        r.slug.endsWith(`/${id}`),
    )
    return {
      slug: fromBack?.slug || `summary/${id}`,
      title: fromBack?.title || `Summary · ${id.slice(0, 8)}`,
      kind: 'source' as const,
      knowledgeId: id,
    }
  })

  // Also harvest inline [[slug|label]] as outbound links when links_to empty.
  const inline = parseInlineWikiLinks(body)
  const linksMerged = mergeWikiRefs(linksTo, inline)

  return {
    body,
    summary: summaryRaw.replace(/<\/?[^>]+>/g, '').trim().slice(0, 240),
    linksTo: linksMerged,
    linkedFrom,
    sources,
  }
}

function parseWikiRelList(blob: string): WikiRef[] {
  const out: WikiRef[] = []
  const re =
    /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\](?:\s*\(([^)]*)\))?/g
  let m: RegExpExecArray | null
  while ((m = re.exec(blob))) {
    const slug = m[1].trim()
    if (!slug) continue
    const paren = (m[3] || '').trim()
    const label = (m[2] || '').trim()
    let title = label
    const knowledgeId = slug.startsWith('summary/')
      ? slug.slice('summary/'.length)
      : undefined
    if (!title && paren && !/^summary omitted/i.test(paren)) {
      if (knowledgeId) {
        // Source/summary blurbs → short display label for 来源文档 / 被链接
        title = paren.slice(0, 42).trim() + (paren.length > 42 ? '…' : '')
      } else if (paren.length <= 24 && !/[。；;指是为]/.test(paren)) {
        title = paren
      }
    }
    if (!title) title = slug.split('/').pop() || slug
    out.push({
      slug,
      title,
      kind: knowledgeId ? 'source' : 'wiki',
      knowledgeId,
    })
  }
  return mergeWikiRefs(out, [])
}

export function parseInlineWikiLinks(body: string): WikiRef[] {
  const out: WikiRef[] = []
  const re = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g
  let m: RegExpExecArray | null
  while ((m = re.exec(body))) {
    const slug = m[1].trim()
    if (!slug) continue
    out.push({
      slug,
      title: (m[2] || slug.split('/').pop() || slug).trim(),
      kind: slug.startsWith('summary/') ? 'source' : 'wiki',
      knowledgeId: slug.startsWith('summary/')
        ? slug.slice('summary/'.length)
        : undefined,
    })
  }
  return mergeWikiRefs(out, [])
}

function mergeWikiRefs(a: WikiRef[], b: WikiRef[]): WikiRef[] {
  const map = new Map<string, WikiRef>()
  for (const r of [...a, ...b]) {
    const key = r.slug.toLowerCase()
    const prev = map.get(key)
    if (!prev) {
      map.set(key, r)
      continue
    }
    // Prefer longer / better titles
    if ((r.title?.length || 0) > (prev.title?.length || 0)) map.set(key, { ...prev, ...r })
  }
  return [...map.values()]
}

/** Resolve a wiki slug to a catalogue node id (`mcp:wiki:…`). */
export function wikiNodeIdForSlug(slug: string): string {
  return slug.startsWith('mcp:wiki:') ? slug : `mcp:wiki:${slug}`
}

export function findWikiNodeBySlug(
  nodes: WikiNode[],
  slug: string,
): WikiNode | undefined {
  const id = wikiNodeIdForSlug(slug)
  return (
    nodes.find((n) => n.id === id || n.slug === slug) ||
    nodes.find((n) => n.slug.endsWith(`/${slug}`) || n.slug === slug.split('/').pop())
  )
}

export function findWikiNodeByKnowledgeId(
  nodes: WikiNode[],
  knowledgeId: string,
): WikiNode | undefined {
  return (
    nodes.find((n) => n.knowledgeId === knowledgeId) ||
    nodes.find(
      (n) =>
        n.slug === knowledgeId ||
        n.slug === `summary/${knowledgeId}` ||
        n.id.includes(knowledgeId),
    )
  )
}

/** Icon kind for tree leaves — concept lightbulb, entity/summary tag. */
export function wikiLeafIconKind(
  node: WikiNode,
): 'concept' | 'entity' | 'summary' {
  const s = (node.slug || '').toLowerCase()
  if (s.startsWith('entity/') || s.includes('/entity/')) return 'entity'
  if (s.startsWith('summary/') || s.includes('/summary/')) return 'summary'
  if (node.menuId === 'entity' || node.menuId === 'summary') {
    return node.menuId === 'entity' ? 'entity' : 'summary'
  }
  return 'concept'
}

type WikiIndexItem = {
  slug?: string
  title?: string
  name?: string
  summary?: string
  type?: string
  category_path?: string[] | string
  wiki_path?: string
  depth?: number
}

type WikiIndexGroup = {
  type?: string
  title?: string
  label?: string
  name?: string
  total?: number
  /** DiveBuddy published wiki uses items[]; older shapes used pages[] */
  items?: WikiIndexItem[]
  pages?: WikiIndexItem[]
  /** Offset-style cursor for the next page (stringified number). */
  next_cursor?: string | number | null
}

/** DiveBuddy wiki_index hard max per type per request (schema: max 200). */
const WIKI_INDEX_PAGE_MAX = 200
/** Safety stop if a cursor never clears. A full index is a handful of pages. */
const WIKI_INDEX_MAX_PAGES = 40
/** wiki_search hard max per request. */
const WIKI_SEARCH_PAGE_MAX = 50

function groupItems(g: WikiIndexGroup): WikiIndexItem[] {
  return [
    ...(Array.isArray(g.items) ? g.items : []),
    ...(Array.isArray(g.pages) ? g.pages : []),
  ]
}

/** Normalize concept category_path / wiki_path → path segments under 概念. */
export function normalizeCategoryPath(item: WikiIndexItem): string[] {
  if (Array.isArray(item.category_path)) {
    return item.category_path
      .map((s) => String(s || '').trim())
      .filter(Boolean)
  }
  if (typeof item.category_path === 'string' && item.category_path.trim()) {
    return item.category_path
      .split(/[/›>,]/)
      .map((s) => s.trim())
      .filter(Boolean)
  }
  if (item.wiki_path) {
    const parts = String(item.wiki_path)
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean)
    if (/^concept$/i.test(parts[0] || '')) parts.shift()
    // drop leaf page title when it matches item title
    if (parts.length >= 2) {
      const last = parts[parts.length - 1] || ''
      const title = (item.title || item.name || '').trim()
      if (title && (last === title || last.includes(title.slice(0, 8)))) {
        parts.pop()
      }
    }
    return parts
  }
  return []
}

function buildConceptSubcatTree(g: WikiIndexGroup): {
  menus: WikiMenu[]
  nodes: Omit<WikiNode, 'body' | 'updatedAt'>[]
} {
  const items = groupItems(g)
  const nodes: Omit<WikiNode, 'body' | 'updatedAt'>[] = []
  const nodeIds = new Set<string>()
  const counts = new Map<string, number>()

  for (const p of items) {
    const slug = (p.slug || p.title || p.name || '').trim()
    if (!slug) continue
    let path = normalizeCategoryPath(p)
    if (!path.length) path = ['未分类']
    const groupId = path[0]
    const categoryId =
      path.length >= 2 ? `${path[0]}::${path[1]}` : path[0]
    const id = `mcp:wiki:${slug}`
    if (nodeIds.has(id)) continue
    nodeIds.add(id)
    counts.set(groupId, (counts.get(groupId) || 0) + 1)
    nodes.push({
      id,
      menuId: groupId,
      categoryId,
      categoryPath: path,
      slug,
      title: p.title || p.name || slug,
      summary: (p.summary || '').slice(0, 200),
      knowledgeId: undefined,
    })
  }

  const menus: WikiMenu[] = [...counts.entries()]
    .map(([id, total]) => ({ id, title: id, total }))
    .sort(
      (a, b) =>
        (b.total || 0) - (a.total || 0) ||
        a.title.localeCompare(b.title, 'zh'),
    )
  return { menus, nodes }
}

function rebuildMenusFromConceptNodes(nodes: WikiNode[]): WikiMenu[] {
  const counts = new Map<string, number>()
  for (const n of nodes) {
    const id = nodeGroupId(n)
    if (isWikiTypeId(id)) continue
    counts.set(id, (counts.get(id) || 0) + 1)
  }
  return [...counts.entries()]
    .map(([id, total]) => ({ id, title: id, total }))
    .sort(
      (a, b) =>
        (b.total || 0) - (a.total || 0) ||
        a.title.localeCompare(b.title, 'zh'),
    )
}

/** Resume token from any group that still has one. One cursor covers every type. */
function wikiIndexNextCursor(groups: WikiIndexGroup[]): string | null {
  for (const g of groups) {
    if (g.next_cursor == null) continue
    const cursor = String(g.next_cursor).trim()
    if (cursor) return cursor
  }
  return null
}

function wikiIndexItemKey(item: WikiIndexItem): string {
  return (item.slug || item.title || item.name || '').trim()
}

function appendWikiIndexGroup(
  prev: WikiIndexGroup,
  page: WikiIndexGroup,
): WikiIndexGroup {
  const seen = new Set(groupItems(prev).map(wikiIndexItemKey).filter(Boolean))
  const items = [...groupItems(prev)]
  for (const item of groupItems(page)) {
    const key = wikiIndexItemKey(item)
    if (key && seen.has(key)) continue
    if (key) seen.add(key)
    items.push(item)
  }
  return {
    ...prev,
    total: typeof page.total === 'number' ? page.total : prev.total,
    items,
    pages: undefined,
    next_cursor: page.next_cursor,
  }
}

/**
 * Read every wiki_index page. The first call omits the cursor. Each later
 * call sends `next_cursor` from any group that still has one. Stop when
 * every group omits it, or when the same cursor comes back.
 */
async function fetchWikiIndexUncapped(
  call: (name: string, args?: Record<string, unknown>) => Promise<string>,
  kbId: string,
  opts?: { onPage?: (page: number) => void },
): Promise<{
  groups: WikiIndexGroup[]
  conceptTotal?: number
  unpublished?: boolean
} | null> {
  const byType = new Map<string, WikiIndexGroup>()
  let cursor: string | undefined
  const seenCursors = new Set<string>()
  for (let page = 0; page < WIKI_INDEX_MAX_PAGES; page++) {
    const res = await readWikiIndexPage(call, kbId, cursor)
    opts?.onPage?.(page + 1)
    if (res.unpublished) return { groups: [], unpublished: true }
    if (!res.groups.length) {
      if (page === 0) return null
      break
    }
    for (const g of res.groups) {
      const key = wikiTypeKey(g.type || g.title || g.label || g.name || 'wiki')
      const prev = byType.get(key)
      byType.set(key, prev ? appendWikiIndexGroup(prev, g) : {
        ...g,
        items: [...groupItems(g)],
        pages: undefined,
      })
    }
    const next = wikiIndexNextCursor(res.groups)
    if (!next || next === cursor || seenCursors.has(next)) break
    seenCursors.add(next)
    cursor = next
    await sleepMs(DICT_SYNC_PAUSE_MS)
  }
  if (!byType.size) return null
  const groups = [...byType.values()]
  const concept = groups.find(
    (g) => wikiTypeKey(g.type || g.title || '') === 'concept',
  )
  return {
    groups,
    conceptTotal:
      typeof concept?.total === 'number' ? concept.total : undefined,
  }
}

type HarvestedWikiPage = {
  slug: string
  title: string
  summary: string
}

function parseWikiSearchPages(text: string): HarvestedWikiPage[] {
  if (/rate limit/i.test(text)) return []
  const out: HarvestedWikiPage[] = []
  const blocks = String(text).split(/<\/page>/i)
  for (const block of blocks) {
    const link = block.match(/<link>\[\[([^|\]]+)(?:\|([^\]]*))?\]\]/i)
    if (!link) continue
    const slug = link[1].trim()
    if (!slug.startsWith('concept/')) continue
    const title = (link[2] || slug).trim()
    const summary = (
      block.match(/<summary>([\s\S]*?)<\/summary>/i)?.[1] || ''
    )
      .replace(/<[^>]+>/g, '')
      .trim()
    out.push({ slug, title, summary })
  }
  return out
}

/**
 * Prefix-walk wiki_search (^concept/…) — no client item cap; only API 50/req.
 * Two-level walk (letter → letter+letter); dig to 3 only when a bigram saturates.
 */
async function harvestConceptPagesViaSearch(
  call: (name: string, args?: Record<string, unknown>) => Promise<string>,
  kbId: string,
  already: Set<string>,
): Promise<HarvestedWikiPage[]> {
  const found = new Map<string, HarvestedWikiPage>()
  const letters = 'abcdefghijklmnopqrstuvwxyz'.split('')
  let cooldownUntil = 0

  const searchPrefix = async (prefix: string): Promise<HarvestedWikiPage[]> => {
    const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const args = {
      query: `^concept/${escaped}`,
      regex: true,
      knowledge_base_ids: [kbId],
      limit: WIKI_SEARCH_PAGE_MAX,
    }
    const now = Date.now()
    if (now < cooldownUntil) {
      await new Promise((r) => window.setTimeout(r, cooldownUntil - now))
    }
    let text = await call('wiki_search', args)
    if (/rate limit/i.test(text)) {
      cooldownUntil = Date.now() + 15000
      await new Promise((r) => window.setTimeout(r, 15000))
      text = await call('wiki_search', args)
      if (/rate limit/i.test(text)) return []
    }
    return parseWikiSearchPages(text)
  }

  const take = (pages: HarvestedWikiPage[]) => {
    for (const p of pages) {
      if (!already.has(p.slug)) found.set(p.slug, p)
    }
  }

  for (const a of letters) {
    const page1 = await searchPrefix(a)
    if (!page1.length) continue
    if (page1.length < WIKI_SEARCH_PAGE_MAX) {
      take(page1)
      continue
    }
    for (const b of letters) {
      const page2 = await searchPrefix(a + b)
      if (!page2.length) continue
      if (page2.length < WIKI_SEARCH_PAGE_MAX) {
        take(page2)
        continue
      }
      for (const c of letters) {
        const page3 = await searchPrefix(a + b + c)
        take(page3)
      }
    }
  }
  return [...found.values()]
}

function parseWikiIndexFromGroups(groups: WikiIndexGroup[]): {
  menus: WikiMenu[]
  nodes: Omit<WikiNode, 'body' | 'updatedAt'>[]
} {
  const concept = groups.find(
    (g) => wikiTypeKey(g.type || g.title || '') === 'concept',
  )
  if (concept && groupItems(concept).length) {
    return buildConceptSubcatTree(concept)
  }

  const menus: WikiMenu[] = []
  const nodes: Omit<WikiNode, 'body' | 'updatedAt'>[] = []
  const menuIds = new Set<string>()
  const nodeIds = new Set<string>()

  const addMenu = (id: string, title: string, total?: number) => {
    const key = isWikiTypeId(id) ? wikiTypeKey(id) : id
    if (menuIds.has(key)) {
      const existing = menus.find((m) => m.id === key)
      if (
        existing &&
        typeof total === 'number' &&
        (existing.total == null || total > existing.total)
      ) {
        existing.total = total
      }
      return
    }
    menuIds.add(key)
    menus.push({
      id: key,
      title: wikiMenuTitle(key, title),
      total: typeof total === 'number' ? total : undefined,
    })
  }

  const addPage = (
    slug: string,
    title: string,
    menuId: string,
    summary = '',
    menuTitle?: string,
    total?: number,
    categoryPath?: string[],
  ) => {
    const mid = isWikiTypeId(menuId) ? wikiTypeKey(menuId) : menuId
    addMenu(mid, menuTitle || wikiMenuTitle(mid), total)
    const id = `mcp:wiki:${slug}`
    if (nodeIds.has(id)) return
    nodeIds.add(id)
    const path = categoryPath?.length ? categoryPath : undefined
    const categoryId = path
      ? path.length >= 2
        ? `${path[0]}::${path[1]}`
        : path[0]
      : undefined
    nodes.push({
      id,
      menuId: path?.[0] || mid,
      categoryId,
      categoryPath: path,
      slug,
      title: title || slug,
      summary: summary.slice(0, 200),
      knowledgeId: undefined,
    })
  }

  for (const g of groups) {
    const mid = wikiTypeKey(g.type || g.title || g.label || g.name || 'wiki')
    const title = wikiMenuTitle(
      mid,
      g.title || g.label || g.name || g.type || mid,
    )
    const items = groupItems(g)
    const total =
      typeof g.total === 'number' ? g.total : items.length || undefined
    if (!items.length && !(typeof total === 'number' && total > 0)) continue
    if (!items.length) {
      addMenu(mid, title, total)
      continue
    }
    addMenu(mid, title, total)
    for (const p of items) {
      const slug = (p.slug || p.title || p.name || '').trim()
      if (!slug) continue
      addPage(
        slug,
        p.title || p.name || slug,
        mid,
        p.summary || '',
        title,
        total,
        normalizeCategoryPath(p),
      )
    }
  }

  if (hasConceptSubcatTaxonomy(nodes as WikiNode[])) {
    return buildConceptSubcatTree({
      type: 'concept',
      items: nodes.map((n) => ({
        slug: n.slug,
        title: n.title,
        summary: n.summary,
        category_path: n.categoryPath,
      })),
    })
  }

  menus.sort((a, b) => {
    const ia = (WIKI_TYPE_ORDER as readonly string[]).indexOf(a.id)
    const ib = (WIKI_TYPE_ORDER as readonly string[]).indexOf(b.id)
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib)
  })
  return { menus, nodes }
}


async function buildTreeFromDocuments(
  plugin: FreedivingOsPlugin,
  kbId: string,
): Promise<{ menus: WikiMenu[]; nodes: WikiNode[] }> {
  const docs = await listAllKbDocuments(plugin, kbId, {
    pauseMs: DICT_SYNC_PAUSE_MS,
  })

  const menuMap = new Map<string, WikiMenu>()
  const nodes: WikiNode[] = []

  for (const d of docs) {
    const menuTitle = classifyMenuTitle(`${d.title}\n${d.description}`)
    const menuId = menuTitle
    if (!menuMap.has(menuId)) {
      menuMap.set(menuId, { id: menuId, title: menuTitle })
    }
    const body = d.description

    const slug =
      sanitizeFileName(d.title)
        .toLowerCase()
        .replace(/\s+/g, '-')
        .slice(0, 60) || d.id.slice(0, 12)

    nodes.push({
      id: `mcp:doc:${d.id}`,
      menuId,
      slug,
      title: d.title.slice(0, 100),
      summary: (d.description || body).slice(0, 200),
      body: body || d.title,
      knowledgeId: d.id,
      updatedAt: new Date().toISOString(),
    })
  }

  return { menus: [...menuMap.values()], nodes }
}

/** Local + optional remote search over cached nodes. */
/**
 * Detail for 词典抽屉 and 资料目录.
 * Both read the one Markdown note under `60-资源/词典/`.
 * A keyword-tree placeholder can be replaced with the article.
 * A body the user edited is not overwritten, and is what both surfaces show.
 */
export async function hydrateDictEntry(
  plugin: FreedivingOsPlugin,
  entry: DictEntry,
): Promise<DictEntry> {
  let node = plugin.dictCatalog.nodes.find((n) => n.id === entry.id)
  const slug =
    node?.slug ||
    (entry.id.startsWith('mcp:wiki:')
      ? entry.id.slice('mcp:wiki:'.length)
      : entry.en?.toLowerCase() || '')

  const noteBody = async (): Promise<string | null> => {
    if (!slug) return null
    const note = await readDictNoteArticle(plugin.app, slug)
    if (!note || note.treeOwned || !note.body.trim()) return null
    return note.body
  }

  const edited = await noteBody()
  if (edited) {
    applyArticleToCatalog(plugin, entry.id, edited)
    return { ...entry, body: edited, title: node?.title || entry.title }
  }

  // 1) Memory already has the article — fold it into the note, do not write JSON.
  if (
    node?.bodyFull &&
    node.body &&
    (node.linkedFrom !== undefined || node.linksTo !== undefined)
  ) {
    if (slug) {
      try {
        await writeDictArticleIntoNote(plugin, node, node.body)
        const kept = await noteBody()
        if (kept) {
          applyArticleToCatalog(plugin, entry.id, kept)
          return { ...entry, body: kept, title: node.title || entry.title }
        }
      } catch {
        /* ignore */
      }
    }
    return nodeToEntry(node)
  }

  // 2) Older JSON page cache is only a migration source into the note.
  if (slug) {
    const page = await readWikiPageCache(plugin.app, slug)
    if (page?.bodyFull && page.body && node) {
      try {
        await writeDictArticleIntoNote(plugin, node, page.body)
      } catch {
        /* ignore */
      }
      const kept = (await noteBody()) || page.body
      applyArticleToCatalog(plugin, entry.id, kept)
      if (
        page.linkedFrom !== undefined ||
        page.linksTo !== undefined ||
        !plugin.mcp.isConnected(kbServerId(plugin))
      ) {
        return { ...entry, body: kept, title: page.title || entry.title }
      }
    }
  }

  try {
    if (!plugin.mcp.isConnected(kbServerId(plugin))) {
      await plugin.mcp.connect(kbServerId(plugin))
    }
  } catch {
    return node?.body ? { ...entry, body: node.body } : entry
  }
  if (!plugin.mcp.isConnected(kbServerId(plugin))) {
    return node?.body ? { ...entry, body: node.body } : entry
  }
  const kbId = plugin.dictCatalog.kbId
  try {
    if ((entry.id.startsWith('mcp:wiki:') || node?.slug) && slug) {
      const raw = await readWikiPageRaw(plugin, slug, kbId || '')
      const parsed = parseWikiPage(raw)
      const body = parsed.body
      if (
        body &&
        (body.length > 120 ||
          (node?.summary && body.length > node.summary.length + 20) ||
          (node?.body && body.length > node.body.length + 20) ||
          (!node?.bodyFull && body.length > (node?.body?.length || 0)))
      ) {
        const nodes = plugin.dictCatalog.nodes
        await patchNodeBody(plugin, entry.id, {
          body,
          bodyFull: true,
          summary: parsed.summary || undefined,
          linksTo: enrichWikiRefTitles(nodes, parsed.linksTo),
          linkedFrom: enrichWikiRefTitles(nodes, parsed.linkedFrom),
          sources: enrichSourceTitles(nodes, parsed),
        })
        return { ...entry, body }
      }
    }
    if (entry.id.startsWith('mcp:doc:') || node?.knowledgeId) {
      const knowledgeId =
        node?.knowledgeId || entry.id.slice('mcp:doc:'.length)
      const raw = plugin.mcp.toolText(
        await plugin.mcp.callTool(kbServerId(plugin), 'read_document', {
          knowledge_id: knowledgeId,
          offset: 0,
          limit: 40,
        }),
      )
      const chunks = [...raw.matchAll(/>([^<]{40,})</g)].map((x) =>
        x[1].replace(/\s+/g, ' ').trim(),
      )
      const body = (
        chunks.length ? chunks.join('\n\n') : raw.replace(/<[^>]+>/g, ' ')
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 24000)
      if (body && body.length > 80) {
        await patchNodeBody(plugin, entry.id, { body, bodyFull: true })
        return { ...entry, body }
      }
    }
  } catch {
    /* keep cache */
  }
  // Offline / MCP miss: still serve whatever local body we have
  node = plugin.dictCatalog.nodes.find((n) => n.id === entry.id)
  return node?.body ? { ...entry, body: node.body } : entry
}

function enrichWikiRefTitles(nodes: WikiNode[], refs: WikiRef[]): WikiRef[] {
  return refs.map((r) => {
    const hit =
      (r.knowledgeId && findWikiNodeByKnowledgeId(nodes, r.knowledgeId)) ||
      findWikiNodeBySlug(nodes, r.slug)
    const basename = r.slug.split('/').pop() || ''
    if (
      hit?.title &&
      hit.title !== r.knowledgeId &&
      hit.title !== basename &&
      hit.title !== r.slug
    ) {
      return { ...r, title: hit.title, slug: hit.slug || r.slug }
    }
    return r
  })
}

function enrichSourceTitles(
  nodes: WikiNode[],
  parsed: ReturnType<typeof parseWikiPage>,
): WikiRef[] {
  return parsed.sources.map((s) => {
    const hit =
      (s.knowledgeId && findWikiNodeByKnowledgeId(nodes, s.knowledgeId)) ||
      findWikiNodeBySlug(nodes, s.slug)
    const fromBack = parsed.linkedFrom.find(
      (r) =>
        r.knowledgeId === s.knowledgeId ||
        r.slug === s.slug ||
        (s.knowledgeId && r.slug.endsWith(s.knowledgeId)),
    )
    if (hit?.title) return { ...s, title: hit.title, slug: hit.slug || s.slug }
    if (
      fromBack?.title &&
      fromBack.title.length <= 48 &&
      !/^summary\s*·/i.test(fromBack.title) &&
      !/[。指是]/.test(fromBack.title)
    ) {
      return { ...s, title: fromBack.title, slug: fromBack.slug || s.slug }
    }
    // Prefer filename-like slug tail for summary sources.
    return {
      ...s,
      title: hit?.title || s.slug.split('/').pop() || s.title,
    }
  })
}

async function patchNodeBody(
  plugin: FreedivingOsPlugin,
  nodeId: string,
  patch: {
    body: string
    bodyFull?: boolean
    summary?: string
    linksTo?: WikiRef[]
    linkedFrom?: WikiRef[]
    sources?: WikiRef[]
  },
): Promise<void> {
  const idx = plugin.dictCatalog.nodes.findIndex((n) => n.id === nodeId)
  if (idx < 0) return
  const prev = plugin.dictCatalog.nodes[idx]
  const plainPreview = patch.body
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
  const next: WikiNode = {
    ...prev,
    body: patch.body,
    summary: (
      patch.summary ||
      (prev.summary && prev.summary.length > 40
        ? prev.summary
        : plainPreview.slice(0, 200))
    ).slice(0, 200),
    bodyFull: patch.bodyFull ?? true,
    linksTo: patch.linksTo ?? prev.linksTo,
    linkedFrom: patch.linkedFrom ?? prev.linkedFrom,
    sources: patch.sources ?? prev.sources,
    updatedAt: new Date().toISOString(),
  }
  plugin.dictCatalog.nodes[idx] = next
  plugin.dictCatalog.entries = plugin.dictCatalog.nodes.map(nodeToEntry)
  try {
    await writeDictArticleIntoNote(plugin, next, patch.body)
    if (next.slug) {
      const note = await readDictNoteArticle(plugin.app, next.slug)
      if (note && !note.treeOwned && note.body.trim() && note.body.trim() !== patch.body.trim()) {
        plugin.dictCatalog.nodes[idx] = { ...next, body: note.body }
        plugin.dictCatalog.entries = plugin.dictCatalog.nodes.map(nodeToEntry)
      }
    }
  } catch {
    /* ignore note persist errors */
  }
}
