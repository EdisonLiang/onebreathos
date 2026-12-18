import { TFile, type App } from 'obsidian'
import {
  SEED_ABILITY_POINTS,
  SEED_TEMPLATE_CARD_IDS,
  cardFromAbility,
  findSeedAbility,
  kindLabel,
  type AbilityPoint,
  type LessonTemplate,
  type TemplateCard,
} from './abilityPoints'
import { CAPABILITY_PATH, FOLDERS, SESSION_ROOTS, newId, sanitizeFileName } from './paths'
import { fmDate, fmStr, localDateKey, yamlDate } from './frontmatter'
import { filesUnder, filesUnderAll } from './vaultScan'
import { licenseGate } from './license'
import { resolveTrack } from './nervousTrack'
import {
  TRAINING_TYPE_LABEL_ZH,
  type PlanFieldKey,
  assignSetTypes,
  defaultPlan,
  inferTemplateType,
  inferTrainingType,
  planSummaryLines,
} from './trainingTypes'
import { isReadableSchema, schemaLabel } from './schema'
import { withCacheSettled } from './cacheSettle'
import {
  FO_SCHEMA,
  TRAINING_TYPES,
  type FoCapability,
  type FoFeeling,
  type FoProject,
  type FoSession,
  type FoSetCard,
  type ProjectStartFlow,
  type ProjectType,
  type TrainingType,
} from './types'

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

export async function ensureVaultLayout(app: App): Promise<void> {
  for (const path of Object.values(FOLDERS)) {
    await ensureFolder(app, path)
  }
}

/**
 * YAML 标量转义。
 *
 * 含换行的值必须加引号 —— YAML 的 plain scalar 不能跨行，写出去会让整个
 * frontmatter 解析失败，Obsidian 的 metadataCache 读不到，插件就读不到这篇笔记。
 */
function yamlEscape(value: string): string {
  if (/[:#{}[\],&*?|>!%@`'"\\\n\r]/.test(value) || /^\s|\s$/.test(value)) {
    return JSON.stringify(value)
  }
  return value
}

/**
 * 读 frontmatter —— 只走 metadataCache。
 *
 * 缓存是异步刷新的：写完盘立刻读，拿到的可能是旧值（新建文件更是读不到）。
 * 写入路径统一走 `withCacheSettled` 等缓存追上了再读。
 */
function fm(file: TFile, app: App): Record<string, unknown> | undefined {
  return app.metadataCache.getFileCache(file)?.frontmatter
}

/** 同一个文件只警告一次，避免刷屏。 */
const schemaWarned = new Set<string>()

/**
 * 读 frontmatter，并按 schema 版本过滤：比当前版本新的笔记一律不读。
 * 没有 fo_schema 的旧笔记照读（legacy），但会在控制台点名。
 */
function fmCompatible(
  file: TFile,
  app: App,
): Record<string, unknown> | undefined {
  const meta = fm(file, app)
  if (isReadableSchema(meta)) return meta
  if (!schemaWarned.has(file.path)) {
    schemaWarned.add(file.path)
    console.warn(
      `[freediving-os] 跳过 schema 过新的笔记: ${file.path} (${schemaLabel(meta)})`,
    )
  }
  return undefined
}

/* ---------- ability / templates (课卡) ---------- */

function abilityNoteContent(ap: AbilityPoint): string {
  return [
    '---',
    `fo_schema: ${FO_SCHEMA}`,
    'fo_type: ability_point',
    `ability_point_id: ${ap.id}`,
    `kind: ${ap.kind}`,
    `title: ${yamlEscape(ap.title)}`,
    `modality: ${ap.modality}`,
    `location: ${ap.location}`,
    `target: ${yamlEscape(ap.target)}`,
    `safety: ${yamlEscape(ap.safety)}`,
    `duration: ${yamlEscape(ap.duration)}`,
    `track: ${ap.track}`,
    ap.detail ? `detail: ${yamlEscape(ap.detail)}` : null,
    ap.state_criterion ? `state_criterion: ${yamlEscape(ap.state_criterion)}` : null,
    'tags:',
    '  - fo/ability',
    `  - fo/${kindLabel(ap.kind)}`,
    '---',
    '',
    `# ${ap.title}`,
    '',
    `> ${kindLabel(ap.kind)} · ${ap.modality}`,
    '',
    ap.detail,
    '',
  ]
    .filter((line) => line !== null)
    .join('\n')
}

/** 从组合课卡里新建一个技巧点或考核点，落在 `20-能力点/` 的对应目录。 */
export async function createAbilityNote(
  app: App,
  input: { kind: 'skill' | 'assess'; title: string; detail?: string },
): Promise<AbilityPoint | null> {
  if (!licenseGate('newTemplate')) return null
  const title = input.title.trim()
  if (!title) return null
  const ap: AbilityPoint = {
    id: newId('ap'),
    kind: input.kind,
    title,
    detail: input.detail?.trim() || '',
    modality: '',
    location: 'water',
    target: input.kind === 'skill' ? '技巧点' : '考核点',
    safety: '',
    duration: '',
    track: input.kind === 'skill' ? 'motor' : 'ans',
  }
  const folder = input.kind === 'skill' ? FOLDERS.skill : FOLDERS.assess
  await ensureFolder(app, folder)
  let path = `${folder}/${sanitizeFileName(title)}.md`
  if (app.vault.getAbstractFileByPath(path)) {
    path = `${folder}/${sanitizeFileName(title)}-${ap.id.slice(-4)}.md`
  }
  await withCacheSettled(app, path, () => app.vault.create(path, abilityNoteContent(ap)))
  return ap
}

export async function seedAbilityNotes(app: App): Promise<void> {
  await ensureVaultLayout(app)
  for (const ap of SEED_ABILITY_POINTS) {
    const folder = ap.kind === 'skill' ? FOLDERS.skill : FOLDERS.assess
    const path = `${folder}/${sanitizeFileName(ap.title)}.md`
    if (!app.vault.getAbstractFileByPath(path)) {
      await app.vault.create(path, abilityNoteContent(ap))
    }
  }
}

function templateContent(
  id: string,
  title: string,
  blurb: string,
  createdAt: number,
  cards: TemplateCard[],
): string {
  const cardLines = cards
    .map((c) =>
      [
        `  - ability_point_id: ${c.abilityPointId}`,
        `    kind: ${c.kind}`,
        `    title: ${yamlEscape(c.title)}`,
        `    modality: ${c.modality}`,
        `    location: ${c.location}`,
        `    target: ${yamlEscape(c.target)}`,
        `    safety: ${yamlEscape(c.safety)}`,
        `    duration: ${yamlEscape(c.duration)}`,
        `    detail: ${yamlEscape(c.detail)}`,
        `    track: ${c.track}`,
        c.state_criterion
          ? `    state_criterion: ${yamlEscape(c.state_criterion)}`
          : null,
      ].filter(Boolean).join('\n'),
    )
    .join('\n')
  const skillN = cards.filter((c) => c.kind === 'skill').length
  const assessN = cards.filter((c) => c.kind === 'assess').length
  const body = cards
    .map((c, i) => {
      const idx = String(i + 1).padStart(2, '0')
      return `### ${idx} · ${kindLabel(c.kind)} · ${c.title}\n\n${c.detail}\n`
    })
    .join('\n')
  return [
    '---',
    `fo_schema: ${FO_SCHEMA}`,
    'fo_type: lesson_card_template',
    `template_id: ${id}`,
    `title: ${yamlEscape(title)}`,
    `blurb: ${yamlEscape(blurb)}`,
    `created_at: ${createdAt}`,
    `skill_count: ${skillN}`,
    `assess_count: ${assessN}`,
    'tags:',
    '  - fo/课卡模版',
    'cards:',
    cardLines,
    '---',
    '',
    `# ${title}`,
    '',
    `> ${blurb}`,
    '',
    '## 能力卡',
    '',
    body,
  ].join('\n')
}

export async function seedDefaultTemplate(app: App): Promise<void> {
  await ensureVaultLayout(app)
  const path = `${FOLDERS.templates}/均衡闸门日.md`
  if (app.vault.getAbstractFileByPath(path)) return
  const cards = SEED_TEMPLATE_CARD_IDS.map((id) =>
    cardFromAbility(findSeedAbility(id)!),
  )
  await app.vault.create(
    path,
    templateContent(
      'custom-eq-gate',
      '均衡闸门日',
      '技巧点练开放与滑行，考核点用深度闸门收束。',
      0,
      cards,
    ),
  )
}

export function loadAbilityLibrary(app: App): AbilityPoint[] {
  const out: AbilityPoint[] = []
  for (const file of filesUnderAll(app, [FOLDERS.skill, FOLDERS.assess])) {
    const meta = fmCompatible(file, app)
    if (!meta || meta.fo_type !== 'ability_point') continue
    const kind = meta.kind === 'assess' ? 'assess' : 'skill'
    const id = fmStr(meta.ability_point_id ?? file.basename)
    const seed = findSeedAbility(id)
    out.push({
      id,
      kind,
      title: fmStr(meta.title ?? file.basename),
      detail: fmStr(meta.detail ?? '') || seed?.detail || '',
      modality: fmStr(meta.modality ?? seed?.modality ?? ''),
      location: meta.location === 'land' ? 'land' : 'water',
      target: fmStr(meta.target ?? seed?.target ?? ''),
      safety: fmStr(meta.safety ?? seed?.safety ?? ''),
      duration: fmStr(meta.duration ?? seed?.duration ?? ''),
      track: resolveTrack(meta.track, seed?.track, {
        title: fmStr(meta.title ?? ''),
        modality: fmStr(meta.modality ?? ''),
      }),
      state_criterion:
        fmStr(meta.state_criterion ?? '') || seed?.state_criterion,
    })
  }
  return out.length ? out : [...SEED_ABILITY_POINTS]
}

function parseCards(raw: unknown): TemplateCard[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((item): TemplateCard | null => {
      if (!item || typeof item !== 'object') return null
      const c = item as Record<string, unknown>
      const abilityPointId = fmStr(c.ability_point_id ?? '')
      const seed = findSeedAbility(abilityPointId)
      const kind = c.kind === 'assess' ? 'assess' : 'skill'
      return {
        id: abilityPointId || seed?.id || newId('ap'),
        abilityPointId,
        kind,
        title: fmStr(c.title ?? seed?.title ?? ''),
        detail: fmStr(c.detail ?? seed?.detail ?? ''),
        modality: fmStr(c.modality ?? seed?.modality ?? ''),
        location: c.location === 'land' ? 'land' : 'water',
        target: fmStr(c.target ?? seed?.target ?? ''),
        safety: fmStr(c.safety ?? seed?.safety ?? ''),
        duration: fmStr(c.duration ?? seed?.duration ?? ''),
        track: resolveTrack(c.track, seed?.track, {
          ability_point_id: abilityPointId,
          title: fmStr(c.title ?? ''),
          modality: fmStr(c.modality ?? ''),
        }),
        state_criterion:
          fmStr(c.state_criterion ?? '') || seed?.state_criterion,
      }
    })
    .filter((c): c is TemplateCard => !!c)
}

export function loadTemplates(app: App): LessonTemplate[] {
  const list: LessonTemplate[] = []
  for (const file of filesUnder(app, FOLDERS.templates)) {
    const meta = fmCompatible(file, app)
    if (!meta || meta.fo_type !== 'lesson_card_template') continue
    list.push({
      id: fmStr(meta.template_id ?? file.basename),
      title: fmStr(meta.title ?? file.basename),
      blurb: fmStr(meta.blurb ?? ''),
      createdAt: Number(meta.created_at ?? 0),
      path: file.path,
      cards: parseCards(meta.cards),
    })
  }
  return list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
}

export async function createTemplateNote(
  app: App,
  input: { title: string; blurb?: string; cards: TemplateCard[] },
): Promise<TFile | null> {
  if (!licenseGate('newTemplate')) return null
  await ensureVaultLayout(app)
  const title = input.title.trim() || '未命名课卡模版'
  const blurb =
    input.blurb?.trim() ||
    `${input.cards.filter((c) => c.kind === 'skill').length} 技巧点 · ${
      input.cards.filter((c) => c.kind === 'assess').length
    } 考核点`
  const id = newId('custom')
  let path = `${FOLDERS.templates}/${sanitizeFileName(title)}.md`
  if (app.vault.getAbstractFileByPath(path)) {
    path = `${FOLDERS.templates}/${sanitizeFileName(title)}-${id.slice(-5)}.md`
  }
  const file = await withCacheSettled(app, path, () =>
    app.vault.create(
      path,
      templateContent(id, title, blurb, Date.now(), input.cards),
    ),
  )
  return file
}

/* ---------- projects / sessions (single-user) ---------- */

function projectNoteContent(p: {
  id: string
  title: string
  project_type: ProjectType
  start_flow: ProjectStartFlow
  createdAt: number
  period_weeks?: number
  start_date?: string
  end_date?: string
}): string {
  const hasPeriod =
    p.period_weeks != null || !!p.start_date || !!p.end_date
  const periodLine = hasPeriod
    ? projectPeriodSection(p.period_weeks, p.start_date, p.end_date).join('\n')
    : ''
  return [
    '---',
    `fo_schema: ${FO_SCHEMA}`,
    'fo_type: project',
    `project_id: ${p.id}`,
    `title: ${yamlEscape(p.title)}`,
    `project_type: ${yamlEscape(p.project_type)}`,
    `start_flow: ${yamlEscape(p.start_flow)}`,
    'status: active',
    `created_at: ${p.createdAt}`,
    p.period_weeks != null ? `period_weeks: ${p.period_weeks}` : null,
    p.start_date ? `start_date: ${yamlDate(p.start_date)}` : null,
    p.end_date ? `end_date: ${yamlDate(p.end_date)}` : null,
    'tags:',
    '  - fo/project',
    '---',
    '',
    `# ${p.title}`,
    '',
    `> ${p.project_type} · ${p.start_flow}`,
    '',
    periodLine,
    '## 课次',
    '',
    '见同文件夹下 `课次/`。',
    '',
  ]
    .filter((line) => line !== null)
    .join('\n')
}

/** 组次的 frontmatter YAML 块 —— 每个组次一段 */
export function setsYamlBlock(sets: FoSetCard[]): string[] {
  return sets.map((c) =>
    [
      `  - index: ${c.index}`,
      `    title: ${yamlEscape(c.title)}`,
      `    modality: ${c.modality}`,
      `    location: ${c.location}`,
      `    duration: ${yamlEscape(c.duration)}`,
      `    target: ${yamlEscape(c.target)}`,
      `    safety: ${yamlEscape(c.safety)}`,
      `    detail: ${yamlEscape(c.detail)}`,
      c.card_kind ? `    card_kind: ${c.card_kind}` : null,
      c.ability_point_id ? `    ability_point_id: ${c.ability_point_id}` : null,
      c.skill ? `    skill: ${yamlEscape(c.skill)}` : null,
      c.track ? `    track: ${c.track}` : null,
      c.training_type && TRAINING_TYPES.includes(c.training_type)
        ? `    training_type: ${c.training_type}`
        : null,
    ]
      .filter(Boolean)
      .join('\n'),
  )
}

function sessionNoteContent(s: {
  id: string
  title: string
  date: string
  protocol: string
  project_id: string
  max_depth?: number
  scene_goal?: string
  motor_goal?: string
  ans_goal?: string
  rpe?: number
  calm?: number
  motor_note?: string
  ans_note?: string
  training_type?: TrainingType
  plan_venue?: string
  plan_rounds?: number
  plan_work_sec?: number
  plan_rest_sec?: number
  plan_pool_length_m?: number
  plan_pool_depth_m?: number
  plan_laps?: number
  plan_target_depth_m?: number
  plan_dives?: number
  sets: FoSetCard[]
  status?: string
}): string {
  const setsYaml = setsYamlBlock(s.sets).join('\n')

  return [
    '---',
    `fo_schema: ${FO_SCHEMA}`,
    'fo_type: session',
    `session_id: ${s.id}`,
    // 全局笔记不带 project_id —— 空值写成 `project_id:` 会被 YAML 读成 null，
    // 不如干脆不写这一行。
    s.project_id ? `project_id: ${s.project_id}` : null,
    `title: ${yamlEscape(s.title)}`,
    `date: ${yamlDate(s.date)}`,
    `protocol: ${yamlEscape(s.protocol)}`,
    `status: ${s.status ?? 'active'}`,
    s.max_depth != null ? `max_depth: ${s.max_depth}` : null,
    s.scene_goal ? `scene_goal: ${yamlEscape(s.scene_goal)}` : null,
    s.motor_goal ? `motor_goal: ${yamlEscape(s.motor_goal)}` : null,
    s.ans_goal ? `ans_goal: ${yamlEscape(s.ans_goal)}` : null,
    s.rpe != null ? `rpe: ${s.rpe}` : null,
    s.calm != null ? `calm: ${s.calm}` : null,
    s.motor_note ? `motor_note: ${yamlEscape(s.motor_note)}` : null,
    s.ans_note ? `ans_note: ${yamlEscape(s.ans_note)}` : null,
    s.training_type ? `training_type: ${s.training_type}` : null,
    s.plan_venue ? `plan_venue: ${yamlEscape(s.plan_venue)}` : null,
    s.plan_rounds != null ? `plan_rounds: ${s.plan_rounds}` : null,
    s.plan_work_sec != null ? `plan_work_sec: ${s.plan_work_sec}` : null,
    s.plan_rest_sec != null ? `plan_rest_sec: ${s.plan_rest_sec}` : null,
    s.plan_pool_length_m != null
      ? `plan_pool_length_m: ${s.plan_pool_length_m}`
      : null,
    s.plan_pool_depth_m != null ? `plan_pool_depth_m: ${s.plan_pool_depth_m}` : null,
    s.plan_laps != null ? `plan_laps: ${s.plan_laps}` : null,
    s.plan_target_depth_m != null
      ? `plan_target_depth_m: ${s.plan_target_depth_m}`
      : null,
    s.plan_dives != null ? `plan_dives: ${s.plan_dives}` : null,
    'current_set_index: 0',
    'tags:',
    '  - fo/session',
    'sets:',
    setsYaml || '  []',
    '---',
    '',
  ]
    .filter((line) => line !== null)
    .join('\n')
    .concat(sessionBody(s))
}

/** 课次正文 —— 计划、组次卡、日志三段 */
function sessionBody(s: {
  title: string
  date: string
  protocol: string
  max_depth?: number
  scene_goal?: string
  motor_goal?: string
  ans_goal?: string
  rpe?: number
  calm?: number
  motor_note?: string
  ans_note?: string
  training_type?: TrainingType
  plan_venue?: string
  plan_rounds?: number
  plan_work_sec?: number
  plan_rest_sec?: number
  plan_pool_length_m?: number
  plan_pool_depth_m?: number
  plan_laps?: number
  plan_target_depth_m?: number
  plan_dives?: number
  sets: FoSetCard[]
}): string {
  const lines: string[] = [
    `# ${s.title}`,
    '',
    `> ${s.date} · ${s.protocol}${s.max_depth != null ? ` · ≤${s.max_depth}m` : ''}`,
    '',
  ]
  if (s.scene_goal) lines.push(`**场景目标** ${s.scene_goal}`, '')
  if (s.motor_goal || s.ans_goal) {
    lines.push('## 双轨目标', '')
    if (s.motor_goal) lines.push(`- **动作 / 运动神经** ${s.motor_goal}`)
    if (s.ans_goal) lines.push(`- **状态 / 自主神经** ${s.ans_goal}`)
    lines.push('')
  }
  lines.push(...sessionPlanSection(s))
  lines.push(...setsBodySection(s.sets))
  lines.push(...sessionLogSection(s))
  return lines.join('\n')
}

/** 「组次卡」正文小节 */
export function setsBodySection(sets: FoSetCard[]): string[] {
  const body = sets
    .map((c) => {
      const kind =
        c.card_kind === 'skill'
          ? '技巧点'
          : c.card_kind === 'assess'
            ? '考核点'
            : c.modality
      const type =
        c.training_type && TRAINING_TYPES.includes(c.training_type)
          ? ` · **类型** ${TRAINING_TYPE_LABEL_ZH[c.training_type]}`
          : ''
      return [
        `### ${c.index} · ${kind} · ${c.title}`,
        '',
        `- **地点** ${c.location === 'land' ? '陆地' : '水中'} · **时长** ${c.duration}`,
        `- **目标** ${c.target}`,
        `- **安全** ${c.safety}${type}`,
        '',
        c.detail,
        '',
        '- [ ] 完成',
        '',
      ].join('\n')
    })
    .join('\n')
  return ['## 组次卡', '', body || '_尚无组次 — 可用课卡模版套用_', '']
}

/** 「训练计划」正文小节 —— 类型 + 计划细节 */
export function sessionPlanSection(s: {
  training_type?: TrainingType
  sets?: FoSetCard[]
  plan_venue?: string
  plan_rounds?: number
  plan_work_sec?: number
  plan_rest_sec?: number
  plan_pool_length_m?: number
  plan_pool_depth_m?: number
  plan_laps?: number
  plan_target_depth_m?: number
  plan_dives?: number
  max_depth?: number
}): string[] {
  // 类型跟训练台用同一套推断 —— 老课次（有水中组、没有 training_type）
  // 在笔记里不能写成「陆地」，跟界面对不上。
  const type = inferTrainingType({
    training_type: s.training_type,
    sets: s.sets,
  })
  const lines = ['## 训练计划', '', `- **类型** ${TRAINING_TYPE_LABEL_ZH[type]}`]
  for (const line of planSummaryLines({ ...s, training_type: type })) {
    lines.push(`- ${line}`)
  }
  if (type === 'deep') {
    lines.push('- **安全** 深度训练须有看护 · 不独潜')
  }
  lines.push('')
  return lines
}

/** 「训练日志」正文小节 —— RPE / 冷静度 / 动作笔记 / 体感笔记 */
export function sessionLogSection(s: {
  rpe?: number
  calm?: number
  motor_note?: string
  ans_note?: string
}): string[] {
  const lines = ['## 训练日志', '']
  if (s.rpe == null && s.calm == null && !s.motor_note && !s.ans_note) {
    lines.push('_尚未填写 — 训练结束后在训练台补上。_', '')
    return lines
  }
  lines.push(`- **RPE** ${s.rpe ?? '—'} · **冷静度** ${s.calm ?? '—'}`)
  if (s.motor_note) {
    lines.push('- **动作笔记**', '')
    for (const line of s.motor_note.split('\n')) lines.push(`  ${line}`)
    lines.push('')
  }
  if (s.ans_note) {
    lines.push('- **体感笔记**', '')
    for (const line of s.ans_note.split('\n')) lines.push(`  ${line}`)
    lines.push('')
  }
  return lines
}

function parseSets(raw: unknown): FoSetCard[] {
  if (!Array.isArray(raw)) return []
  return raw.map((item, i) => {
    const c = (item && typeof item === 'object' ? item : {}) as Record<
      string,
      unknown
    >
    return {
      index: fmStr(c.index ?? String(i + 1).padStart(2, '0')),
      title: fmStr(c.title ?? ''),
      detail: fmStr(c.detail ?? ''),
      duration: fmStr(c.duration ?? ''),
      modality: fmStr(c.modality ?? ''),
      location: c.location === 'land' ? 'land' : 'water',
      target: fmStr(c.target ?? ''),
      safety: fmStr(c.safety ?? ''),
      card_kind: c.card_kind as FoSetCard['card_kind'],
      ability_point_id: c.ability_point_id
        ? fmStr(c.ability_point_id)
        : undefined,
      skill: c.skill ? fmStr(c.skill) : undefined,
      track:
        c.track === 'motor' || c.track === 'ans'
          ? c.track
          : undefined,
      training_type:
        typeof c.training_type === 'string' &&
        TRAINING_TYPES.includes(c.training_type as TrainingType)
          ? (c.training_type as TrainingType)
          : undefined,
    }
  })
}

export function loadProjects(app: App): FoProject[] {
  const list: FoProject[] = []
  for (const file of filesUnder(app, FOLDERS.projects)) {
    if (!file.path.endsWith('/项目.md') && file.basename !== '项目') continue
    const meta = fmCompatible(file, app)
    if (!meta || meta.fo_type !== 'project') continue
    const folder = file.path.replace(/\/项目\.md$/, '')
    list.push({
      id: fmStr(meta.project_id ?? folder),
      title: fmStr(meta.title ?? folder.split('/').pop()),
      project_type: fmStr(meta.project_type ?? 'AIDA3') as ProjectType,
      start_flow: fmStr(meta.start_flow ?? '课程') as ProjectStartFlow,
      status: meta.status === 'archived' ? 'archived' : 'active',
      createdAt: Number(meta.created_at ?? 0),
      period_weeks:
        meta.period_weeks != null ? Number(meta.period_weeks) : undefined,
      start_date: meta.start_date ? fmDate(meta.start_date) : undefined,
      end_date: meta.end_date ? fmDate(meta.end_date) : undefined,
      path: file.path,
      folder,
    })
  }
  return list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
}

export function loadSessions(app: App, project?: FoProject | null): FoSession[] {
  const list: FoSession[] = []
  const seenIds = new Set<string>()
  for (const file of filesUnderAll(app, SESSION_ROOTS)) {
    const meta = fmCompatible(file, app)
    if (!meta || meta.fo_type !== 'session') continue
    const projectId = fmStr(meta.project_id ?? '')
    // 全局笔记（没有 project_id）在每个项目下都算数 —— 与「全局感觉」同理。
    if (project && projectId && projectId !== project.id) continue
    const id = fmStr(meta.session_id ?? file.basename)
    // session_id 是课次的身份：同一份课次被复制到两处（路径排序靠前的先算），
    // 别让它变成两条。
    if (seenIds.has(id)) continue
    seenIds.add(id)
    list.push({
      id,
      title: fmStr(meta.title ?? file.basename),
      date: fmDate(meta.date ?? ''),
      protocol: fmStr(meta.protocol ?? ''),
      status:
        meta.status === 'done'
          ? 'done'
          : meta.status === 'planned'
            ? 'planned'
            : 'active',
      project_id: projectId,
      max_depth:
        meta.max_depth != null ? Number(meta.max_depth) : undefined,
      scene_goal: meta.scene_goal ? fmStr(meta.scene_goal) : undefined,
      motor_goal: meta.motor_goal ? fmStr(meta.motor_goal) : undefined,
      ans_goal: meta.ans_goal ? fmStr(meta.ans_goal) : undefined,
      rpe: meta.rpe != null ? Number(meta.rpe) : undefined,
      calm: meta.calm != null ? Number(meta.calm) : undefined,
      motor_note: meta.motor_note ? fmStr(meta.motor_note) : undefined,
      ans_note: meta.ans_note ? fmStr(meta.ans_note) : undefined,
      training_type:
        typeof meta.training_type === 'string' &&
        TRAINING_TYPES.includes(meta.training_type as TrainingType)
          ? (meta.training_type as TrainingType)
          : undefined,
      plan_venue: meta.plan_venue ? fmStr(meta.plan_venue) : undefined,
      plan_rounds:
        meta.plan_rounds != null ? Number(meta.plan_rounds) : undefined,
      plan_work_sec:
        meta.plan_work_sec != null ? Number(meta.plan_work_sec) : undefined,
      plan_rest_sec:
        meta.plan_rest_sec != null ? Number(meta.plan_rest_sec) : undefined,
      plan_pool_length_m:
        meta.plan_pool_length_m != null
          ? Number(meta.plan_pool_length_m)
          : undefined,
      plan_pool_depth_m:
        meta.plan_pool_depth_m != null ? Number(meta.plan_pool_depth_m) : undefined,
      plan_laps: meta.plan_laps != null ? Number(meta.plan_laps) : undefined,
      plan_target_depth_m:
        meta.plan_target_depth_m != null
          ? Number(meta.plan_target_depth_m)
          : undefined,
      plan_dives:
        meta.plan_dives != null ? Number(meta.plan_dives) : undefined,
      sets: parseSets(meta.sets),
      path: file.path,
      current_set_index: Number(meta.current_set_index ?? 0),
    })
  }
  return list.sort((a, b) => (b.date || '').localeCompare(a.date || ''))
}

export async function createProjectNote(
  app: App,
  input: {
    title: string
    project_type: ProjectType
    start_flow: ProjectStartFlow
    period_weeks?: number
    start_date?: string
    end_date?: string
  },
): Promise<FoProject | null> {
  if (!licenseGate('newProject')) return null
  await ensureVaultLayout(app)
  const title = input.title.trim() || '未命名项目'
  const id = newId('proj')
  let folder = `${FOLDERS.projects}/${sanitizeFileName(title)}`
  if (app.vault.getAbstractFileByPath(folder)) {
    folder = `${folder}-${id.slice(-4)}`
  }
  await ensureFolder(app, `${folder}/课次`)
  const createdAt = Date.now()
  const path = `${folder}/项目.md`
  const period_weeks = input.period_weeks
  const start_date = input.start_date
  const end_date = input.end_date
  await withCacheSettled(app, path, () =>
    app.vault.create(
      path,
      projectNoteContent({
        id,
        title,
        project_type: input.project_type,
        start_flow: input.start_flow,
        createdAt,
        period_weeks,
        start_date,
        end_date,
      }),
    ),
  )
  return {
    id,
    title,
    project_type: input.project_type,
    start_flow: input.start_flow,
    status: 'active',
    createdAt,
    period_weeks,
    start_date,
    end_date,
    path,
    folder,
  }
}

/* ---------- 回写：只改 frontmatter 与指定小节，正文其余部分原样保留 ---------- */

/** 拆出 frontmatter 行与正文 */
function splitFrontmatter(content: string): { fm: string[]; body: string } | null {
  if (!content.startsWith('---')) return null
  const lines = content.split('\n')
  let end = -1
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') {
      end = i
      break
    }
  }
  if (end < 0) return null
  return { fm: lines.slice(1, end), body: lines.slice(end + 1).join('\n') }
}

/**
 * 改 frontmatter 里的顶层键。
 *
 * 新键插在 `sets:` 之前 —— `sets:` 下面挂着缩进的数组，键插在它后面会被
 * YAML 当成数组里的一项，frontmatter 直接读不出来。值为 null 表示删键。
 * `sets` 是特例：整块替换（课卡套用要换掉全部组次）。
 */
function patchFrontmatter(
  fm: string[],
  patch: Record<string, string | number | boolean | null | string[]>,
): string[] {
  const lines = fm.slice()
  const scalars = Object.entries(patch).filter(([k]) => k !== 'sets')
  const sets = Object.entries(patch).find(([k]) => k === 'sets')
  for (const [key, value] of scalars) {
    const re = new RegExp(`^${key}:`)
    const idx = lines.findIndex((l) => re.test(l))
    if (value === null) {
      if (idx >= 0) lines.splice(idx, 1)
      continue
    }
    if (typeof value === 'object') continue
    const line = `${key}: ${value}`
    if (idx >= 0) {
      lines[idx] = line
      continue
    }
    const at = lines.findIndex((l) => /^sets:/.test(l))
    lines.splice(at >= 0 ? at : lines.length, 0, line)
  }
  if (sets && Array.isArray(sets[1])) {
    const block = sets[1]
    const idx = lines.findIndex((l) => /^sets:/.test(l))
    if (idx >= 0) {
      let end = idx + 1
      while (end < lines.length && /^\s+\S/.test(lines[end])) end++
      lines.splice(idx, end - idx)
    }
    // 键名要自己补上 —— 传进来的是组次条目（`  - index: …`），不是整块。
    const at = lines.findIndex((l) => /^sets:/.test(l))
    lines.splice(at >= 0 ? at : lines.length, 0, 'sets:', ...block)
  }
  return lines
}

/** 正文里替换（或插入）一个二级小节 */
function replaceH2Section(body: string, heading: string, content: string[]): string {
  const lines = body.split('\n')
  const block = content[content.length - 1] === '' ? content : [...content, '']
  const start = lines.findIndex((l) => l.trim() === heading)
  if (start < 0) {
    const at = lines.findIndex((l) => /^##\s/.test(l))
    lines.splice(at >= 0 ? at : lines.length, 0, ...block)
    return lines.join('\n')
  }
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s/.test(lines[i])) {
      end = i
      break
    }
  }
  lines.splice(start, end - start, ...block)
  return lines.join('\n')
}

/**
 * 更新课次笔记。
 *
 * 只动 frontmatter 里给的键和指定的正文小节 —— 组次卡里的 `- [ ] 完成`
 * 是教练手勾的，正文其余部分一个字都不动。
 */
export async function updateSessionMeta(
  app: App,
  session: FoSession,
  patch: Record<string, string | number | boolean | null | string[]>,
  sections?: { heading: string; content: string[] }[],
): Promise<boolean> {
  const file = app.vault.getAbstractFileByPath(session.path)
  if (!(file instanceof TFile)) return false
  const raw = await app.vault.read(file)
  const split = splitFrontmatter(raw)
  if (!split) return false
  let body = split.body
  for (const s of sections ?? []) {
    body = replaceH2Section(body, s.heading, s.content)
  }
  const fm = patchFrontmatter(split.fm, patch)
  // 改完要等 Obsidian 索引完才读得到新值 —— 不等的话调用方刷新时读到的还是旧值。
  await withCacheSettled(app, file.path, () =>
    app.vault.modify(file, ['---', ...fm, '---'].join('\n') + '\n' + body),
  )
  return true
}

/** 更新项目笔记 —— 名称 / 类型 / 起步流程 / 周期 */
export async function updateProjectNote(
  app: App,
  project: FoProject,
  patch: {
    title?: string
    project_type?: ProjectType
    start_flow?: ProjectStartFlow
    period_weeks?: number | null
    start_date?: string | null
    end_date?: string | null
  },
): Promise<boolean> {
  const file = app.vault.getAbstractFileByPath(project.path)
  if (!(file instanceof TFile)) return false
  const raw = await app.vault.read(file)
  const split = splitFrontmatter(raw)
  if (!split) return false

  const title = patch.title ?? project.title
  const projectType = patch.project_type ?? project.project_type
  const startFlow = patch.start_flow ?? project.start_flow
  const weeks =
    patch.period_weeks !== undefined ? patch.period_weeks : project.period_weeks
  const startDate =
    patch.start_date !== undefined ? patch.start_date : project.start_date
  const endDate = patch.end_date !== undefined ? patch.end_date : project.end_date

  const fm = patchFrontmatter(split.fm, {
    title: yamlEscape(title),
    project_type: yamlEscape(projectType),
    start_flow: yamlEscape(startFlow),
    period_weeks: weeks ?? null,
    start_date: startDate ? yamlDate(startDate) : null,
    end_date: endDate ? yamlDate(endDate) : null,
  })

  let body = split.body
  body = body.replace(/^# .*$/m, `# ${title}`)
  body = setSummaryQuote(body, `${projectType} · ${startFlow}`)
  body = replacePeriodSection(
    body,
    projectPeriodSection(weeks, startDate, endDate),
  )

  await withCacheSettled(app, file.path, () =>
    app.vault.modify(file, ['---', ...fm, '---'].join('\n') + '\n' + body),
  )
  return true
}

/**
 * 改项目正文里的「周期」小节。
 *
 * 只动**我们自己生成的那几行** —— 标题、空行、以及「持续 / 起止 / 未设定」
 * 这几行。教练在别处写的内容（引用、笔记）不动。
 */
function replacePeriodSection(body: string, section: string[]): string {
  const lines = body.split('\n')
  const start = lines.findIndex((l) => l.trim() === '## 周期')
  if (start < 0) {
    const at = lines.findIndex((l) => /^##\s/.test(l))
    lines.splice(at >= 0 ? at : lines.length, 0, ...section, '')
    return lines.join('\n')
  }
  let end = start + 1
  while (end < lines.length) {
    const line = lines[end]
    if (line.trim() === '') {
      end++
      continue
    }
    if (/^-\s*\*\*(持续|起止)\*\*/.test(line) || line.startsWith('_未设定周期')) {
      end++
      continue
    }
    break
  }
  lines.splice(start, end - start, ...section)
  return lines.join('\n')
}

/**
 * 改项目摘要那一行（`> 类型 · 起步流程`）。
 *
 * 只改**标题下面紧跟的那一行**引用 —— 教练自己在正文里写的引用不该被顺手改掉。
 */
function setSummaryQuote(body: string, text: string): string {
  const lines = body.split('\n')
  const h1 = lines.findIndex((l) => l.startsWith('# '))
  for (let i = h1 + 1; i < lines.length; i++) {
    if (lines[i].startsWith('> ')) {
      lines[i] = `> ${text}`
      return lines.join('\n')
    }
    if (lines[i].startsWith('#')) break
  }
  return body
}

/** 项目「周期」小节 —— 持续周数 + 起止日期 */
function projectPeriodSection(
  weeks?: number | null,
  startDate?: string | null,
  endDate?: string | null,
): string[] {
  if (weeks == null && !startDate && !endDate) {
    return [
      '## 周期',
      '',
      '_未设定周期 — 在项目卡上用铅笔图标补上持续周数与起止日期。_',
      '',
    ]
  }
  return [
    '## 周期',
    '',
    `- **持续** ${weeks != null ? `${weeks} 周` : '—'}`,
    `- **起止** ${startDate ?? '—'} → ${endDate ?? '—'}`,
    '',
  ]
}

/**
 * 新建课次笔记。
 *
 * `project` 传 null 就是**全局笔记**：不挂项目，落在 `66-笔记本/`，
 * 在哪个项目下都可见。传了项目就是课次笔记，只建在 `10-项目/<项目>/课次/` 下 ——
 * 课次不游离在项目外。
 */
export async function createSessionNote(
  app: App,
  project: FoProject | null,
  input: {
    title: string
    date?: string
    protocol?: string
    sets?: FoSetCard[]
    scene_goal?: string
    max_depth?: number
    training_type?: TrainingType
    plan?: Partial<Record<PlanFieldKey, string | number>>
  },
): Promise<TFile | null> {
  if (!licenseGate('newSession')) return null
  const folder = project ? `${project.folder}/课次` : FOLDERS.notebook
  await ensureFolder(app, folder)
  const date = /^\d{4}-\d{2}-\d{2}$/.test(input.date || '')
    ? (input.date as string)
    : localDateKey()
  const id = newId('sess')
  const title = input.title.trim() || `课次 ${date}`
  let path = `${folder}/${sanitizeFileName(title)}.md`
  if (app.vault.getAbstractFileByPath(path)) {
    path = `${folder}/${sanitizeFileName(title)}-${id.slice(-4)}.md`
  }
  const plan = input.plan ?? {}
  const trainingType = input.training_type ?? 'land'
  const file = await withCacheSettled(app, path, () =>
    app.vault.create(
      path,
      sessionNoteContent({
        id,
        title,
        date,
        protocol: input.protocol ?? 'blank',
        project_id: project?.id ?? '',
        // 组次类型跟着课次类型走 —— 陆地热身组是陆地，水中组按课次类型算。
        sets: assignSetTypes(input.sets ?? [], trainingType),
        scene_goal: input.scene_goal,
        max_depth: input.max_depth,
        training_type: input.training_type,
        plan_venue:
          plan.plan_venue != null ? String(plan.plan_venue) : undefined,
        plan_rounds:
          plan.plan_rounds != null ? Number(plan.plan_rounds) : undefined,
        plan_work_sec:
          plan.plan_work_sec != null ? Number(plan.plan_work_sec) : undefined,
        plan_rest_sec:
          plan.plan_rest_sec != null ? Number(plan.plan_rest_sec) : undefined,
        plan_pool_length_m:
          plan.plan_pool_length_m != null
            ? Number(plan.plan_pool_length_m)
            : undefined,
        plan_pool_depth_m:
          plan.plan_pool_depth_m != null
            ? Number(plan.plan_pool_depth_m)
            : undefined,
        plan_laps: plan.plan_laps != null ? Number(plan.plan_laps) : undefined,
        plan_target_depth_m:
          plan.plan_target_depth_m != null
            ? Number(plan.plan_target_depth_m)
            : undefined,
        plan_dives:
          plan.plan_dives != null ? Number(plan.plan_dives) : undefined,
      }),
    ),
  )
  return file
}

export async function writeSessionFromTemplate(
  app: App,
  project: FoProject | null,
  template: LessonTemplate,
  existing?: FoSession | null,
): Promise<TFile | null> {
  if (!licenseGate('writeSession')) return null
  const rawSets: FoSetCard[] = template.cards.map((c, i) => ({
    index: String(i + 1).padStart(2, '0'),
    title: c.title,
    detail:
      c.detail +
      (c.state_criterion ? `\n状态标准：${c.state_criterion}` : ''),
    duration: c.duration,
    modality: c.modality,
    location: c.location,
    target: c.target,
    safety: c.safety,
    card_kind: c.kind,
    ability_point_id: c.abilityPointId,
    skill: kindLabel(c.kind),
    track: c.track,
  }))
  // 套到已有课次上 → 保留它自己的训练类型；建新课次 → 按课卡的组次推断，
  // 免得一张全是水中组的课卡被当成陆地课。
  const sessionType =
    existing?.training_type ?? inferTemplateType(rawSets)
  const sets: FoSetCard[] = assignSetTypes(rawSets, sessionType)
  const skillN = template.cards.filter((c) => c.kind === 'skill').length
  const assessN = template.cards.filter((c) => c.kind === 'assess').length
  const motorN = sets.filter((s) => s.track === 'motor').length
  const ansN = sets.filter((s) => s.track === 'ans').length
  const payload = {
    title: existing?.title ?? template.title,
    protocol: template.id,
    scene_goal:
      template.blurb || `自定课卡：${skillN} 技巧点 · ${assessN} 考核点`,
    motor_goal: `动作轨 ${motorN} 卡 · 技巧点稳住`,
    ans_goal: `状态轨 ${ansN || 1} 卡 · 放松与冲动共处`,
    // 套用课卡只换组次 —— 已有的训练类型、计划细节与训练日志原样保留。
    training_type: sessionType,
  }
  if (existing) {
    const file = app.vault.getAbstractFileByPath(existing.path)
    if (file instanceof TFile) {
      // 套用课卡只换组次：frontmatter 换 sets 与目标，正文只重写「组次卡」
      // 一节 —— 教练勾掉的完成状态、训练计划与训练日志都留着。
      await updateSessionMeta(
        app,
        existing,
        {
          protocol: yamlEscape(payload.protocol),
          scene_goal: yamlEscape(payload.scene_goal),
          motor_goal: yamlEscape(payload.motor_goal),
          ans_goal: yamlEscape(payload.ans_goal),
          sets: setsYamlBlock(sets),
        },
        [{ heading: '## 组次卡', content: setsBodySection(sets) }],
      )
      return file
    }
  }
  return createSessionNote(app, project, {
    title: payload.title,
    protocol: payload.protocol,
    sets,
    scene_goal: payload.scene_goal,
    training_type: payload.training_type,
    // 新课次先给该类型的默认计划，训练台上一眼能看到从哪儿改。
    plan: defaultPlan(payload.training_type ?? 'land'),
  })
}

export function loadFeelings(app: App): FoFeeling[] {
  const list: FoFeeling[] = []
  for (const file of filesUnder(app, FOLDERS.feelings)) {
    const meta = fmCompatible(file, app)
    if (!meta || meta.fo_type !== 'feeling') continue
    list.push({
      id: fmStr(meta.feeling_id ?? file.basename),
      text: fmStr(meta.text ?? file.basename),
      status: (meta.status as FoFeeling['status']) || '记下',
      hatched: !!meta.hatched,
      project_id: meta.project_id ? fmStr(meta.project_id) : null,
      session_id: meta.session_id ? fmStr(meta.session_id) : null,
      is_global: !!meta.is_global,
      track:
        meta.track === 'motor' || meta.track === 'ans'
          ? meta.track
          : 'ans',
      category: meta.category ? fmStr(meta.category) : '',
      source: meta.source ? fmStr(meta.source) : '',
      source_ref: meta.source_ref ? fmStr(meta.source_ref) : '',
      remind_at: meta.remind_at ? fmStr(meta.remind_at) : '',
      body: meta.body ? fmStr(meta.body) : '',
      createdAt: Number(meta.created_at ?? 0),
      path: file.path,
    })
  }
  return list.sort((a, b) => b.createdAt - a.createdAt)
}

export async function createFeelingNote(
  app: App,
  input: {
    text: string
    project_id: string | null
    track?: 'motor' | 'ans'
    category?: string
    /** 补充 */
    body?: string
    /** 触发源 */
    source?: string
    /** 来源详情 */
    source_ref?: string
    /** 提示日期 YYYY-MM-DD */
    remind_at?: string
  },
): Promise<TFile | null> {
  if (!licenseGate('newFeeling')) return null
  await ensureVaultLayout(app)
  const id = newId('feel')
  const text = input.text.trim() || '新感觉'
  const track = input.track === 'motor' ? 'motor' : 'ans'
  const category = (input.category || '').trim() || '未分类'
  const body = (input.body || '').trim()
  const source = (input.source || '').trim()
  const sourceRef = (input.source_ref || '').trim()
  const remindAt = (input.remind_at || '').trim()
  const path = `${FOLDERS.feelings}/${sanitizeFileName(text).slice(0, 40)}-${id.slice(-4)}.md`
  const content = [
    '---',
    `fo_schema: ${FO_SCHEMA}`,
    'fo_type: feeling',
    `feeling_id: ${id}`,
    `text: ${yamlEscape(text)}`,
    'status: 记下',
    'hatched: false',
    `track: ${track}`,
    `category: ${yamlEscape(category)}`,
    `source: ${yamlEscape(source)}`,
    `source_ref: ${yamlEscape(sourceRef)}`,
    `remind_at: ${yamlEscape(remindAt)}`,
    `body: ${yamlEscape(body)}`,
    `project_id: ${input.project_id ?? ''}`,
    'session_id: ""',
    'is_global: false',
    `created_at: ${Date.now()}`,
    'tags:',
    '  - fo/feeling',
    track === 'ans' ? '  - fo/ans' : '  - fo/motor',
    '---',
    '',
    `# ${text}`,
    '',
    body ? `${body}\n` : '',
    track === 'ans'
      ? '收件箱 · 待孵化水灵（自主神经 / 状态）。'
      : '收件箱 · 待挂技巧（运动神经 / 动作）。',
    '',
    source || sourceRef
      ? `> ${[source, sourceRef].filter(Boolean).join(' · ')}\n`
      : '',
  ].join('\n')
  const file = await withCacheSettled(app, path, () =>
    app.vault.create(path, content),
  )
  return file
}

export async function loadCapability(app: App): Promise<FoCapability> {
  const file = app.vault.getAbstractFileByPath(CAPABILITY_PATH)
  const empty: FoCapability = {
    external_goal: '',
    weakness: '',
    fear: '',
    false_belief: '',
    bad_strategy: '',
    target_behavior: '',
    strength: '',
    completeness: 0,
    path: CAPABILITY_PATH,
  }
  if (!(file instanceof TFile)) return empty
  const meta = fmCompatible(file, app) ?? {}
  const fields = [
    'external_goal',
    'weakness',
    'fear',
    'false_belief',
    'bad_strategy',
    'target_behavior',
    'strength',
  ] as const
  const filled = fields.filter((k) => fmStr(meta[k]).trim()).length
  return {
    external_goal: fmStr(meta.external_goal ?? ''),
    weakness: fmStr(meta.weakness ?? ''),
    fear: fmStr(meta.fear ?? ''),
    false_belief: fmStr(meta.false_belief ?? ''),
    bad_strategy: fmStr(meta.bad_strategy ?? ''),
    target_behavior: fmStr(meta.target_behavior ?? ''),
    strength: fmStr(meta.strength ?? ''),
    completeness: Math.round((filled / fields.length) * 100),
    path: CAPABILITY_PATH,
  }
}

export async function seedCapability(app: App): Promise<void> {
  if (app.vault.getAbstractFileByPath(CAPABILITY_PATH)) return
  const content = [
    '---',
    `fo_schema: ${FO_SCHEMA}`,
    'fo_type: capability',
    'template_id: capability-core',
    'external_goal: 干净完成一次课程深度闸门',
    'weakness: 深度区均衡犹豫',
    'fear: 耳压刺痛',
    'false_belief: 必须吸满才敢下',
    'bad_strategy: 用蛮力顶压',
    'target_behavior: 下潜前三口主动开放',
    'strength: 水面准备沉稳',
    'tags:',
    '  - fo/capability',
    '---',
    '',
    '# 能力画像',
    '',
    '个人 OS 单页 · 目标行为会钉进专注舱要点。',
    '',
  ].join('\n')
  await app.vault.create(CAPABILITY_PATH, content)
}

export async function seedResources(app: App): Promise<void> {
  await ensureFolder(app, FOLDERS.resources)
  const dict = `${FOLDERS.resources}/词典.md`
  const tips = `${FOLDERS.resources}/锦囊.md`
  if (!app.vault.getAbstractFileByPath(dict)) {
    await app.vault.create(
      dict,
      `---\nfo_schema: ${FO_SCHEMA}\nfo_type: resource\nkind: dictionary\ntags:\n  - fo/resource\n---\n\n# 词典\n\n- **EQ** 均衡\n- **STA** 静态闭气\n- **DYN** 动态水平\n- **CWTB** 恒重双蹼\n`,
    )
  }
  if (!app.vault.getAbstractFileByPath(tips)) {
    await app.vault.create(
      tips,
      `---\nfo_schema: ${FO_SCHEMA}\nfo_type: resource\nkind: tip\ntags:\n  - fo/resource\n---\n\n# 锦囊\n\n- 刺痛即停升，不开蛮力。\n- 水中组看课卡目标，不叠陆地计时器。\n- 离水三十秒口述：气 · 耳 · 腿 · 情绪。\n`,
    )
  }
}

/** Seed local bookshelf notes under 65-书架 (overview 本地书架). */
export async function seedBookshelf(app: App): Promise<void> {
  await ensureFolder(app, FOLDERS.bookshelf)
  const seeds: { file: string; title: string; body: string }[] = [
    {
      file: '呼吸与放松摘录.md',
      title: '呼吸与放松摘录',
      body: '慢呼 · 肩落 · 入水前三息。\n\n> 本册为本地书架种子，可改写或追加笔记。\n',
    },
    {
      file: '均衡手记.md',
      title: '均衡手记',
      body: '提前均衡 · 刺痛即停升 · 不开蛮力。\n\n记录你用过的手法与深度节奏。\n',
    },
    {
      file: '安全与救援要点.md',
      title: '安全与救援要点',
      body: 'buddy 视线 · 黑视信号 · 离水口述：气 · 耳 · 腿 · 情绪。\n',
    },
  ]
  for (const s of seeds) {
    const path = `${FOLDERS.bookshelf}/${s.file}`
    if (app.vault.getAbstractFileByPath(path)) continue
    await app.vault.create(
      path,
      [
        '---',
        `fo_schema: ${FO_SCHEMA}`,
        'fo_type: bookshelf',
        `title: ${yamlEscape(s.title)}`,
        'tags:',
        '  - fo/bookshelf',
        '---',
        '',
        `# ${s.title}`,
        '',
        s.body,
      ].join('\n'),
    )
  }
}

export type FoBookshelfNote = {
  path: string
  title: string
  basename: string
  sourceFormat: string | null
  sourceFile: string | null
  importedAt: string | null
  coverFile: string | null
  lastReadAt: string | null
  lastChapter: string | null
  progress: number | null
  annotationCount: number
  /** Annotations with reader 想法 / kind=note */
  thoughtCount: number
}

/** Markdown notes on the local bookshelf (direct children of 65-书架). */
export function loadBookshelfNotes(app: App): FoBookshelfNote[] {
  const out: FoBookshelfNote[] = []
  // 只取 65-书架 的直接子级 —— 原件 / 封面 在下一层，不算书架笔记。
  for (const file of filesUnder(app, FOLDERS.bookshelf, { recursive: false })) {
    const meta = fmCompatible(file, app)
    const title =
      (typeof meta?.title === 'string' && meta.title) ||
      file.basename
    const progress = Number(meta?.reading_progress)
    const anns = meta?.fo_annotations
    let annotationCount = 0
    let thoughtCount = 0
    if (Array.isArray(anns)) {
      annotationCount = anns.length
      for (const row of anns) {
        if (!row || typeof row !== 'object') continue
        const r = row as Record<string, unknown>
        const thought = typeof r.note === 'string' ? r.note.trim() : ''
        if (r.kind === 'note' || thought) thoughtCount += 1
      }
    }
    out.push({
      path: file.path,
      title,
      basename: file.basename,
      sourceFormat:
        typeof meta?.source_format === 'string' ? meta.source_format : null,
      sourceFile:
        typeof meta?.source_file === 'string' ? meta.source_file : null,
      importedAt:
        typeof meta?.imported_at === 'string' ? meta.imported_at : null,
      coverFile:
        typeof meta?.cover_file === 'string' ? meta.cover_file : null,
      lastReadAt:
        typeof meta?.last_read_at === 'string' ? meta.last_read_at : null,
      lastChapter:
        typeof meta?.last_chapter === 'string' ? meta.last_chapter : null,
      progress: Number.isFinite(progress) ? progress : null,
      annotationCount,
      thoughtCount,
    })
  }
  out.sort((a, b) => {
    // Prefer annotated / thought-rich books for notebook aggregation
    if (a.thoughtCount !== b.thoughtCount) return b.thoughtCount - a.thoughtCount
    if (a.annotationCount !== b.annotationCount) {
      return b.annotationCount - a.annotationCount
    }
    const ar = a.lastReadAt ? Date.parse(a.lastReadAt) : 0
    const br = b.lastReadAt ? Date.parse(b.lastReadAt) : 0
    if (ar !== br) return br - ar
    const ai = a.importedAt ? Date.parse(a.importedAt) : 0
    const bi = b.importedAt ? Date.parse(b.importedAt) : 0
    if (ai !== bi) return bi - ai
    return a.title.localeCompare(b.title, 'zh')
  })
  return out
}

/** Most recently read shelf note (for 继续阅读). */
export function lastReadBookshelfNote(
  notes: FoBookshelfNote[],
): FoBookshelfNote | null {
  const withRead = notes.filter((n) => n.lastReadAt)
  if (!withRead.length) return null
  return (
    withRead.slice().sort((a, b) => {
      return Date.parse(b.lastReadAt!) - Date.parse(a.lastReadAt!)
    })[0] ?? null
  )
}

export async function seedDemoProject(app: App): Promise<void> {
  const existing = loadProjects(app)
  if (existing.length) return
  const project = await createProjectNote(app, {
    title: 'AIDA3 示范课',
    project_type: 'AIDA3',
    start_flow: '课程',
  })
  // 种子在内部写入上下文里跑（不受授权限制），所以这里不该被拦 ——
  // 真被拦说明出问题了，直接抛。
  if (!project) throw new Error('seedDemoProject: createProjectNote failed')
  await createSessionNote(app, project, {
    title: 'CO₂ 表课',
    protocol: 'aida-3',
    max_depth: 30,
    scene_goal: '表潜节奏稳住，末组不硬顶',
    sets: [
      {
        index: '01',
        title: '陆地呼吸准备',
        detail: '肩落 · 腹起伏',
        duration: '5 min',
        modality: 'warmup',
        location: 'land',
        target: '放松入水',
        safety: '头晕即坐起',
        card_kind: 'set',
      },
      {
        index: '02',
        title: 'CO₂ 表潜',
        detail: '固定休息，缩短水中时间',
        duration: '6 趟',
        modality: 'DYN',
        location: 'water',
        target: '节奏稳定',
        safety: '折返不憋冲',
        card_kind: 'set',
      },
    ],
  })
  await createSessionNote(app, project, {
    title: 'DYN 续航课',
    protocol: 'aida-2',
    max_depth: 20,
    scene_goal: '滑行占比抬升',
    sets: [
      {
        index: '01',
        title: '蹼频与踝柔',
        detail: '发力在髋',
        duration: '3 趟',
        modality: 'DYN',
        location: 'water',
        target: '匀速蹼',
        safety: '踝不适即停',
        card_kind: 'skill',
        ability_point_id: 'ap-skill-fin',
        skill: '技巧点',
      },
    ],
  })
  await createFeelingNote(app, {
    text: '末组横膈膜紧，休息再加一趟',
    project_id: project.id,
  })
}

export const FEELING_COLUMNS: FoFeeling['status'][] = [
  '记下',
  '在想',
  '用上',
  '放一放',
]

export function feelingColumnLabel(status: FoFeeling['status']): string {
  if (status === '记下') return '记下 · 收件箱'
  if (status === '用上') return '用上 · 水灵'
  return status
}

export type FeelingHatchOpts = {
  session_id?: string | null
  is_global?: boolean
  track?: 'motor' | 'ans'
}

export function canHatchFeeling(
  feeling: FoFeeling,
  opts: FeelingHatchOpts,
): { ok: true } | { ok: false; reason: string } {
  if (!feeling.text.trim()) {
    return { ok: false, reason: '感觉正文为空，无法破壳' }
  }
  const sessionId = opts.session_id ?? feeling.session_id
  const isGlobal = opts.is_global ?? feeling.is_global
  if (!sessionId && !isGlobal) {
    return {
      ok: false,
      reason: '破壳需关联课次，或勾选「全局感觉」',
    }
  }
  return { ok: true }
}

async function patchFeelingFrontmatter(
  app: App,
  feeling: FoFeeling,
  patch: Partial<{
    status: FoFeeling['status']
    hatched: boolean
    session_id: string | null
    is_global: boolean
    track: 'motor' | 'ans'
  }>,
): Promise<boolean> {
  const file = app.vault.getAbstractFileByPath(feeling.path)
  if (!(file instanceof TFile)) return false
  await withCacheSettled(app, file.path, () =>
    app.fileManager.processFrontMatter(
      file,
      (fm: Record<string, unknown>) => {
        if (patch.status != null) fm.status = patch.status
        if (patch.hatched != null) fm.hatched = patch.hatched
        if (patch.session_id !== undefined) fm.session_id = patch.session_id ?? ''
        if (patch.is_global != null) fm.is_global = patch.is_global
        if (patch.track != null) fm.track = patch.track
      },
    ),
  )
  return true
}

/** Move between 记下 / 在想 / 放一放 (no hatch gate). */
export async function moveFeelingNote(
  app: App,
  feeling: FoFeeling,
  status: FoFeeling['status'],
): Promise<boolean> {
  if (!licenseGate('moveFeeling')) return false
  if (status === '用上') return false
  return patchFeelingFrontmatter(app, feeling, { status })
}

/** 用上 · 破壳 — requires session link or 全局感觉. */
export async function hatchFeelingNote(
  app: App,
  feeling: FoFeeling,
  opts: FeelingHatchOpts,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!licenseGate('hatchFeeling')) return { ok: false, reason: 'license' }
  const check = canHatchFeeling(feeling, opts)
  if (!check.ok) return check
  const session_id = opts.is_global
    ? null
    : (opts.session_id ?? feeling.session_id ?? null)
  const is_global = Boolean(opts.is_global ?? feeling.is_global)
  const track = opts.track === 'motor' ? 'motor' : opts.track === 'ans' ? 'ans' : feeling.track || 'ans'
  const ok = await patchFeelingFrontmatter(app, feeling, {
    status: '用上',
    hatched: true,
    session_id,
    is_global,
    track,
  })
  if (!ok) return { ok: false, reason: '找不到感觉笔记' }
  return { ok: true }
}

export function feelingsForProject(
  feelings: FoFeeling[],
  projectId: string | null,
): FoFeeling[] {
  if (!projectId) return feelings
  return feelings.filter((f) => !f.project_id || f.project_id === projectId)
}

/**
 * 某个项目下可见的课次 = 该项目的课次 + 全局课次（不挂项目的那些）。
 *
 * 与 `feelingsForProject` 同一个套路：全局的那部分在哪个项目下都算数。
 */
export function sessionsForProject(
  sessions: FoSession[],
  projectId: string | null,
): FoSession[] {
  if (!projectId) return []
  return sessions.filter((s) => !s.project_id || s.project_id === projectId)
}
