import type { AbilityPoint } from './abilityPoints'
import { SEED_ABILITY_POINTS } from './abilityPoints'
import type { FoSession, NervousTrack } from './types'

export type AbilityProgress = {
  abilityId: string
  uses: number
  doneUses: number
  sessionCount: number
  /** Soft 0–5 level from cumulative set appearances */
  level: number
  lastDate: string | null
}

export type PortraitFieldKey =
  | 'external_goal'
  | 'target_behavior'
  | 'strength'
  | 'weakness'
  | 'fear'
  | 'false_belief'
  | 'bad_strategy'

export const PORTRAIT_FIELDS: PortraitFieldKey[] = [
  'external_goal',
  'target_behavior',
  'strength',
  'weakness',
  'fear',
  'false_belief',
  'bad_strategy',
]

/** Soft level curve: 0 unused → 5 heavy practice. */
export function levelFromUses(uses: number): number {
  if (uses <= 0) return 0
  if (uses === 1) return 1
  if (uses <= 3) return 2
  if (uses <= 6) return 3
  if (uses <= 10) return 4
  return 5
}

export function progressForAbilities(
  abilities: AbilityPoint[],
  sessions: FoSession[],
): Map<string, AbilityProgress> {
  const map = new Map<string, AbilityProgress>()
  for (const ap of abilities) {
    map.set(ap.id, {
      abilityId: ap.id,
      uses: 0,
      doneUses: 0,
      sessionCount: 0,
      level: 0,
      lastDate: null,
    })
  }

  for (const session of sessions) {
    const seen = new Set<string>()
    for (const set of session.sets || []) {
      const id = set.ability_point_id
      if (!id) continue
      let row = map.get(id)
      if (!row) {
        row = {
          abilityId: id,
          uses: 0,
          doneUses: 0,
          sessionCount: 0,
          level: 0,
          lastDate: null,
        }
        map.set(id, row)
      }
      row.uses += 1
      if (session.status === 'done') row.doneUses += 1
      if (!seen.has(id)) {
        seen.add(id)
        row.sessionCount += 1
      }
      if (!row.lastDate || session.date > row.lastDate) {
        row.lastDate = session.date
      }
    }
  }

  for (const row of map.values()) {
    row.level = levelFromUses(row.uses)
  }
  return map
}

export function resolveAbilityLibrary(
  loaded: AbilityPoint[],
): AbilityPoint[] {
  if (loaded.length) return loaded
  return SEED_ABILITY_POINTS.map((a) => ({ ...a }))
}

export function partitionAbilities(abilities: AbilityPoint[]): {
  skillMotor: AbilityPoint[]
  skillAns: AbilityPoint[]
  assessMotor: AbilityPoint[]
  assessAns: AbilityPoint[]
} {
  const skillMotor: AbilityPoint[] = []
  const skillAns: AbilityPoint[] = []
  const assessMotor: AbilityPoint[] = []
  const assessAns: AbilityPoint[] = []
  for (const ap of abilities) {
    const track: NervousTrack = ap.track || 'motor'
    if (ap.kind === 'skill') {
      if (track === 'ans') skillAns.push(ap)
      else skillMotor.push(ap)
    } else if (track === 'ans') assessAns.push(ap)
    else assessMotor.push(ap)
  }
  return { skillMotor, skillAns, assessMotor, assessAns }
}

export function averageLevel(progress: Map<string, AbilityProgress>): number {
  if (!progress.size) return 0
  let sum = 0
  for (const p of progress.values()) sum += p.level
  return Math.round((sum / progress.size) * 10) / 10
}
