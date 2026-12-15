import { TFile, type App } from 'obsidian'
import { FOLDERS, newId, sanitizeFileName } from './paths'
import { fmDate, fmStr, yamlDate } from './frontmatter'
import { filesUnder } from './vaultScan'
import { isReadableSchema } from './schema'
import { withCacheSettled } from './cacheSettle'
import { licenseGate } from './license'
import { FO_SCHEMA, type FoFeeling, type FoSession } from './types'
import { inferTrainingType, trainingTypeLabel } from './trainingTypes'
import { t } from './i18n'

export type ReviewPeriod = 'daily' | 'weekly' | 'monthly'

export type FoReview = {
  id: string
  period: ReviewPeriod
  periodKey: string
  date: string
  title: string
  projectId: string | null
  sessionsDone: number
  /** 勾了「已完成」的课次数；null = 这份复盘笔记没记这一项（0.5.131 之前建的） */
  sessionsCompleted: number | null
  /** 填过训练日志的课次数；null = 这份复盘笔记没记这一项 */
  logsFilled: number | null
  setsDone: number
  feelingsLogged: number
  path: string
  createdAt: string
}

export type ReviewSections = {
  progressed: string
  keep: string
  stop: string
  improve: string
  nextFocus: string
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

export function localDateKey(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Monday-start local week → ISO-like year-Www. */
export function reviewWeekMeta(dateKey: string): {
  weekStart: string
  isoYear: number
  week: number
  periodKey: string
} {
  const [y, m, d] = dateKey.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  const day = (dt.getDay() + 6) % 7 // Mon=0
  const start = new Date(dt)
  start.setDate(dt.getDate() - day)
  const weekStart = localDateKey(start)
  // ISO week: Thursday of this week decides year
  const thu = new Date(start)
  thu.setDate(start.getDate() + 3)
  const isoYear = thu.getFullYear()
  const jan4 = new Date(isoYear, 0, 4)
  const jan4Day = (jan4.getDay() + 6) % 7
  const week1Mon = new Date(jan4)
  week1Mon.setDate(jan4.getDate() - jan4Day)
  const week =
    Math.floor((start.getTime() - week1Mon.getTime()) / (7 * 86400000)) + 1
  return {
    weekStart,
    isoYear,
    week,
    periodKey: `${isoYear}-W${pad(week)}`,
  }
}

export function periodDates(
  period: ReviewPeriod,
  dateKey: string,
): string[] {
  if (period === 'daily') return [dateKey]
  if (period === 'weekly') {
    const { weekStart } = reviewWeekMeta(dateKey)
    const out: string[] = []
    const [y, m, d] = weekStart.split('-').map(Number)
    for (let i = 0; i < 7; i++) {
      const cur = new Date(y, m - 1, d + i)
      const key = localDateKey(cur)
      if (key > dateKey) break
      out.push(key)
    }
    return out
  }
  // monthly
  const [y, m] = dateKey.split('-').map(Number)
  const out: string[] = []
  for (let day = 1; day <= 31; day++) {
    const cur = new Date(y, m - 1, day)
    if (cur.getMonth() !== m - 1) break
    const key = localDateKey(cur)
    if (key > dateKey) break
    out.push(key)
  }
  return out
}

export function periodLabel(period: ReviewPeriod): string {
  if (period === 'weekly') return t('review.periodWeekly')
  if (period === 'monthly') return t('review.periodMonthly')
  return t('review.periodDaily')
}

export function reviewTitle(period: ReviewPeriod, dateKey: string): string {
  if (period === 'weekly') {
    const { periodKey } = reviewWeekMeta(dateKey)
    return `${periodLabel(period)} · ${periodKey}`
  }
  if (period === 'monthly') {
    return `${periodLabel(period)} · ${dateKey.slice(0, 7)}`
  }
  return `${periodLabel(period)} · ${dateKey}`
}

export function reviewPeriodKey(
  period: ReviewPeriod,
  dateKey: string,
): string {
  if (period === 'weekly') return reviewWeekMeta(dateKey).periodKey
  if (period === 'monthly') return dateKey.slice(0, 7)
  return dateKey
}

export function reviewFolder(period: ReviewPeriod): string {
  if (period === 'weekly') return FOLDERS.weeklyReviews
  if (period === 'monthly') return FOLDERS.monthlyReviews
  return FOLDERS.dailyReviews
}

/**
 * 复盘笔记的路径。
 *
 * 项目内的复盘各放各的目录 —— 同一天两个项目不能共用一个文件：
 * 共用的话，第二个项目写复盘会撞上第一个项目的文件（真机上是
 * `File already exists.` 写不进去，路径相同还会把别人的复盘顶掉）。
 *
 * `projectName` 传项目目录名（`10-项目/<项目名>` 的最后一段）；
 * 不传 = 不挂项目的复盘，仍放在原来的位置。
 */
export function reviewRelPath(
  period: ReviewPeriod,
  dateKey: string,
  projectName?: string | null,
): string {
  const title = reviewTitle(period, dateKey)
  const file = `${sanitizeFileName(title)}.md`
  const seg = projectName ? `${sanitizeFileName(projectName)}/` : ''
  if (period === 'weekly') {
    const { isoYear } = reviewWeekMeta(dateKey)
    return `${FOLDERS.weeklyReviews}/${isoYear}/${seg}${file}`
  }
  if (period === 'monthly') {
    return `${FOLDERS.monthlyReviews}/${dateKey.slice(0, 4)}/${seg}${file}`
  }
  return `${FOLDERS.dailyReviews}/${dateKey.slice(0, 4)}/${seg}${file}`
}

/** 一条训练日志摘录 —— 复盘时能直接看到当时记了什么 */
export type ReviewLogExcerpt = {
  /** 课次标题 */
  title: string
  /** 训练类型标签（陆地 / 泳池 / 深度） */
  typeLabel: string
  rpe?: number
  calm?: number
  /** 动作笔记 */
  motorNote?: string
  /** 体感笔记 */
  ansNote?: string
  /** 是否勾了「已完成」 */
  done: boolean
}

export type ReviewAutoStats = {
  /** 区间内的课次数（不论有没有勾完成） */
  sessionsDone: number
  /** 区间内勾了「已完成」的课次数 */
  sessionsCompleted: number
  /** 区间内的课组数 */
  setsDone: number
  /** 感觉记下条数 */
  feelingsLogged: number
  /** 区间内填了训练日志的课次数 */
  logsFilled: number
  /** 平均用力程度（只对填过的课次求） */
  avgRpe: number | null
  /** 平均冷静度（只对填过的课次求） */
  avgCalm: number | null
  /** 训练日志摘录 */
  logExcerpts: ReviewLogExcerpt[]
}

/** 这条课次填过训练日志吗 —— RPE / 冷静度 / 两栏笔记任一有内容就算 */
function sessionHasLog(s: FoSession): boolean {
  return (
    s.rpe != null ||
    s.calm != null ||
    Boolean(s.motor_note && s.motor_note.trim()) ||
    Boolean(s.ans_note && s.ans_note.trim())
  )
}

function avgOf(values: number[]): number | null {
  if (!values.length) return null
  return values.reduce((a, b) => a + b, 0) / values.length
}

export function computeReviewStats(
  period: ReviewPeriod,
  dateKey: string,
  sessions: FoSession[],
  feelings: FoFeeling[],
  projectId: string | null,
): ReviewAutoStats {
  const dates = new Set(periodDates(period, dateKey))
  const sess = sessions.filter(
    (s) =>
      dates.has(s.date) &&
      (!projectId || s.project_id === projectId),
  )
  const setsDone = sess.reduce((n, s) => n + (s.sets?.length || 0), 0)
  const feelingsLogged = feelings.filter((f) => {
    if (projectId && f.project_id && f.project_id !== projectId && !f.is_global)
      return false
    const day = new Date(f.createdAt)
    const key = localDateKey(day)
    return dates.has(key)
  }).length
  // 复盘看的是「练过什么」—— 训练日志是唯一能证明练过的凭据。
  const logged = sess.filter(sessionHasLog)
  const logExcerpts: ReviewLogExcerpt[] = logged.map((s) => ({
    title: s.title,
    typeLabel: trainingTypeLabel(inferTrainingType(s)),
    rpe: s.rpe,
    calm: s.calm,
    motorNote: s.motor_note && s.motor_note.trim() ? s.motor_note : undefined,
    ansNote: s.ans_note && s.ans_note.trim() ? s.ans_note : undefined,
    done: s.status === 'done',
  }))
  return {
    sessionsDone: sess.length,
    sessionsCompleted: sess.filter((s) => s.status === 'done').length,
    setsDone,
    feelingsLogged,
    logsFilled: logged.length,
    avgRpe: avgOf(
      logged
        .map((s) => s.rpe)
        .filter((n): n is number => typeof n === 'number'),
    ),
    avgCalm: avgOf(
      logged
        .map((s) => s.calm)
        .filter((n): n is number => typeof n === 'number'),
    ),
    logExcerpts,
  }
}

function yamlEscape(value: string): string {
  if (/[:#{}[\],&*?|>!%@`'"\\]/.test(value) || /^\s|\s$/.test(value)) {
    return JSON.stringify(value)
  }
  return value
}

function statsHeading(period: ReviewPeriod): string {
  if (period === 'weekly') return t('review.statsWeekly')
  if (period === 'monthly') return t('review.statsMonthly')
  return t('review.statsDaily')
}

function progressedHeading(period: ReviewPeriod): string {
  if (period === 'weekly') return t('review.progressedWeekly')
  if (period === 'monthly') return t('review.progressedMonthly')
  return t('review.progressedDaily')
}

function nextHeading(period: ReviewPeriod): string {
  if (period === 'weekly') return t('review.nextWeekly')
  if (period === 'monthly') return t('review.nextMonthly')
  return t('review.nextDaily')
}

/**
 * 一段自由文本进 markdown —— 行首的 # 压掉。
 *
 * 不压的话，教练在笔记里写一行「## 保持」，复盘页解析小节时会把这一行
 * 当成教练手写的「保持」小节 —— 手写内容就被日志摘录顶掉了。
 */
function mdSafeText(text: string): string {
  return text
    .split('\n')
    .map((line) =>
      line.replace(
        /^(\s*)(#{1,6})(\s|$)/,
        (_m, sp: string, hashes: string, tail: string) =>
          `${sp}\\${hashes}${tail}`,
      ),
    )
    .join('\n')
}

/** 列表项里的自由文本 —— 续行缩进成列表的一部分，不让它掉出列表 */
function mdListLines(prefix: string, text: string): string[] {
  return mdSafeText(text)
    .split('\n')
    .map((line, i) => (i === 0 ? `${prefix}${line}` : `    ${line}`))
}

/** 单行字段（课次标题）—— 换行压成空格，不让它撑出新的行 */
function mdInline(text: string): string {
  return mdSafeText(text).replace(/\s*\n\s*/g, ' ')
}

/**
 * 训练日志摘录 —— 这一节由工具生成，教练改写的话会在下次保存时被覆盖。
 * 放在自动统计小节里（`###` 而不是 `##`），所以复盘手写的五个小节不受影响。
 */
function logExcerptBlock(stats: ReviewAutoStats): string[] {
  const out: string[] = [`### ${t('review.logSection')}`, '']
  if (!stats.logExcerpts.length) {
    out.push(t('review.logEmpty'))
    out.push('')
    return out
  }
  for (const e of stats.logExcerpts) {
    const bits: string[] = [e.typeLabel]
    if (e.rpe != null) bits.push(`RPE ${e.rpe}`)
    if (e.calm != null) bits.push(`${t('review.logCalm')} ${e.calm}`)
    bits.push(e.done ? t('review.logDone') : t('review.logPending'))
    out.push(`- **${mdInline(e.title)}** · ${bits.join(' · ')}`)
    if (e.motorNote) {
      out.push(...mdListLines(`  - ${t('review.logMotor')}`, e.motorNote))
    }
    if (e.ansNote) {
      out.push(...mdListLines(`  - ${t('review.logAns')}`, e.ansNote))
    }
  }
  out.push('')
  return out
}

/**
 * 复盘自动统计的每一行 —— 复盘页与复盘笔记用同一套口径。
 *
 * 放在一处是有原因的：两边各写一份，迟早会漂移 —— 笔记里写七行、页上写六行，
 * 教练对照着看就会以为哪个数不对。
 */
export function reviewStatRows(stats: ReviewAutoStats): string[] {
  const rows = [
    `${t('review.statSessions')}${stats.sessionsDone}`,
    `${t('review.statCompleted')}${stats.sessionsCompleted}`,
    `${t('review.statSets')}${stats.setsDone}`,
    `${t('review.statLogs')}${stats.logsFilled}`,
    `${t('review.statFeelings')}${stats.feelingsLogged}`,
  ]
  if (stats.avgRpe != null) {
    rows.push(`${t('review.statLoad')}${stats.avgRpe.toFixed(1)}`)
  }
  if (stats.avgCalm != null) {
    rows.push(`${t('review.statCalmAvg')}${stats.avgCalm.toFixed(1)}`)
  }
  return rows
}

/** 自动统计小节 —— 数字 + 训练日志摘录 */
function statsBlock(period: ReviewPeriod, stats: ReviewAutoStats): string[] {
  const lines: string[] = [`## ${statsHeading(period)}`, '']
  for (const row of reviewStatRows(stats)) lines.push(`- ${row}`)
  lines.push('')
  lines.push(...logExcerptBlock(stats))
  return lines
}

export function reviewBodyTemplate(
  period: ReviewPeriod,
  stats: ReviewAutoStats,
): string {
  return [
    ...statsBlock(period, stats),
    `## ${progressedHeading(period)}`,
    '',
    '',
    `## ${t('review.keep')}`,
    '',
    '',
    `## ${t('review.stop')}`,
    '',
    '',
    `## ${t('review.improve')}`,
    '',
    '',
    `## ${nextHeading(period)}`,
    '',
  ].join('\n')
}

export function buildReviewMarkdown(opts: {
  id: string
  period: ReviewPeriod
  dateKey: string
  projectId: string | null
  stats: ReviewAutoStats
  createdAt?: string
}): string {
  const periodKey = reviewPeriodKey(opts.period, opts.dateKey)
  const title = reviewTitle(opts.period, opts.dateKey)
  const created = opts.createdAt || new Date().toISOString()
  return [
    '---',
    `fo_schema: ${FO_SCHEMA}`,
    'fo_type: review',
    `fo_id: ${opts.id}`,
    `review_period: ${opts.period}`,
    `review_period_key: ${yamlEscape(periodKey)}`,
    `date: ${yamlDate(opts.dateKey)}`,
    `title: ${yamlEscape(title)}`,
    opts.projectId ? `project_id: ${opts.projectId}` : 'project_id: null',
    `sessions_done: ${opts.stats.sessionsDone}`,
    `sessions_completed: ${opts.stats.sessionsCompleted}`,
    `logs_filled: ${opts.stats.logsFilled}`,
    `sets_done: ${opts.stats.setsDone}`,
    `feelings_logged: ${opts.stats.feelingsLogged}`,
    `created_at: ${yamlEscape(created)}`,
    'tags:',
    '  - fo/review',
    `  - fo/review-${opts.period}`,
    '---',
    '',
    `# ${title}`,
    '',
    reviewBodyTemplate(opts.period, opts.stats),
  ].join('\n')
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

export async function ensureReviewFolders(app: App): Promise<void> {
  await ensureFolder(app, FOLDERS.reviews)
  await ensureFolder(app, FOLDERS.dailyReviews)
  await ensureFolder(app, FOLDERS.weeklyReviews)
  await ensureFolder(app, FOLDERS.monthlyReviews)
}

function fm(file: TFile, app: App): Record<string, unknown> | undefined {
  return app.metadataCache.getFileCache(file)?.frontmatter
}

export function loadReviews(app: App): FoReview[] {
  const out: FoReview[] = []
  for (const file of filesUnder(app, FOLDERS.reviews)) {
    const meta = fm(file, app)
    if (!isReadableSchema(meta)) {
      console.warn(
        `[freediving-os] 跳过 schema 过新的笔记: ${file.path} (${fmStr(meta?.fo_schema)})`,
      )
      continue
    }
    if (!meta || meta.fo_type !== 'review') continue
    const period = (
      meta.review_period === 'weekly' || meta.review_period === 'monthly'
        ? meta.review_period
        : 'daily'
    )
    // 老笔记的 date 是裸日期 —— YAML 读成 Date 对象，要归一回 YYYY-MM-DD。
    const date = fmDate(meta.date) || localDateKey()
    out.push({
      id: fmStr(meta.fo_id || file.basename),
      period,
      periodKey: fmStr(meta.review_period_key || date),
      date,
      title:
        typeof meta.title === 'string' && meta.title
          ? meta.title
          : file.basename,
      // 空串与没有这个键一回事 —— 都是「不挂项目」。
      projectId:
        typeof meta.project_id === 'string' && meta.project_id
          ? meta.project_id
          : null,
      sessionsDone: Number(meta.sessions_done) || 0,
      // 老复盘笔记没这两个键 —— 记成 null（不知道），不记成 0（看着像「一次都没完成」）
      sessionsCompleted:
        meta.sessions_completed != null
          ? Number(meta.sessions_completed) || 0
          : null,
      logsFilled:
        meta.logs_filled != null ? Number(meta.logs_filled) || 0 : null,
      setsDone: Number(meta.sets_done) || 0,
      feelingsLogged: Number(meta.feelings_logged) || 0,
      path: file.path,
      createdAt:
        typeof meta.created_at === 'string'
          ? meta.created_at
          : new Date(file.stat.ctime).toISOString(),
    })
  }
  out.sort((a, b) => b.date.localeCompare(a.date) || b.path.localeCompare(a.path))
  return out
}

export async function createOrOpenReview(
  app: App,
  opts: {
    period?: ReviewPeriod
    date?: string
    projectId: string | null
    /** 项目目录名（`10-项目/<项目名>` 的最后一段）—— 复盘笔记按它分目录。 */
    projectName?: string | null
    sessions: FoSession[]
    feelings: FoFeeling[]
  },
): Promise<{ review: FoReview; existing: boolean; file: TFile } | null> {
  if (!licenseGate('newReview')) return null
  await ensureReviewFolders(app)
  const period = opts.period || 'daily'
  const dateKey = opts.date || localDateKey()
  if (dateKey > localDateKey()) {
    throw new Error(t('review.noFuture'))
  }
  const periodKey = reviewPeriodKey(period, dateKey)
  // 只认同一个项目的复盘 —— 不挂项目的复盘也不该被项目认领：
  // 否则项目的统计会写进别人的笔记里。
  const existing = loadReviews(app).find(
    (r) =>
      r.period === period &&
      r.periodKey === periodKey &&
      (r.projectId ?? null) === (opts.projectId ?? null),
  )
  const stats = computeReviewStats(
    period,
    dateKey,
    opts.sessions,
    opts.feelings,
    opts.projectId,
  )
  if (existing) {
    const file = app.vault.getAbstractFileByPath(existing.path)
    if (file instanceof TFile) {
      // refresh unconfirmed auto stats in frontmatter lightly via rewrite of stats lines only if needed — skip for existing
      return { review: existing, existing: true, file }
    }
  }
  const id = newId('review')
  const path = reviewRelPath(period, dateKey, opts.projectName)
  const folder = path.split('/').slice(0, -1).join('/')
  await ensureFolder(app, folder)
  const content = buildReviewMarkdown({
    id,
    period,
    dateKey,
    projectId: opts.projectId,
    stats,
  })
  const file = await withCacheSettled(app, path, () =>
    app.vault.create(path, content),
  )
  const review: FoReview = {
    id,
    period,
    periodKey,
    date: dateKey,
    title: reviewTitle(period, dateKey),
    projectId: opts.projectId,
    sessionsDone: stats.sessionsDone,
    sessionsCompleted: stats.sessionsCompleted,
    logsFilled: stats.logsFilled,
    setsDone: stats.setsDone,
    feelingsLogged: stats.feelingsLogged,
    path,
    createdAt: new Date().toISOString(),
  }
  return { review, existing: false, file }
}

/** Parse ## sections from review markdown body. */
export function parseReviewSections(md: string): ReviewSections {
  const parts = md.split(/^## /m)
  const pick = (needles: string[]): string => {
    for (const part of parts) {
      const line = part.split('\n')[0] || ''
      if (needles.some((n) => line.includes(n))) {
        return part
          .split('\n')
          .slice(1)
          .join('\n')
          .replace(/^\s+|\s+$/g, '')
      }
    }
    return ''
  }
  return {
    progressed: pick([
      '今天练了什么',
      '这一周练了什么',
      '这一个月练了什么',
      '今天推进了什么',
      '这一周推进了什么',
      '这一个月推进了什么',
      'What you trained',
      'What moved this week',
      'What moved this month',
    ]),
    keep: pick(['保持', 'Keep']),
    stop: pick(['停止', 'Stop']),
    improve: pick(['改进', 'Improve']),
    nextFocus: pick([
      '明天最重要',
      '下周最重要',
      '下个月最重要',
      'Most important tomorrow',
      'Most important next week',
      'Most important next month',
    ]),
  }
}

export async function writeReviewSections(
  app: App,
  file: TFile,
  period: ReviewPeriod,
  stats: ReviewAutoStats,
  sections: ReviewSections,
): Promise<void> {
  if (!licenseGate('writeReview')) return
  const raw = await app.vault.read(file)
  const fmEnd = raw.indexOf('\n---', 3)
  const front = fmEnd >= 0 ? raw.slice(0, fmEnd + 4) : ''
  const titleMatch = raw.match(/^# .+$/m)
  const titleLine = titleMatch ? titleMatch[0] : `# ${reviewTitle(period, localDateKey())}`
  const body = [
    titleLine,
    '',
    ...statsBlock(period, stats),
    `## ${progressedHeading(period)}`,
    '',
    sections.progressed.trim(),
    '',
    `## ${t('review.keep')}`,
    '',
    sections.keep.trim(),
    '',
    `## ${t('review.stop')}`,
    '',
    sections.stop.trim(),
    '',
    `## ${t('review.improve')}`,
    '',
    sections.improve.trim(),
    '',
    `## ${nextHeading(period)}`,
    '',
    sections.nextFocus.trim(),
    '',
  ].join('\n')
  await withCacheSettled(app, file.path, () =>
    app.vault.modify(file, `${front}\n\n${body}`),
  )
}

export function reviewStreakDays(reviews: FoReview[]): number {
  const daily = new Set(
    reviews.filter((r) => r.period === 'daily').map((r) => r.date),
  )
  let streak = 0
  const cursor = new Date()
  for (;;) {
    const key = localDateKey(cursor)
    if (!daily.has(key)) break
    streak += 1
    cursor.setDate(cursor.getDate() - 1)
    if (streak > 400) break
  }
  return streak
}
