import type { AbilityPointKind, NervousTrack } from './types'
import { inferTrack } from './nervousTrack'

export type AbilityPoint = {
  id: string
  kind: AbilityPointKind
  title: string
  detail: string
  modality: string
  location: 'land' | 'water'
  target: string
  safety: string
  duration: string
  /** 技巧点≈motor; 考核点 may be motor or ans (state criteria) */
  track: NervousTrack
  /** Optional second criterion for assess cards that split skill vs state */
  state_criterion?: string
}

export type TemplateCard = AbilityPoint & { abilityPointId: string }

export type LessonTemplate = {
  id: string
  title: string
  blurb: string
  createdAt: number
  path: string
  cards: TemplateCard[]
}

export const SEED_ABILITY_POINTS: AbilityPoint[] = [
  {
    id: 'ap-skill-eq',
    kind: 'skill',
    title: '均衡：主动开放',
    detail: '下潜前三口：舌根轻贴 · 耳压随深度微调，不开蛮力。',
    modality: 'EQ',
    location: 'water',
    target: '技巧点 · 12–18m 区',
    safety: '刺痛即停升',
    duration: '8–10 次',
    track: 'motor',
  },
  {
    id: 'ap-skill-glide',
    kind: 'skill',
    title: '滑行段放松',
    detail: '踢腿后收髋，肩沉水；数三次呼吸节奏再启动下一踢。',
    modality: 'DYN',
    location: 'water',
    target: '技巧点 · 滑行占比 ↑',
    safety: '池深 / 折返规则',
    duration: '4–6 趟',
    track: 'motor',
  },
  {
    id: 'ap-skill-breathe',
    kind: 'skill',
    title: '水面准备呼吸',
    detail: '肩落 · 腹起伏可见；不追求「吸满」。',
    modality: 'warmup',
    location: 'land',
    target: '技巧点 · 放松入水',
    safety: '头晕即坐起',
    duration: '3–5 min',
    track: 'ans',
  },
  {
    id: 'ap-skill-fin',
    kind: 'skill',
    title: '蹼频与踝柔',
    detail: '膝微屈，发力在髋；避免膝过伸甩蹼。',
    modality: 'DYN',
    location: 'water',
    target: '技巧点 · 匀速蹼',
    safety: '踝不适即换蹼或停',
    duration: '3 趟',
    track: 'motor',
  },
  {
    id: 'ap-assess-sta',
    kind: 'assess',
    title: 'STA 对照带',
    detail: '静水静态：记录放弃原因（膈肌 / 心理 / 体位）。',
    modality: 'STA',
    location: 'land',
    target: '考核点 · 朝向认证带',
    safety: '安全员全程 · 禁止独自',
    duration: '1 主组',
    track: 'ans',
    state_criterion: '冲动来时肩仍松 · 放弃原因可复述',
  },
  {
    id: 'ap-assess-dyn',
    kind: 'assess',
    title: 'DYN 距离闸门',
    detail: '一次计距：达标 / 未达标都写感觉一句。',
    modality: 'DYN',
    location: 'water',
    target: '考核点 · 距离门槛',
    safety: '折返不憋冲',
    duration: '1 次',
    track: 'motor',
    state_criterion: '出水后十五秒口述冷静度',
  },
  {
    id: 'ap-assess-cwt',
    kind: 'assess',
    title: 'CWTB 深度闸门',
    detail: '渐进深度：本课上限内做一次「干净」下潜。',
    modality: 'CWT',
    location: 'water',
    target: '考核点 · ≤ 课次上限',
    safety: '线 / 伙伴 / 离水约定',
    duration: '1 主潜',
    track: 'motor',
    state_criterion: '深度区仍保持慢呼气感',
  },
  {
    id: 'ap-assess-exit',
    kind: 'assess',
    title: '离水状态口述',
    detail: '上岸后 30 秒内口述：气 · 耳 · 腿 · 情绪四项。',
    modality: 'cooldown',
    location: 'land',
    target: '考核点 · 复盘完整度',
    safety: '仍晕则延长水面',
    duration: '2 min',
    track: 'ans',
  },
]

export const SEED_TEMPLATE_CARD_IDS = [
  'ap-skill-breathe',
  'ap-skill-eq',
  'ap-skill-glide',
  'ap-assess-cwt',
  'ap-assess-exit',
] as const

export function kindLabel(kind: string): string {
  return kind === 'skill' ? '技巧点' : '考核点'
}

export function findSeedAbility(id: string): AbilityPoint | undefined {
  return SEED_ABILITY_POINTS.find((p) => p.id === id)
}

export function cardFromAbility(ap: AbilityPoint): TemplateCard {
  return { ...ap, abilityPointId: ap.id }
}

export function abilityTrack(ap: AbilityPoint): NervousTrack {
  return ap.track || inferTrack(ap)
}
