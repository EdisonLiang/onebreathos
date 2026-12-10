export type LoadLevel = '轻' | '中' | '重'

export type BoardSpan = 'week' | 'month'

export type BoardColumnId =
  | 'mon'
  | 'tue'
  | 'wed'
  | 'thu'
  | 'fri'
  | 'sat'
  | 'sun'
  | 'w1'
  | 'w2'
  | 'w3'
  | 'w4'

export type BoardCard = {
  id: string
  title: string
  kind: string
  load: LoadLevel
  note: string
  column: BoardColumnId
  /** Dual track tag on plan cards */
  track?: 'motor' | 'ans'
  /** Multi-project overview board */
  projectId?: string
  projectTitle?: string
}

export type LoadLink = {
  id: string
  from: string
  to: string
  label: string
}

export const WEEK_COLUMNS: { id: BoardColumnId; label: string; en: string }[] = [
  { id: 'mon', label: '一', en: 'MON' },
  { id: 'tue', label: '二', en: 'TUE' },
  { id: 'wed', label: '三', en: 'WED' },
  { id: 'thu', label: '四', en: 'THU' },
  { id: 'fri', label: '五', en: 'FRI' },
  { id: 'sat', label: '六', en: 'SAT' },
  { id: 'sun', label: '日', en: 'SUN' },
]

export const MONTH_COLUMNS: { id: BoardColumnId; label: string; en: string }[] = [
  { id: 'w1', label: '第 1 周', en: 'WK 1' },
  { id: 'w2', label: '第 2 周', en: 'WK 2' },
  { id: 'w3', label: '第 3 周', en: 'WK 3' },
  { id: 'w4', label: '第 4 周', en: 'WK 4' },
]

export const SEED_BOARD_CARDS: BoardCard[] = [
  // —— week columns ——
  {
    id: 'b1',
    title: 'Easy DYN',
    kind: '距离',
    load: '轻',
    note: '找节奏 · 均衡',
    column: 'mon',
    track: 'motor',
  },
  {
    id: 'b2',
    title: 'CO₂ Table',
    kind: '耐受',
    load: '中',
    note: '短休递进',
    column: 'wed',
    track: 'ans',
  },
  {
    id: 'b3',
    title: 'Technique',
    kind: '技术',
    load: '轻',
    note: '转身 · 配重',
    column: 'thu',
    track: 'motor',
  },
  {
    id: 'b4',
    title: 'CO₂ 加重',
    kind: '耐受',
    load: '重',
    note: '峰值负荷',
    column: 'fri',
    track: 'ans',
  },
  {
    id: 'b5',
    title: '水域轻松',
    kind: '恢复',
    load: '轻',
    note: '漂浮 · 复盘',
    column: 'sat',
    track: 'ans',
  },
  {
    id: 'b6',
    title: '静息日',
    kind: '休',
    load: '轻',
    note: '陆上拉伸即可',
    column: 'sun',
    track: 'ans',
  },
  // —— month columns (denser cycle plan) ——
  {
    id: 'b7',
    title: '基础有氧周',
    kind: '周期',
    load: '轻',
    note: 'DYN + 技术为主',
    column: 'w1',
    track: 'motor',
  },
  {
    id: 'b8',
    title: '深度试水',
    kind: '深度',
    load: '中',
    note: '浅水均衡',
    column: 'w2',
    track: 'motor',
  },
  {
    id: 'b9',
    title: 'CO₂ 高峰周',
    kind: '耐受',
    load: '重',
    note: '两次加重课',
    column: 'w3',
    track: 'ans',
  },
  {
    id: 'b10',
    title: '赛前 taper',
    kind: '周期',
    load: '轻',
    note: '减量保感觉',
    column: 'w4',
    track: 'ans',
  },
  {
    id: 'b11',
    title: '技术巩固',
    kind: '技术',
    load: '中',
    note: '转身串联',
    column: 'w2',
    track: 'motor',
  },
  {
    id: 'b12',
    title: '恢复水域',
    kind: '恢复',
    load: '轻',
    note: '轻松漂浮',
    column: 'w4',
    track: 'ans',
  },
]

export const SEED_LINKS: LoadLink[] = [
  { id: 'l1', from: 'b1', to: 'b2', label: '热身 → 负荷' },
  { id: 'l2', from: 'b2', to: 'b4', label: '递进加重' },
  { id: 'l3', from: 'b4', to: 'b5', label: '重后恢复' },
  { id: 'l4', from: 'b7', to: 'b8', label: '基础 → 深度' },
  { id: 'l5', from: 'b8', to: 'b9', label: '积累 → 高峰' },
  { id: 'l6', from: 'b9', to: 'b10', label: '高峰 → taper' },
]

export function columnsFor(span: BoardSpan) {
  return span === 'week' ? WEEK_COLUMNS : MONTH_COLUMNS
}

export function visibleCards(cards: BoardCard[], span: BoardSpan) {
  const ids = new Set(columnsFor(span).map((c) => c.id))
  return cards.filter((c) => ids.has(c.column))
}

const WEEKDAY_COLS: BoardColumnId[] = [
  'sun',
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
]

export type BoardProjectRef = { id: string; title: string }

export type BoardSessionRef = {
  id: string
  title: string
  date: string
  project_id: string
  status?: string
  motor_goal?: string
  ans_goal?: string
}

/** Expand seed cards across projects for overview (all) or one project. */
export function expandSeedCardsForProjects(
  seeds: BoardCard[],
  projects: BoardProjectRef[],
  span: BoardSpan,
): BoardCard[] {
  const colIds = new Set(columnsFor(span).map((c) => c.id))
  const scoped = seeds.filter((c) => colIds.has(c.column))
  if (!projects.length) {
    return scoped.map((c) => ({ ...c }))
  }
  return projects.flatMap((p, pi) =>
    scoped.map((c) => ({
      ...c,
      id: `${p.id}:${c.id}`,
      projectId: p.id,
      projectTitle: p.title,
      // Slight column jitter so multi-project cards don't fully stack
      note: c.note,
      kind: pi === 0 ? c.kind : `${c.kind}`,
    })),
  )
}

/** Session → board cards (weekday for week span, week-of-month for month). */
export function cardsFromSessions(
  sessions: BoardSessionRef[],
  projects: BoardProjectRef[],
  span: BoardSpan,
): BoardCard[] {
  const byId = new Map(projects.map((p) => [p.id, p]))
  const out: BoardCard[] = []
  for (const s of sessions) {
    const project = byId.get(s.project_id)
    if (!project) continue
    const d = new Date(`${s.date}T12:00:00`)
    if (Number.isNaN(d.getTime())) continue
    let column: BoardColumnId
    if (span === 'week') {
      column = WEEKDAY_COLS[d.getDay()] || 'mon'
    } else {
      const week = Math.min(4, Math.max(1, Math.ceil(d.getDate() / 7)))
      column = (`w${week}` as BoardColumnId) || 'w1'
    }
    const load: LoadLevel =
      s.status === 'done' ? '轻' : s.status === 'active' ? '中' : '中'
    out.push({
      id: `sess:${s.id}`,
      title: s.title,
      kind: '课次',
      load,
      note: s.motor_goal || s.ans_goal || s.date,
      column,
      track: s.motor_goal ? 'motor' : s.ans_goal ? 'ans' : undefined,
      projectId: project.id,
      projectTitle: project.title,
    })
  }
  return out
}

/** Overview = all projects' seeds + sessions; current = active project only. */
export function composeBoardCards(opts: {
  seeds: BoardCard[]
  projects: BoardProjectRef[]
  sessions: BoardSessionRef[]
  span: BoardSpan
  scope: 'all' | 'active'
  activeProjectId: string | null
}): BoardCard[] {
  const projects =
    opts.scope === 'all'
      ? opts.projects
      : opts.projects.filter((p) => p.id === opts.activeProjectId)
  const projectIds = new Set(projects.map((p) => p.id))
  const sessions = opts.sessions.filter((s) => projectIds.has(s.project_id))
  const fromSessions = cardsFromSessions(sessions, projects, opts.span)
  // Prefer real sessions; fill empty projects with seeds so overview isn't blank
  const covered = new Set(fromSessions.map((c) => c.projectId).filter(Boolean))
  const needSeed = projects.filter((p) => !covered.has(p.id))
  const fromSeeds = expandSeedCardsForProjects(opts.seeds, needSeed.length ? needSeed : projects.length && !fromSessions.length ? projects : [], opts.span)
  // If every project has sessions, still show a light seed ribbon for overview density
  const overviewSeeds =
    opts.scope === 'all' && fromSessions.length
      ? expandSeedCardsForProjects(
          opts.seeds.filter((c) =>
            opts.span === 'week'
              ? ['mon', 'wed', 'fri'].includes(c.column)
              : ['w1', 'w3'].includes(c.column),
          ),
          projects.slice(0, 3),
          opts.span,
        )
      : []
  return [...fromSessions, ...fromSeeds, ...overviewSeeds]
}
