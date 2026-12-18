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

export type SkillSchool = 'AIDA' | 'Molchanovs'
export type SkillFamily = 'motor' | 'mental'

export type LevelSkillPoint = AbilityPoint & {
  school: SkillSchool
  /** 级别名，如 AIDA2、Wave 1 */
  level: string
  family: SkillFamily
}

const LEVEL_SKILL_ROWS: Array<{
  school: SkillSchool
  level: string
  family: SkillFamily
  id: string
  title: string
  detail: string
  location: 'land' | 'water'
}> = [
  // AIDA1 · 入门课写明的水中技术
  { school: 'AIDA', level: 'AIDA1', family: 'motor', id: 'aida1-hold', title: '屏气', detail: '入门课的屏气：脸浸水，到想呼吸就起身。', location: 'water' },
  { school: 'AIDA', level: 'AIDA1', family: 'motor', id: 'aida1-eq', title: '均衡', detail: '下潜时给耳和鼻窦补气，痛就停。', location: 'water' },
  { school: 'AIDA', level: 'AIDA1', family: 'motor', id: 'aida1-duck', title: '鸭式下潜', detail: '从水面折髋入水，开始下潜。', location: 'water' },
  { school: 'AIDA', level: 'AIDA1', family: 'motor', id: 'aida1-swim', title: '水下游进', detail: '屏气后在水下把身体拉直往前游。', location: 'water' },
  { school: 'AIDA', level: 'AIDA1', family: 'motor', id: 'aida1-rescue', title: '救护', detail: '同伴不适时把人托到水面并看住。', location: 'water' },
  // AIDA2
  { school: 'AIDA', level: 'AIDA2', family: 'motor', id: 'aida2-dyn', title: '双蹼动态', detail: '泳池双蹼动态：身体拉直，踢腿不断节奏。', location: 'water' },
  { school: 'AIDA', level: 'AIDA2', family: 'motor', id: 'aida2-eq', title: '深度均衡', detail: '深度课的均衡：下潜全程给耳补气。', location: 'water' },
  { school: 'AIDA', level: 'AIDA2', family: 'motor', id: 'aida2-duck', title: '鸭式下潜', detail: '从水面干净入水，再接垂直下潜。', location: 'water' },
  { school: 'AIDA', level: 'AIDA2', family: 'motor', id: 'aida2-fin', title: '垂直双蹼', detail: '沿绳垂直打双蹼，头领身体，不甩膝。', location: 'water' },
  { school: 'AIDA', level: 'AIDA2', family: 'motor', id: 'aida2-buoy', title: '浮力控制', detail: '配重让自己在目标深度附近能停、能升。', location: 'water' },
  { school: 'AIDA', level: 'AIDA2', family: 'motor', id: 'aida2-buddy', title: '结伴', detail: '开放水域结伴下潜，视线不离开同伴。', location: 'water' },
  { school: 'AIDA', level: 'AIDA2', family: 'motor', id: 'aida2-rescue', title: '救护', detail: '从浅深度把失去动作控制的同伴带到水面。', location: 'water' },
  { school: 'AIDA', level: 'AIDA2', family: 'mental', id: 'aida2-relax', title: '放松', detail: '泳池课的放松：屏气前把肩和脸松开。', location: 'land' },
  { school: 'AIDA', level: 'AIDA2', family: 'mental', id: 'aida2-breath', title: '呼吸循环', detail: '准备呼吸、屏气、恢复呼吸，三段分开做。', location: 'land' },
  // AIDA3
  { school: 'AIDA', level: 'AIDA3', family: 'motor', id: 'aida3-frenzel', title: 'Frenzel 均衡', detail: '用舌根和软腭做 Frenzel，比捏鼻吞气更深。', location: 'water' },
  { school: 'AIDA', level: 'AIDA3', family: 'motor', id: 'aida3-line', title: '流线', detail: '头、臂、髋成一条线，减少下潜阻力。', location: 'water' },
  { school: 'AIDA', level: 'AIDA3', family: 'motor', id: 'aida3-fall', title: '自由落体', detail: '过中性浮力后收腿，让重力带下去。', location: 'water' },
  { school: 'AIDA', level: 'AIDA3', family: 'motor', id: 'aida3-neutral', title: '中性浮力', detail: '在泳池把配重调到能悬住，再练踢腿。', location: 'water' },
  { school: 'AIDA', level: 'AIDA3', family: 'motor', id: 'aida3-buddy', title: '结伴', detail: '更深的结伴：下潜、停留、一起上升。', location: 'water' },
  { school: 'AIDA', level: 'AIDA3', family: 'motor', id: 'aida3-rescue', title: '深度救护', detail: '从深度带回同伴，出水后拖带。', location: 'water' },
  { school: 'AIDA', level: 'AIDA3', family: 'motor', id: 'aida3-cramp', title: '抽筋自救', detail: '腿抽筋时自己处理并安全上升。', location: 'water' },
  { school: 'AIDA', level: 'AIDA3', family: 'motor', id: 'aida3-mask', title: '面镜进水自救', detail: '面镜进水后保持气道，完成上升。', location: 'water' },
  // AIDA4
  { school: 'AIDA', level: 'AIDA4', family: 'motor', id: 'aida4-mouthfill', title: '口充气均衡', detail: '在恒重双蹼和自由潜降里用口充气补气。', location: 'water' },
  { school: 'AIDA', level: 'AIDA4', family: 'motor', id: 'aida4-frc', title: '残气量下潜', detail: '以功能残气量下潜，模拟更深的胸腔压力。', location: 'water' },
  { school: 'AIDA', level: 'AIDA4', family: 'motor', id: 'aida4-fim', title: '自由潜降', detail: '沿绳拉下降、再拉上升，和双蹼分开练。', location: 'water' },
  { school: 'AIDA', level: 'AIDA4', family: 'motor', id: 'aida4-pack', title: '打包与反向打包', detail: '在肺活量以内做打包和反向打包。', location: 'land' },
  { school: 'AIDA', level: 'AIDA4', family: 'motor', id: 'aida4-bo', title: '黑视救护', detail: '从深度带回黑视同伴，出水后拖带并看护。', location: 'water' },
  { school: 'AIDA', level: 'AIDA4', family: 'motor', id: 'aida4-mask', title: '面镜进水自救', detail: '更深的面镜进水自救，气道始终不断。', location: 'water' },
  { school: 'AIDA', level: 'AIDA4', family: 'motor', id: 'aida4-cramp', title: '抽筋自救', detail: '抽筋模拟里自己处理并完成上升。', location: 'water' },
  // Molchanovs Wave 1
  { school: 'Molchanovs', level: 'Wave 1', family: 'motor', id: 'w1-dyn', title: '双蹼动态', detail: '泳池双蹼把身体放平，踢腿效率优先。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 1', family: 'motor', id: 'w1-dnf', title: '无蹼游进', detail: '不用蹼做水平距离，先把手臂和滑行对齐。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 1', family: 'motor', id: 'w1-duck', title: '鸭式下潜', detail: '从水面高效入水，再开始下潜。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 1', family: 'motor', id: 'w1-eq', title: '耳压均衡', detail: '开放水域下潜时给耳朵均衡。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 1', family: 'motor', id: 'w1-fim', title: '拉绳下潜', detail: '沿绳下拉、上拉，和双蹼恒重分开练。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 1', family: 'motor', id: 'w1-buddy', title: '结伴', detail: '开放水域双蹼结伴，深度留在课程范围内。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 1', family: 'motor', id: 'w1-rescue', title: '黑视救护', detail: '水面静态、水平动态，以及深度黑视的救护。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 1', family: 'mental', id: 'w1-relax', title: '放松', detail: '用放松把屏气和动作做长，而不是加力。', location: 'land' },
  { school: 'Molchanovs', level: 'Wave 1', family: 'mental', id: 'w1-visual', title: '下潜想象', detail: '入水前把这一潜从头到尾在心里走一遍。', location: 'land' },
  // Wave 2
  { school: 'Molchanovs', level: 'Wave 2', family: 'motor', id: 'w2-frenzel', title: 'Frenzel 均衡', detail: '把 Frenzel 做稳，并配合同步练习。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 2', family: 'motor', id: 'w2-reverse', title: '反向打包', detail: '反向打包，用来改善更深的补气。', location: 'land' },
  { school: 'Molchanovs', level: 'Wave 2', family: 'motor', id: 'w2-fall', title: '自由落体', detail: '在双蹼恒重和自由潜降里把自由落体用上。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 2', family: 'motor', id: 'w2-dnf', title: '无蹼技术', detail: '无蹼的同步和滑行段再收一次。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 2', family: 'motor', id: 'w2-mono', title: '单蹼海豚踢', detail: '单蹼入门：髋发力的海豚踢。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 2', family: 'motor', id: 'w2-rescue', title: '深度救护', detail: '更深的结伴、救护，以及安全绳的使用。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 2', family: 'mental', id: 'w2-mind', title: '正念', detail: '静、动、深三种课里都用正念，而不是硬扛。', location: 'land' },
  { school: 'Molchanovs', level: 'Wave 2', family: 'mental', id: 'w2-relax', title: '放松精调', detail: '把放松从“松开”收到能在动作里保持。', location: 'land' },
  // Wave 3
  { school: 'Molchanovs', level: 'Wave 3', family: 'motor', id: 'w3-mouth', title: '口充气均衡', detail: '干式打包、反向打包，再接到口充气均衡。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 3', family: 'motor', id: 'w3-frc', title: '残气量下潜', detail: '用功能残气量下潜，适应更深的胸腔压力。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 3', family: 'motor', id: 'w3-buddy', title: '深度结伴', detail: '从更深的位置给同伴做结伴。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 3', family: 'motor', id: 'w3-rescue', title: '深度救护', detail: '更深的救护，出水后接着拖带。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 3', family: 'mental', id: 'w3-deconc', title: '注意分散', detail: '下潜前把注意散开，不盯住单一点。', location: 'land' },
  // Wave 4
  { school: 'Molchanovs', level: 'Wave 4', family: 'motor', id: 'w4-charge', title: '口充气管理', detail: '在较浅处充好口充气，再管到更深。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 4', family: 'motor', id: 'w4-turn', title: '比赛转身', detail: '深度项目里的转身，按比赛动作来做。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 4', family: 'motor', id: 'w4-tune', title: '极限技术调整', detail: '泳池和深度的最大尝试，各自改技术而不是加狠。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 4', family: 'motor', id: 'w4-rescue', title: '黑视救护', detail: '从更深带回黑视同伴，拖带并做恢复呼吸。', location: 'water' },
  { school: 'Molchanovs', level: 'Wave 4', family: 'motor', id: 'w4-pack', title: '肺打包', detail: '把肺打包做有效，并知道何时不做。', location: 'land' },
  { school: 'Molchanovs', level: 'Wave 4', family: 'mental', id: 'w4-prep', title: '赛前准备', detail: '比赛前把心理和身体准备分开做完。', location: 'land' },
  { school: 'Molchanovs', level: 'Wave 4', family: 'mental', id: 'w4-recover', title: '极限后恢复', detail: '最大一次之后做恢复，而不是立刻再来。', location: 'land' },
]

export const LEVEL_SKILL_POINTS: LevelSkillPoint[] = LEVEL_SKILL_ROWS.map((row) => ({
  id: `ap-${row.id}`,
  kind: 'skill',
  title: row.title,
  detail: row.detail,
  modality: row.level,
  location: row.location,
  target: row.family === 'motor' ? '运动技巧' : '心理技术',
  safety: '',
  duration: '',
  track: row.family === 'motor' ? 'motor' : 'ans',
  school: row.school,
  level: row.level,
  family: row.family,
}))

export function skillFamilyLabel(family: SkillFamily): string {
  return family === 'motor' ? '运动技巧' : '心理技术'
}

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
