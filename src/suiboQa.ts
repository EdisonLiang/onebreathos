/**
 * 锦囊随波 · DiveBuddy MCP Q&A cache
 * Local vault JSON first; answers filled via MCP `ask` on demand.
 */
import type FreedivingOsPlugin from './main'
import { DIVEBUDDY_MCP_ID } from './dictMcp'
import { FOLDERS } from './paths'

export const SUIBO_QA_PATH = `${FOLDERS.dictCache}/suibo-qa.json`

export type SuiboQaItem = {
  id: string
  /** Short spine label */
  spine: string
  question: string
  answer: string
  source: string
  /** DiveBuddy document id when synced from KB */
  knowledgeId?: string
  /** ISO time when answer was filled via MCP ask */
  answeredAt?: string
}

export type SuiboQaCache = {
  version: 1
  source: 'seed' | 'cache' | 'mcp'
  syncedAt: string
  items: SuiboQaItem[]
  /** Last full KB sync stats */
  sync?: {
    docsTotal: number
    docsSynced: number
    questionsFromKb: number
    finishedAt: string
    note?: string
  }
}

/** Research / open questions harvested from DiveBuddy (store docs/divebuddy-kb-questions.md). */
const SEED: Array<{ q: string; source: string }> = [
  {
    source: 'ep092890.pdf',
    q: '在最大屏气期间，心脏产生了什么感觉信息？这些信息如何有助于控制心血管系统从而最终允许对严重的血氧下降产生耐受？',
  },
  {
    source: 'ep092890.pdf',
    q: '在窒息突破点之前、屏气终止之前，迷走神经活动的心脏调制是否发生变化？特别是在可能伴有或不伴有心动过缓的时期。',
  },
  {
    source: 'ep091346.pdf',
    q: '精英闭气潜水员的呼吸肌力量是否比非潜水员更大？',
  },
  {
    source: 'ep091346.pdf',
    q: '一次最大屏气是否会引发呼吸肌疲劳？',
  },
  {
    source: 'ep091346.pdf',
    q: '精英闭气潜水员的呼吸肌是否具有更强的抗疲劳特性？这可能是使他们在这项运动中取得成功的重要特征。',
  },
  {
    source: 'ep091346.pdf',
    q: '精英闭气潜水员的肺和/或胸壁顺应性是否比非潜水员更大？这可能影响他们在屏气停止前吸入大量气体的能力。',
  },
  {
    source: 'ep091346.pdf',
    q: '呼吸肌是否通过生理或心理生理机制——例如严重低氧血症、头晕或极度呼吸困难——在最大屏气的终止中发挥作用？如果有的话，其作用是什么？',
  },
  {
    source: 'ep091346.pdf',
    q: '在停止屏气潜水活动后，潜水员中对低氧血症的钝化肺血管反应是否仍然存在？',
  },
  {
    source: 'ep091346.pdf',
    q: '屏气潜水员在衰老过程中肺功能如何变化？反复发生的"肺部挤压"事件是否会导致肺气肿等长期问题？',
  },
  {
    source: 'ep091346.pdf',
    q: '鉴于潜水员对肺泡低氧的肺血管收缩反应减弱，屏气训练能否作为肺动脉高压的治疗干预手段？',
  },
  {
    source: 'FIPS survey',
    q: '俗称"肺部挤压"的肺部病理的确切病理生理学机制是什么？',
  },
  {
    source: 'FIPS survey',
    q: '肺部挤压损伤随时间的恢复模式是什么？',
  },
  {
    source: 'GI barotrauma',
    q: '由咽鼓管充气(GI)引起的气压伤对累积性肺损伤的长期影响是什么？',
  },
  {
    source: 'Sports-related lung injury',
    q: '屏气潜水员(BHD)中肺部损伤的发生率是多少？大部分轻微不适的潜水员可能不会寻求医疗帮助。',
  },
  {
    source: 'Sports-related lung injury',
    q: 'BHD中反复发生的轻微肺部损伤是否会导致长期的肺部并发症？',
  },
  {
    source: 'Sports-related lung injury',
    q: '与潜水和浸入相关的肺部损伤是如何发展的？这一机制是否已被识别？',
  },
  {
    source: 'Sports-related lung injury',
    q: '受试者在水下时的哪些生理参数构成了对屏气潜水肺部损伤病因机制研究的主要限制？',
  },
  {
    source: 'Ama divers',
    q: '重复性屏气潜水后DCI（潜水兼容损伤）事件的机制是什么？',
  },
  {
    source: 'Ama divers',
    q: '日本阿玛女潜水员神经系统潜水事故的路径生理学是如何运作的？鉴于它可能是多因素的且尚不清楚。',
  },
  {
    source: 'Arterial blood gas',
    q: '屏气潜水员中的减压病(DCS)是否是一个真实的现象？随着竞技性屏气潜水变得更深更久，其真正的风险特征是什么？',
  },
  {
    source: 'Haenyeo',
    q: '考虑到大多数基因的多效性本质，驱动潜水人群中观察到的遗传适应信号的真实选择压力是什么？',
  },
  {
    source: 'Haenyeo',
    q: 'Haenyeo潜水员的潜水遗传适应与妊娠高血压疾病之间可能存在怎样的关系？',
  },
  {
    source: 'Haenyeo',
    q: '在这些人群中，人口统计学的混杂效应对可能的遗传适应信号还有哪些影响？',
  },
  {
    source: 'ep091346.pdf',
    q: '精英自由潜水员的呼吸肌力量如何？',
  },
  {
    source: 'ep091346.pdf',
    q: '最大屏气是否会引发呼吸肌疲劳？',
  },
  {
    source: 'ep091346.pdf',
    q: '优秀闭气潜水员的呼吸肌是否具有抗疲劳特性？',
  },
  {
    source: 'ep091346.pdf',
    q: '闭气潜水员的肺和/或胸壁顺应性是否发生改变？',
  },
  {
    source: 'ep091346.pdf',
    q: '在停止潜水活动后，这种对低氧反应的减弱是否持续存在？',
  },
  {
    source: 'ep091346.pdf',
    q: '如果反复发生肺部挤压，可能会导致肺气肿等长期问题吗？',
  },
  {
    source: 's10645-020-09373-y.pdf',
    q: '男性和女性在冒险行为方面是否存在差异？',
  },
  {
    source: 's10645-020-09373-y.pdf',
    q: '观察到的行为能否推广到现实世界的决策中？',
  },
  {
    source: 's10645-020-09373-y.pdf',
    q: '如果感觉寻求的回报足够大，女性是否像男性一样愿意接受这些活动相关的风险？',
  },
  {
    source: 'ep092890.pdf',
    q: '确认心房受体的身份必须依赖于对心脏的侵入性研究，或者至少使用插入心房或肺静脉的气球导管对感受野进行离散的机械刺激。',
  },
  {
    source: 'ep092890.pdf',
    q: '这种记录是否由牵拉感受器活动在保持瓣膜关闭的乳头肌中占主导地位？',
  },
  {
    source: 'ep092890.pdf',
    q: '甚至不清楚是否存在这样的末梢。',
  },
  {
    source: 'ep092890.pdf',
    q: '我们尚不清楚检测到心脏调制活动的多单位位点是由传入轴突、传出轴突还是两者共同构成。',
  },
  {
    source: 'GI barotrauma',
    q: '这种气压伤的长期影响尚不确定，需要进行纵向研究以评估累积性肺损伤。',
  },
  {
    source: 'jp291367.pdf',
    q: '建立功能相关性仍是一个关键问题。',
  },
  {
    source: 'jp291367.pdf',
    q: '这些分子适应是否带来有意义的生理优势？',
  },
  {
    source: 'jp291367.pdf',
    q: '微血管适应在肌肉灌注受限条件下（即屏气期间）的功能表达如何？',
  },
  {
    source: 'jp291367.pdf',
    q: '这些适应是否在屏气潜水员的运动中导致可测量的肌肉氧合动力学或恢复差异？',
  },
  {
    source: 'jp291367.pdf',
    q: '支撑这些适应的分子通路仍有待确定。',
  },
  {
    source: 'whale emboli summary',
    q: '深潜鲸类为何具有更高的减压相关症状风险？',
  },
  {
    source: 'whale emboli summary',
    q: '如何通过延长潜水时间或在潜水期间更加活跃导致二氧化碳水平升高，可能会引发气泡形成？',
  },
  {
    source: 'whale emboli summary',
    q: '为了更好地理解和管理这一风险，需要进一步研究人为噪音对鲸类气体交换、心输出量和血液分布的具体生理影响。',
  },
  {
    source: 'tummo-yoga',
    q: '目前尚未对拙火瑜伽冥想期间的局部皮肤血流量或区域代谢率进行过直接测量。',
  },
  {
    source: 'tummo-yoga',
    q: '关于这些僧侣如何能够操控通常被认为完全自动且无意识的生理系统（如血流和代谢），目前缺乏科学假说支持。',
  },
  {
    source: 'tummo-yoga',
    q: '未来研究需进一步阐明调控这种代谢燃料转换的分子机制。',
  },
]

function spineLabel(question: string, index: number): string {
  const cleaned = question
    .replace(/^[0-9.、\s]+/, '')
    .replace(/[？?。！!].*$/, '')
    .trim()
  const chars = [...cleaned]
  if (chars.length <= 8) return chars.join('') || `问${index + 1}`
  return `${chars.slice(0, 7).join('')}…`
}

export function seedSuiboQa(): SuiboQaCache {
  return {
    version: 1,
    source: 'seed',
    syncedAt: new Date().toISOString(),
    items: SEED.map((row, i) => ({
      id: `sq-${String(i + 1).padStart(3, '0')}`,
      spine: spineLabel(row.q, i),
      question: row.q,
      answer: '',
      source: row.source,
    })),
  }
}

export function emptySuiboQa(): SuiboQaCache {
  return { version: 1, source: 'seed', syncedAt: '', items: [] }
}

function asCache(raw: unknown): SuiboQaCache | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Partial<SuiboQaCache>
  if (!Array.isArray(o.items)) return null
  const items: SuiboQaItem[] = o.items
    .map((it, i) => {
      if (!it || typeof it !== 'object') return null
      const q = String((it as SuiboQaItem).question || '').trim()
      if (!q) return null
      const id =
        String((it as SuiboQaItem).id || '').trim() ||
        `sq-${String(i + 1).padStart(3, '0')}`
      const knowledgeId = String((it as SuiboQaItem).knowledgeId || '').trim()
      return {
        id,
        spine:
          String((it as SuiboQaItem).spine || '').trim() ||
          spineLabel(q, i),
        question: q,
        answer: String((it as SuiboQaItem).answer || ''),
        source: String((it as SuiboQaItem).source || ''),
        knowledgeId: knowledgeId || undefined,
        answeredAt: (it as SuiboQaItem).answeredAt,
      }
    })
    .filter(Boolean) as SuiboQaItem[]
  if (!items.length) return null
  return {
    version: 1,
    source: o.source === 'mcp' || o.source === 'cache' ? o.source : 'cache',
    syncedAt: String(o.syncedAt || ''),
    items,
    sync: o.sync,
  }
}

/** Merge seed questions with any existing vault answers (prefer vault). */
function mergeWithSeed(cached: SuiboQaCache | null): SuiboQaCache {
  const seed = seedSuiboQa()
  if (!cached?.items.length) return seed
  const byQ = new Map(
    cached.items.map((it) => [it.question, it] as const),
  )
  const byId = new Map(cached.items.map((it) => [it.id, it] as const))
  const items = seed.items.map((s) => {
    const hit = byId.get(s.id) || byQ.get(s.question)
    if (!hit) return s
    return {
      ...s,
      spine: hit.spine || s.spine,
      answer: hit.answer || s.answer,
      answeredAt: hit.answeredAt || s.answeredAt,
      source: hit.source || s.source,
    }
  })
  // Keep any extra vault-only items
  for (const it of cached.items) {
    if (!items.some((x) => x.id === it.id || x.question === it.question)) {
      items.push(it)
    }
  }
  return {
    version: 1,
    source: cached.source === 'mcp' ? 'mcp' : 'cache',
    syncedAt: cached.syncedAt || seed.syncedAt,
    items,
  }
}

export async function loadSuiboQa(
  plugin: FreedivingOsPlugin,
): Promise<SuiboQaCache> {
  const path = SUIBO_QA_PATH
  try {
    const exists = await plugin.app.vault.adapter.exists(path)
    if (exists) {
      const raw = JSON.parse(await plugin.app.vault.adapter.read(path))
      const parsed = asCache(raw)
      if (parsed) return mergeWithSeed(parsed)
    }
  } catch {
    /* fall through to seed */
  }
  return seedSuiboQa()
}

export async function saveSuiboQa(
  plugin: FreedivingOsPlugin,
  cache: SuiboQaCache,
): Promise<void> {
  const folder = FOLDERS.dictCache
  if (!(await plugin.app.vault.adapter.exists(folder))) {
    await plugin.app.vault.adapter.mkdir(folder)
  }
  const payload: SuiboQaCache = {
    ...cache,
    version: 1,
    syncedAt: new Date().toISOString(),
  }
  await plugin.app.vault.adapter.write(
    SUIBO_QA_PATH,
    JSON.stringify(payload, null, 2),
  )
  plugin.suiboQa = payload
}

/** Load local cache into plugin (prefer vault). */
export async function ensureSuiboQa(
  plugin: FreedivingOsPlugin,
): Promise<SuiboQaCache> {
  if (plugin.suiboQaEnsurePromise) return plugin.suiboQaEnsurePromise
  plugin.suiboQaEnsurePromise = (async () => {
    const cache = await loadSuiboQa(plugin)
    plugin.suiboQa = cache
    // Persist seed on first run so vault has a durable local cache
    const exists = await plugin.app.vault.adapter.exists(SUIBO_QA_PATH)
    if (!exists) await saveSuiboQa(plugin, cache)
    return plugin.suiboQa
  })().finally(() => {
    plugin.suiboQaEnsurePromise = null
  })
  return plugin.suiboQaEnsurePromise
}

function stripAskNoise(text: string): string {
  let out = text
    .replace(/<kb\b[^>]*>[\s\S]*?<\/kb>/gi, '')
    .replace(/<citation\b[^>]*>[\s\S]*?<\/citation>/gi, '')
    .replace(/chunk_id[=:][^\s)\]>]+/gi, '')
  // Drop DiveBuddy ask "thinking out loud" preambles before the real answer.
  const markers = [
    /^#{1,3}\s*回答\s*\n+/i,
    /(?:^|\n)(?=\*\*[^*]{4,80}\*\*)/,
    /(?:^|\n)(?=根据(?:现有)?文献)/,
    /(?:^|\n)(?=现有文献)/,
    /(?:^|\n)(?=该文献)/,
    /(?:^|\n)(?=\d+\.\s)/,
  ]
  for (const re of markers) {
    const m = out.match(re)
    if (m && typeof m.index === 'number' && m.index > 0 && m.index < out.length * 0.7) {
      out = out.slice(m.index).replace(/^\n+/, '')
      break
    }
  }
  out = out
    .replace(/^(?:我来搜索|让我|现在让我)[^\n]*\n+/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return out
}

/** Fill one answer via DiveBuddy `ask`; persist to vault. Prefer existing answer. */
export async function hydrateSuiboAnswer(
  plugin: FreedivingOsPlugin,
  id: string,
): Promise<SuiboQaItem | null> {
  await ensureSuiboQa(plugin)
  const cache = plugin.suiboQa
  const item = cache.items.find((it) => it.id === id)
  if (!item) return null
  if (item.answer.trim()) return item

  if (!plugin.mcp.isConnected(DIVEBUDDY_MCP_ID)) {
    try {
      await plugin.mcp.connect(DIVEBUDDY_MCP_ID)
    } catch {
      return item
    }
  }
  const kbId = plugin.dictCatalog.kbId
  const prompt = `${item.question}\n\n请用中文简要作答（可分点），并注明文献依据。若文献未给出确定结论，请明确写出「尚无定论 / 开放问题」。`
  try {
    const args: Record<string, unknown> = { question: prompt }
    if (kbId) {
      args.kb_id = kbId
      args.knowledge_base_id = kbId
    }
    const raw = await plugin.mcp.callTool(DIVEBUDDY_MCP_ID, 'ask', args)
    const text = stripAskNoise(plugin.mcp.toolText(raw))
    if (!text.trim()) return item
    item.answer = text
    item.answeredAt = new Date().toISOString()
    cache.source = 'mcp'
    await saveSuiboQa(plugin, cache)
  } catch {
    /* keep unanswered; UI shows loading / empty hint */
  }
  return item
}

export function drawSuiboQa(
  items: SuiboQaItem[],
  excludeId?: string,
): SuiboQaItem | null {
  const pool = excludeId
    ? items.filter((t) => t.id !== excludeId)
    : items.slice()
  if (!pool.length) return null
  return pool[Math.floor(Math.random() * pool.length)]!
}

type KbDoc = {
  id: string
  title: string
  description: string
  parse_status?: string
}

function parseQuestionLines(text: string): string[] {
  const cleaned = stripAskNoise(text)
    .replace(/^session_id:.*$/gim, '')
    .trim()
  const out: string[] = []
  for (const line of cleaned.split(/\n+/)) {
    const t = line
      .replace(/^\s*(?:[-*]|\d+[.)、]|Q\d+[:：.]|[（(]\d+[）)])\s*/i, '')
      .replace(/^【[^】]+】\s*/, '')
      .trim()
    if (t.length < 8 || t.length > 240) continue
    if (/^(文档|Document|根据|以下|如下|共|总计|总结|结论)/i.test(t)) continue
    if (!/[？?]|是否|如何|怎样|什么|为何|能否|有没有|吗/.test(t)) continue
    out.push(t.replace(/\s+/g, ' '))
  }
  // de-dupe
  const seen = new Set<string>()
  return out.filter((q) => {
    const k = q.toLowerCase()
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

async function listAllKbDocuments(
  plugin: FreedivingOsPlugin,
  kbId: string,
): Promise<KbDoc[]> {
  const docs: KbDoc[] = []
  let page = 1
  const pageSize = 100
  for (;;) {
    const raw = await plugin.mcp.callTool(DIVEBUDDY_MCP_ID, 'list_documents', {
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
    if (docs.length >= total || batch.length < pageSize) break
    page += 1
    if (page > 40) break
  }
  return docs
}

function mergePreserveAnswers(
  existing: SuiboQaItem[],
  incoming: SuiboQaItem[],
): SuiboQaItem[] {
  const byQ = new Map(existing.map((it) => [it.question, it] as const))
  const byId = new Map(existing.map((it) => [it.id, it] as const))
  const out: SuiboQaItem[] = []
  const seenQ = new Set<string>()
  for (const it of incoming) {
    const hit = byId.get(it.id) || byQ.get(it.question)
    const merged: SuiboQaItem = hit
      ? {
          ...it,
          answer: hit.answer || it.answer,
          answeredAt: hit.answeredAt || it.answeredAt,
          spine: it.spine || hit.spine,
        }
      : it
    if (seenQ.has(merged.question)) continue
    seenQ.add(merged.question)
    out.push(merged)
  }
  // keep prior items not covered (e.g. research seed still useful)
  for (const it of existing) {
    if (seenQ.has(it.question)) continue
    seenQ.add(it.question)
    out.push(it)
  }
  return out
}

/**
 * Sync ALL DiveBuddy KB questions into vault cache.
 * MCP has no list_questions tool; REST /api/questions rejects the MCP token.
 * Strategy: paginate list_documents, then batch-ask for 3 questions / doc
 * (matches question_generation_config.question_count=3), persist Q locally.
 * Existing answers are preserved.
 */
export async function syncSuiboQaFromKb(
  plugin: FreedivingOsPlugin,
  opts?: {
    batchSize?: number
    onProgress?: (p: {
      docsTotal: number
      docsDone: number
      questions: number
    }) => void
  },
): Promise<SuiboQaCache> {
  await ensureSuiboQa(plugin)
  if (!plugin.mcp.isConnected(DIVEBUDDY_MCP_ID)) {
    await plugin.mcp.connect(DIVEBUDDY_MCP_ID)
  }
  const kbId = plugin.dictCatalog.kbId
  if (!kbId) throw new Error('DiveBuddy knowledge base id missing — sync wiki first')

  const docs = (await listAllKbDocuments(plugin, kbId)).filter(
    (d) => !d.parse_status || /complete|done|ready/i.test(d.parse_status),
  )
  const batchSize = Math.max(4, Math.min(12, opts?.batchSize ?? 8))
  const generated: SuiboQaItem[] = []
  let seq = 0
  let sessionId = ''

  for (let i = 0; i < docs.length; i += batchSize) {
    const batch = docs.slice(i, i + batchSize)
    const listing = batch
      .map((d, n) => {
        const desc = d.description.replace(/\s+/g, ' ').slice(0, 160)
        return `${n + 1}. id=${d.id}\n   title=${d.title}\n   summary=${desc || '（无摘要）'}`
      })
      .join('\n')
    const prompt = [
      '知识库已启用 question_generation_config（每篇 3 题）。',
      '请针对下列每篇文献输出恰好 3 道中文练习/自测问句。',
      '若知识库里已有该文档的 Generated Questions，优先原样列出；否则根据标题与摘要生成。',
      '格式严格：',
      '### <文档 title 短名>',
      '1. <问句>',
      '2. <问句>',
      '3. <问句>',
      '不要答案、不要解释、不要英文翻译。',
      '',
      listing,
    ].join('\n')

    const args: Record<string, unknown> = {
      question: prompt,
      knowledge_base_id: kbId,
      kb_id: kbId,
    }
    if (sessionId) args.session_id = sessionId

    let text = ''
    try {
      const raw = await plugin.mcp.callTool(DIVEBUDDY_MCP_ID, 'ask', args)
      text = plugin.mcp.toolText(raw)
      const sid = text.match(/session_id:\s*([a-f0-9-]{16,})/i)?.[1]
      if (sid) sessionId = sid
    } catch {
      // soft-fail one batch; continue
      opts?.onProgress?.({
        docsTotal: docs.length,
        docsDone: Math.min(docs.length, i + batch.length),
        questions: generated.length,
      })
      continue
    }

    // Split by ### headings tied to batch order when possible
    const sections = text.split(/^#{1,3}\s+/m).slice(1)
    if (sections.length >= Math.min(2, batch.length)) {
      for (let s = 0; s < batch.length; s++) {
        const doc = batch[s]!
        const section = sections[s] || ''
        const qs = parseQuestionLines(section).slice(0, 3)
        for (const q of qs) {
          seq += 1
          generated.push({
            id: `kb-${doc.id.slice(0, 8)}-${seq}`,
            spine: spineLabel(q, seq - 1),
            question: q,
            answer: '',
            source: doc.title.slice(0, 80),
            knowledgeId: doc.id,
          })
        }
        // fallback: if section yielded <3, pad from global parse scoped later
        if (qs.length < 3) {
          /* leave short; next global parse may not map cleanly */
        }
      }
    } else {
      // Flat list — distribute 3 per doc in order
      const qs = parseQuestionLines(text)
      for (let s = 0; s < batch.length; s++) {
        const doc = batch[s]!
        const slice = qs.slice(s * 3, s * 3 + 3)
        for (const q of slice) {
          seq += 1
          generated.push({
            id: `kb-${doc.id.slice(0, 8)}-${seq}`,
            spine: spineLabel(q, seq - 1),
            question: q,
            answer: '',
            source: doc.title.slice(0, 80),
            knowledgeId: doc.id,
          })
        }
      }
    }

    opts?.onProgress?.({
      docsTotal: docs.length,
      docsDone: Math.min(docs.length, i + batch.length),
      questions: generated.length,
    })
    // gentle pacing for rate limits
    await new Promise((r) => setTimeout(r, 400))
  }

  const prior = plugin.suiboQa.items || []
  const seedItems = seedSuiboQa().items
  const merged = mergePreserveAnswers(prior, [
    ...generated,
    // keep research seed questions if not already present
    ...seedItems,
  ])

  // renumber stable-ish ids for display order
  const items = merged.map((it, i) => ({
    ...it,
    id: it.knowledgeId
      ? it.id.startsWith('kb-')
        ? it.id
        : `kb-${String(i + 1).padStart(4, '0')}`
      : it.id.startsWith('sq-')
        ? it.id
        : `sq-${String(i + 1).padStart(4, '0')}`,
  }))

  const cache: SuiboQaCache = {
    version: 1,
    source: 'mcp',
    syncedAt: new Date().toISOString(),
    items,
    sync: {
      docsTotal: docs.length,
      docsSynced: docs.length,
      questionsFromKb: generated.length,
      finishedAt: new Date().toISOString(),
      note:
        'MCP has no list_questions; REST /api/questions unauthorized with MCP token. Synced via list_documents + ask (3 Q/doc).',
    },
  }
  await saveSuiboQa(plugin, cache)
  return cache
}
