import type { AbilityPoint } from './abilityPoints'
import type { AbilityProgress } from './abilityPortrait'
import type { NervousTrack } from './types'

/** Pedagogical / skill-chain relations among ability points. */
export type AbilityEdgeKind = 'supports' | 'unlocks' | 'gates'

export type AbilityEdgeDef = {
  from: string
  to: string
  kind: AbilityEdgeKind
}

/** Seed curriculum graph — warm-up → skill → gate → debrief. */
export const SEED_ABILITY_EDGES: AbilityEdgeDef[] = [
  { from: 'ap-skill-breathe', to: 'ap-skill-eq', kind: 'supports' },
  { from: 'ap-skill-breathe', to: 'ap-assess-sta', kind: 'supports' },
  { from: 'ap-skill-eq', to: 'ap-assess-cwt', kind: 'unlocks' },
  { from: 'ap-skill-fin', to: 'ap-skill-glide', kind: 'supports' },
  { from: 'ap-skill-fin', to: 'ap-assess-dyn', kind: 'unlocks' },
  { from: 'ap-skill-glide', to: 'ap-assess-dyn', kind: 'supports' },
  { from: 'ap-skill-breathe', to: 'ap-assess-exit', kind: 'supports' },
  { from: 'ap-assess-sta', to: 'ap-assess-exit', kind: 'gates' },
  { from: 'ap-assess-cwt', to: 'ap-assess-exit', kind: 'gates' },
  { from: 'ap-assess-dyn', to: 'ap-assess-exit', kind: 'gates' },
  { from: 'ap-skill-eq', to: 'ap-skill-glide', kind: 'supports' },
]

export type GraphNode = {
  id: string
  title: string
  short: string
  kind: 'skill' | 'assess'
  track: NervousTrack
  level: number
  attained: boolean
  x: number
  y: number
  r: number
}

export type GraphEdge = {
  from: string
  to: string
  kind: AbilityEdgeKind
  active: boolean
}

export type AbilityGraph = {
  nodes: GraphNode[]
  edges: GraphEdge[]
  width: number
  height: number
  attainedCount: number
  activeEdgeCount: number
}

function shortTitle(title: string): string {
  const t = title.replace(/^均衡：/, '').trim()
  return t.length > 6 ? t.slice(0, 6) : t
}

/** Layered warm-paper layout: skills top, assess bottom; motor left, ans right. */
export function buildAbilityGraph(
  abilities: AbilityPoint[],
  progress: Map<string, AbilityProgress>,
  edgeDefs: AbilityEdgeDef[] = SEED_ABILITY_EDGES,
): AbilityGraph {
  const byId = new Map(abilities.map((a) => [a.id, a]))
  const width = 640
  const height = 360
  const padX = 70
  const padY = 56

  const skillMotor = abilities.filter(
    (a) => a.kind === 'skill' && (a.track || 'motor') === 'motor',
  )
  const skillAns = abilities.filter(
    (a) => a.kind === 'skill' && a.track === 'ans',
  )
  const assessMotor = abilities.filter(
    (a) => a.kind === 'assess' && (a.track || 'motor') === 'motor',
  )
  const assessAns = abilities.filter(
    (a) => a.kind === 'assess' && a.track === 'ans',
  )

  const placeRow = (
    list: AbilityPoint[],
    y: number,
    x0: number,
    x1: number,
  ): GraphNode[] => {
    if (!list.length) return []
    const span = x1 - x0
    return list.map((ap, i) => {
      const level = progress.get(ap.id)?.level ?? 0
      const attained = level > 0
      const t = list.length === 1 ? 0.5 : i / (list.length - 1)
      const x = x0 + span * t
      const r = 16 + level * 2.2
      return {
        id: ap.id,
        title: ap.title,
        short: shortTitle(ap.title),
        kind: ap.kind,
        track: ap.track || 'motor',
        level,
        attained,
        x,
        y,
        r,
      }
    })
  }

  const mid = width / 2
  const nodes: GraphNode[] = [
    ...placeRow(skillMotor, padY + 24, padX, mid - 36),
    ...placeRow(skillAns, padY + 24, mid + 36, width - padX),
    ...placeRow(assessMotor, height - padY - 24, padX, mid - 36),
    ...placeRow(assessAns, height - padY - 24, mid + 36, width - padX),
  ]

  /* Orphans (custom abilities) — sprinkle center band */
  const placed = new Set(nodes.map((n) => n.id))
  const orphans = abilities.filter((a) => !placed.has(a.id))
  if (orphans.length) {
    nodes.push(
      ...placeRow(orphans, height / 2, padX + 40, width - padX - 40),
    )
  }

  const nodeLevel = new Map(nodes.map((n) => [n.id, n.level]))
  const edges: GraphEdge[] = []
  for (const e of edgeDefs) {
    if (!byId.has(e.from) || !byId.has(e.to)) continue
    if (!nodeLevel.has(e.from) || !nodeLevel.has(e.to)) continue
    const lf = nodeLevel.get(e.from) || 0
    const lt = nodeLevel.get(e.to) || 0
    edges.push({
      from: e.from,
      to: e.to,
      kind: e.kind,
      active: lf > 0 && lt > 0,
    })
  }

  /* Same-session co-practice soft edges (data-driven) */
  // Handled by caller via extraEdgeDefs if needed — keep seed graph focused.

  return {
    nodes,
    edges,
    width,
    height,
    attainedCount: nodes.filter((n) => n.attained).length,
    activeEdgeCount: edges.filter((e) => e.active).length,
  }
}

/** Also link abilities that co-occur on the same session card set. */
export function coOccurrenceEdges(
  sessions: { sets: { ability_point_id?: string }[] }[],
  minTogether = 1,
): AbilityEdgeDef[] {
  const pair = new Map<string, number>()
  for (const s of sessions) {
    const ids = [
      ...new Set(
        (s.sets || [])
          .map((c) => c.ability_point_id)
          .filter((id): id is string => !!id),
      ),
    ].sort()
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const key = `${ids[i]}|${ids[j]}`
        pair.set(key, (pair.get(key) || 0) + 1)
      }
    }
  }
  const out: AbilityEdgeDef[] = []
  for (const [key, n] of pair) {
    if (n < minTogether) continue
    const [from, to] = key.split('|')
    out.push({ from, to, kind: 'supports' })
  }
  return out
}

export function mergeEdgeDefs(
  a: AbilityEdgeDef[],
  b: AbilityEdgeDef[],
): AbilityEdgeDef[] {
  const seen = new Set<string>()
  const out: AbilityEdgeDef[] = []
  for (const e of [...a, ...b]) {
    const k = `${e.from}>${e.to}:${e.kind}`
    const rev = `${e.to}>${e.from}:${e.kind}`
    if (seen.has(k) || seen.has(rev)) continue
    seen.add(k)
    out.push(e)
  }
  return out
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Pure SVG string — warm paper ink/accent, no external lib. World group is pan/zoom target. */
export function abilityGraphSvg(
  graph: AbilityGraph,
  labels: { motor: string; ans: string; lv: (n: number) => string },
): string {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const lines: string[] = []
  for (const e of graph.edges) {
    const a = byId.get(e.from)
    const b = byId.get(e.to)
    if (!a || !b) continue
    const cls = e.active
      ? `fo-ag-edge is-active is-${e.kind}`
      : `fo-ag-edge is-latent is-${e.kind}`
    lines.push(
      `<line class="${cls}" data-from="${esc(e.from)}" data-to="${esc(e.to)}" x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" />`,
    )
  }

  const nodes: string[] = []
  for (const n of graph.nodes) {
    const track = n.track === 'ans' ? 'ans' : 'motor'
    const fill = n.attained
      ? track === 'ans'
        ? 'var(--fo-accent, #7a2e16)'
        : 'var(--fo-track-accent, #154371)'
      : 'var(--fo-paper, #dbc7ab)'
    const stroke = track === 'ans' ? 'var(--fo-accent, #7a2e16)' : 'var(--fo-track-accent, #154371)'
    const opacity = n.attained ? 1 : 0.55
    const ring = n.attained
      ? `<circle class="fo-ag-ring" cx="${n.x}" cy="${n.y}" r="${(n.r + 5).toFixed(1)}" fill="none" stroke="${stroke}" stroke-opacity="0.35" stroke-width="1.2" />`
      : ''
    nodes.push(
      `<g class="fo-ag-node fo-track--${track}${n.attained ? ' is-attained' : ' is-latent'}" data-ability-id="${esc(n.id)}" data-x="${n.x}" data-y="${n.y}" data-r="${n.r}" opacity="${opacity}" style="cursor:grab">
        ${ring}
        <circle class="fo-ag-dot" cx="${n.x}" cy="${n.y}" r="${n.r}" fill="${fill}" stroke="${stroke}" stroke-width="1.4" />
        <text class="fo-ag-lv" x="${n.x}" y="${n.y + 4}" text-anchor="middle" fill="${n.attained ? 'var(--fo-paper, #dbc7ab)' : stroke}" font-size="10" font-weight="700">${esc(labels.lv(n.level))}</text>
        <text class="fo-ag-label" x="${n.x}" y="${n.y + n.r + 14}" text-anchor="middle" fill="var(--fo-ink, #433721)" font-size="11" font-weight="650">${esc(n.short)}</text>
      </g>`,
    )
  }

  return `<svg class="fo-ability-graph-svg" viewBox="0 0 ${graph.width} ${graph.height}" role="img" aria-label="ability graph" xmlns="http://www.w3.org/2000/svg" data-fo-graph-w="${graph.width}" data-fo-graph-h="${graph.height}">
    <rect class="fo-ag-hit" x="-4000" y="-4000" width="8000" height="8000" fill="var(--fo-paper, #dbc7ab)" />
    <g class="fo-ag-world" transform="translate(0,0) scale(1)">
      <text x="${graph.width / 4}" y="22" text-anchor="middle" class="fo-ag-axis" fill="var(--fo-muted, #2c455f)" font-size="10" font-weight="700" letter-spacing="0.08em">${esc(labels.motor)}</text>
      <text x="${(graph.width * 3) / 4}" y="22" text-anchor="middle" class="fo-ag-axis" fill="var(--fo-muted, #2c455f)" font-size="10" font-weight="700" letter-spacing="0.08em">${esc(labels.ans)}</text>
      <line class="fo-ag-divider" x1="${graph.width / 2}" y1="32" x2="${graph.width / 2}" y2="${graph.height - 20}" stroke="var(--fo-ink-12, rgba(28,36,32,0.12))" stroke-dasharray="3 4" />
      <g class="fo-ag-edges">${lines.join('')}</g>
      <g class="fo-ag-nodes">${nodes.join('')}</g>
    </g>
  </svg>`
}
