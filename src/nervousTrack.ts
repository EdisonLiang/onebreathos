/** Dual nervous-system tracks for plan · log · review. */
export type NervousTrack = 'motor' | 'ans'

export type DualDayGoals = {
  motor: string
  ans: string
}

export type DualLogSnapshot = {
  /** Rate of perceived exertion 1–10 (motor effort) */
  rpe: number | null
  /** Calm / state 1–5 (autonomic) */
  calm: number | null
  motorNote: string
  ansNote: string
}

export const TRACK_META: Record<
  NervousTrack,
  { zh: string; en: string; shortZh: string; shortEn: string; cls: string }
> = {
  motor: {
    zh: '运动神经',
    en: 'Motor',
    shortZh: '动作',
    shortEn: 'Action',
    cls: 'fo-track--motor',
  },
  ans: {
    zh: '自主神经',
    en: 'Autonomic',
    shortZh: '状态',
    shortEn: 'State',
    cls: 'fo-track--ans',
  },
}

/** Infer track from ability / set kind when not stored. */
export function inferTrack(input: {
  track?: NervousTrack | string | null
  card_kind?: string | null
  ability_point_id?: string | null
  modality?: string | null
  title?: string | null
}): NervousTrack {
  if (input.track === 'motor' || input.track === 'ans') return input.track
  const id = input.ability_point_id || ''
  if (
    id.includes('breathe') ||
    id.includes('exit') ||
    id.includes('sta') ||
    /呼吸|放松|静|CO₂|CO2|状态|冷静/i.test(
      `${input.title || ''} ${input.modality || ''}`,
    )
  ) {
    return 'ans'
  }
  if (input.card_kind === 'skill') return 'motor'
  if (input.card_kind === 'assess') {
    // assess exit / STA lean autonomic; distance/depth lean motor
    if (/sta|exit|口述|状态/i.test(`${id} ${input.title || ''}`)) return 'ans'
    return 'motor'
  }
  if (/STA|CO₂|CO2|relax|breath/i.test(input.modality || '')) return 'ans'
  return 'motor'
}

/**
 * 轨道解析顺序：frontmatter 显式值 → 种子常量 → 按标题/模态推断。
 * 读取侧统一走这里，避免各处各写一套判断。
 */
export function resolveTrack(
  stored: unknown,
  seed: NervousTrack | undefined,
  hint: {
    title?: string | null
    modality?: string | null
    ability_point_id?: string | null
  },
): NervousTrack {
  if (stored === 'motor' || stored === 'ans') return stored
  if (seed) return seed
  return inferTrack(hint)
}

export function trackShort(track: NervousTrack, locale: 'zh' | 'en'): string {
  return locale === 'zh' ? TRACK_META[track].shortZh : TRACK_META[track].shortEn
}

export function trackLabel(track: NervousTrack, locale: 'zh' | 'en'): string {
  return locale === 'zh' ? TRACK_META[track].zh : TRACK_META[track].en
}

/** Split sets into dual columns for desk / review. */
export function partitionByTrack<T extends { track?: NervousTrack | null }>(
  items: T[],
  resolve: (item: T) => NervousTrack,
): { motor: T[]; ans: T[] } {
  const motor: T[] = []
  const ans: T[] = []
  for (const item of items) {
    ;(resolve(item) === 'ans' ? ans : motor).push(item)
  }
  return { motor, ans }
}

export function defaultDualGoals(locale: 'zh' | 'en'): DualDayGoals {
  return locale === 'zh'
    ? {
        motor: '蹼频匀 · 转身不甩',
        ans: '肩先沉 · 冲动来了先打招呼',
      }
    : {
        motor: 'Even fin rhythm · clean turns',
        ans: 'Shoulders soft · greet the urge',
      }
}

export function defaultDualLog(): DualLogSnapshot {
  return { rpe: 5, calm: 3, motorNote: '', ansNote: '' }
}
