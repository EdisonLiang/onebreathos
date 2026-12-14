export type AchievementStat = {
  id: string
  label: string
  en: string
  value: string
  unit: string
  note: string
}

export type DepthMilestone = {
  id: string
  depth: number
  label: string
  reached: boolean
}

export type OrbitRing = {
  id: string
  label: string
  progress: number // 0–1
  tone: 'sea' | 'ink' | 'accent'
}

/**
 * 三条轨道的描边色 —— SVG 星球台与水灵雷达图共用一套，图例才对得上。
 *
 * 写成 CSS 变量而不是定值：dark 模式要换一整套色，变量一换，
 * 图例点色（styles.css 里同一组 --fo-ring-*）跟着换，两边不会走散。
 */
export const RING_STROKE: Record<OrbitRing['tone'], string> = {
  sea: 'var(--fo-ring-sea, #2a4a55)',
  ink: 'var(--fo-ring-ink, #1a1a1a)',
  accent: 'var(--fo-ring-accent, #8b2e2e)',
}

/** Seed logbook totals for prototype (local only). */
export const ACHIEVEMENT_STATS: AchievementStat[] = [
  {
    id: 'days',
    label: '累计天数',
    en: 'DAYS IN WATER',
    value: '47',
    unit: '天',
    note: '下水打卡累计',
  },
  {
    id: 'depth',
    label: '最大深度',
    en: 'MAX DEPTH',
    value: '28',
    unit: 'm',
    note: '本季个人最深',
  },
  {
    id: 'focus',
    label: '专注时长',
    en: 'FOCUS TIME',
    value: '18.5',
    unit: 'h',
    note: '专注舱累计',
  },
  {
    id: 'sessions',
    label: '完课数',
    en: 'SESSIONS DONE',
    value: '62',
    unit: '课',
    note: '完整课次闭环',
  },
]

export const DEPTH_MILESTONES: DepthMilestone[] = [
  { id: 'm1', depth: 10, label: '浅水自在', reached: true },
  { id: 'm2', depth: 16, label: '均衡稳了', reached: true },
  { id: 'm3', depth: 20, label: '第一次二十', reached: true },
  { id: 'm4', depth: 25, label: '深区门口', reached: true },
  { id: 'm5', depth: 30, label: '三十星', reached: false },
  { id: 'm6', depth: 40, label: '远星', reached: false },
]

export const ORBIT_RINGS: OrbitRing[] = [
  { id: 'r1', label: '下水节律', progress: 0.72, tone: 'sea' },
  { id: 'r2', label: '专注舱', progress: 0.55, tone: 'ink' },
  { id: 'r3', label: '水灵用上', progress: 0.38, tone: 'accent' },
]

export const PLANET_BLURB =
  '深度仪记的是轨迹，不是排行榜。星球上每一圈，是你回来的次数。'

/** Blend vault signals into the ritual paper stats (fallback to seed). */
export function planetStatsFromVault(input: {
  sessionDates: string[]
  maxDepthM: number
  sessionsDone: number
  hatchedFeelings: number
  feelingsTotal: number
}): {
  stats: AchievementStat[]
  rings: OrbitRing[]
  milestones: DepthMilestone[]
  maxDepth: number
} {
  const days = new Set(input.sessionDates.filter(Boolean)).size
  const maxDepth = input.maxDepthM > 0 ? input.maxDepthM : 28
  const sessionsDone = input.sessionsDone || 62
  const stats: AchievementStat[] = [
    {
      id: 'days',
      label: '累计天数',
      en: 'DAYS IN WATER',
      value: String(days || 47),
      unit: '天',
      note: '下水打卡累计',
    },
    {
      id: 'depth',
      label: '最大深度',
      en: 'MAX DEPTH',
      value: String(Number(maxDepth.toFixed(1))),
      unit: 'm',
      note: '本季个人最深',
    },
    {
      id: 'focus',
      label: '专注时长',
      en: 'FOCUS TIME',
      value: '18.5',
      unit: 'h',
      note: '专注舱累计',
    },
    {
      id: 'sessions',
      label: '完课数',
      en: 'SESSIONS DONE',
      value: String(sessionsDone),
      unit: '课',
      note: '完整课次闭环',
    },
  ]
  const hatchRatio =
    input.feelingsTotal > 0
      ? Math.min(1, input.hatchedFeelings / Math.max(3, input.feelingsTotal))
      : 0.38
  const rings: OrbitRing[] = [
    {
      id: 'r1',
      label: '下水节律',
      progress: Math.min(1, (days || 47) / 60),
      tone: 'sea',
    },
    {
      id: 'r2',
      label: '专注舱',
      progress: 0.55,
      tone: 'ink',
    },
    {
      id: 'r3',
      label: '水灵用上',
      progress: hatchRatio,
      tone: 'accent',
    },
  ]
  const milestones = DEPTH_MILESTONES.map((m) => ({
    ...m,
    reached: maxDepth >= m.depth,
  }))
  return { stats, rings, milestones, maxDepth }
}
