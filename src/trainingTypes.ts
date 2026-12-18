import { t } from './i18n'
import { TRAINING_TYPES, type FoSession, type FoSetCard, type TrainingType } from './types'

/**
 * 训练类型的计划细节 —— 陆地 / 泳池 / 深度三套表单。
 *
 * 这三种训练不是同一件事换皮：场地、计时、组次单位、安全门都不一样，
 * 所以每种类型只问自己该问的问题。
 * - 陆地：场地 + 组数 + 每组时长 + 组间休息（挂计时器）
 * - 泳池：池长 + 池深
 * - 深度：目标深度 + 深度上限（上限是课次自己的天花板，目标深度不许越过它）
 */

/** 计划细节字段键 —— 课次 frontmatter 里的 `plan_*`，外加深度上限 `max_depth` */
export type PlanFieldKey =
  | 'plan_venue'
  | 'plan_rounds'
  | 'plan_work_sec'
  | 'plan_rest_sec'
  | 'plan_pool_length_m'
  | 'plan_pool_depth_m'
  | 'plan_laps'
  | 'plan_target_depth_m'
  | 'plan_dives'
  | 'max_depth'

/** 每种训练类型要设哪些计划细节（顺序即表单顺序） */
export const TRAINING_PLAN_FIELDS: Record<TrainingType, PlanFieldKey[]> = {
  land: ['plan_venue', 'plan_rounds', 'plan_work_sec', 'plan_rest_sec'],
  pool: ['plan_pool_length_m', 'plan_pool_depth_m'],
  deep: ['plan_target_depth_m', 'max_depth'],
}

/** 全部计划字段键 */
export const PLAN_FIELD_KEYS: PlanFieldKey[] = [
  'plan_venue',
  'plan_rounds',
  'plan_work_sec',
  'plan_rest_sec',
  'plan_pool_length_m',
  'plan_pool_depth_m',
  'plan_laps',
  'plan_target_depth_m',
  'plan_dives',
  'max_depth',
]

/** 字段元信息 —— 标签 / 输入类型 / 单位 */
export const PLAN_FIELD_META: Record<
  PlanFieldKey,
  { labelKey: string; kind: 'text' | 'number'; unit?: string }
> = {
  plan_venue: { labelKey: 'training.venue', kind: 'text' },
  plan_rounds: { labelKey: 'training.rounds', kind: 'number' },
  plan_work_sec: { labelKey: 'training.workSec', kind: 'number' },
  plan_rest_sec: { labelKey: 'training.restSec', kind: 'number' },
  plan_pool_length_m: { labelKey: 'training.poolLength', kind: 'number' },
  plan_pool_depth_m: { labelKey: 'training.poolDepth', kind: 'number' },
  plan_laps: { labelKey: 'training.laps', kind: 'number' },
  plan_target_depth_m: { labelKey: 'training.targetDepth', kind: 'number' },
  plan_dives: { labelKey: 'training.dives', kind: 'number' },
  max_depth: { labelKey: 'training.maxDepth', kind: 'number' },
}

/** 训练类型标签 */
export function trainingTypeLabel(type: TrainingType): string {
  if (type === 'pool') return t('training.pool')
  if (type === 'deep') return t('training.deep')
  return t('training.land')
}

/** 训练类型中文标签 —— 写进 markdown 正文用（UI 走 i18n） */
export const TRAINING_TYPE_LABEL_ZH: Record<TrainingType, string> = {
  land: '陆地',
  pool: '泳池',
  deep: '深度',
}

/**
 * 计划细节 → 正文行（markdown 用；只列当前类型用得到的、也已经填了的）。
 *
 * 按类型过滤很重要 —— 陆地那次的「组数 / 每组时长」不该跟着泳池那次的
 * 计划摘要一起出现在笔记里。
 */
export function planSummaryLines(session: {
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
  max_depth?: number
}): string[] {
  const type =
    session.training_type && TRAINING_TYPES.includes(session.training_type)
      ? session.training_type
      : 'land'
  const fields = new Set<string>(TRAINING_PLAN_FIELDS[type])
  const out: string[] = []
  if (fields.has('plan_venue') && session.plan_venue)
    out.push(`场地 ${session.plan_venue}`)
  if (fields.has('plan_rounds') && session.plan_rounds != null)
    out.push(`组数 ${session.plan_rounds}`)
  if (fields.has('plan_work_sec') && session.plan_work_sec != null)
    out.push(`每组 ${session.plan_work_sec}s`)
  if (fields.has('plan_rest_sec') && session.plan_rest_sec != null)
    out.push(`组间休息 ${session.plan_rest_sec}s`)
  if (fields.has('plan_pool_length_m') && session.plan_pool_length_m != null)
    out.push(`池长 ${session.plan_pool_length_m}m`)
  if (fields.has('plan_pool_depth_m') && session.plan_pool_depth_m != null)
    out.push(`池深 ${session.plan_pool_depth_m}m`)
  if (fields.has('plan_laps') && session.plan_laps != null)
    out.push(`趟次 ${session.plan_laps}`)
  if (fields.has('plan_target_depth_m') && session.plan_target_depth_m != null)
    out.push(`目标深度 ${session.plan_target_depth_m}m`)
  if (fields.has('plan_dives') && session.plan_dives != null)
    out.push(`下潜 ${session.plan_dives} 次`)
  if (fields.has('max_depth') && session.max_depth != null)
    out.push(`深度上限 ${session.max_depth}m`)
  return out
}

/** 该类型是不是水中训练（泳池 / 深度）—— 水中组不挂陆地计时器 */
export function isWaterTraining(type: TrainingType): boolean {
  return type === 'pool' || type === 'deep'
}

/**
 * 课次的训练类型。
 *
 * 优先用显式存的 `training_type`；老课次（这个字段之前不存在）按组次场地
 * 推断 —— 有水中组按泳池算，其余算陆地。
 */
export function inferTrainingType(
  session:
    | { training_type?: TrainingType; sets?: FoSetCard[] }
    | null
    | undefined
): TrainingType {
  if (!session) return 'land'
  const explicit = session.training_type
  if (explicit && TRAINING_TYPES.includes(explicit)) return explicit
  const hasWater = (session.sets ?? []).some((s) => s.location === 'water')
  return hasWater ? 'pool' : 'land'
}

/** 组次的训练类型 —— 组次覆盖优先，否则跟课次 */
export function resolveSetType(
  session: FoSession | null | undefined,
  set: FoSetCard | null | undefined
): TrainingType {
  const own = set?.training_type
  if (own && TRAINING_TYPES.includes(own)) return own
  return inferTrainingType(session)
}

/**
 * 新课次的训练类型 —— 从课卡的组次推断。
 *
 * 有水中组就是泳池（水的部分），其余是陆地。深度训练要教练自己在训练台
 * 指明 —— 课卡本身不带深度信息，工具不替人决定深度。
 */
export function inferTemplateType(sets: FoSetCard[]): TrainingType {
  return sets.some((s) => s.location === 'water') ? 'pool' : 'land'
}

/**
 * 给每个组次定训练类型。
 *
 * 场地（陆地 / 水中）决定基调，课次类型决定水的那部分到底是什么：
 * 深度课次里的水中组就是深度训练，泳池课次里的水中组就是泳池训练，
 * 陆上热身组一律陆地。
 */
export function assignSetTypes(
  sets: FoSetCard[],
  sessionType: TrainingType,
): FoSetCard[] {
  return sets.map((s) => {
    const training_type: TrainingType =
      s.location === 'water'
        ? sessionType === 'land'
          ? 'pool'
          : sessionType
        : 'land'
    return { ...s, training_type }
  })
}

/**
 * 换训练类型时的默认计划值（只填该类型用得到的字段）。
 *
 * 深度类型不给默认目标深度 —— 深度不是能顺手填上的数字，必须由教练按
 * 学员认证深度和当次安全门自己定，工具不替人决定。
 */
export function defaultPlan(
  type: TrainingType
): Partial<Record<PlanFieldKey, string | number>> {
  if (type === 'pool' || type === 'deep') return {}
  return { plan_rounds: 4, plan_work_sec: 180, plan_rest_sec: 120 }
}

/**
 * 计划的安全提醒。
 *
 * 返回 null 表示没有需要提醒的事；有内容就是要在界面上显式写出来的话。
 */
export function planSafetyNote(
  type: TrainingType,
  plan: {
    plan_target_depth_m?: number
    max_depth?: number
  },
): string | null {
  if (type !== 'deep') return null
  const target = plan.plan_target_depth_m
  const ceiling = plan.max_depth
  if (target != null && ceiling != null && target > ceiling) {
    return `目标深度 ${target}m 超过课次深度上限 ${ceiling}m —— 请先调整上限再定目标。`
  }
  if (ceiling == null) {
    return '深度训练须有看护 · 不独潜 · 先设课次深度上限再定目标深度。'
  }
  return '深度训练须有看护 · 不独潜 · 不超过课次深度上限。'
}
