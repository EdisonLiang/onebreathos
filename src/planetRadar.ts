/**
 * 星球台那张「水灵的图」—— 三条轨道弧 + 水灵核心 + 外圈导线。
 *
 * 文件名是历史遗留：这里一开始放的是 Chart.js 雷达图（用户要的是下面这张图，
 * 那版已经撤掉）。真正让这张图消失的 bug 不在这里，在 src/svg.ts：
 * XML 解析器不补 SVG 命名空间，整块图形会不画。
 *
 * 单独成模块是为了能直接测它：轨道弧还在不在、核心圆还在不在，
 * 一行断言，不用开 Obsidian 看。
 */
import { RING_STROKE, type OrbitRing } from './planetRoom'

/** 轨道半径：三条同心弧，从外到内 */
export function planetRingRadius(i: number): number {
  return 118 - i * 28
}

/**
 * 把「进度」变成 dasharray：圆周里画出来的那一段。
 * progress = 0.55 → 画 55% 的周长，从 12 点方向顺时针。
 */
export function planetRingDash(i: number, progress: number): string {
  const c = 2 * Math.PI * planetRingRadius(i)
  const dash = c * progress
  return `${dash} ${c - dash}`
}

/** 三条轨道弧的 SVG 片段 */
export function planetRingsSvg(rings: OrbitRing[]): string {
  let out = ''
  rings.forEach((ring, i) => {
    out += `<circle cx="160" cy="160" r="${planetRingRadius(i)}" fill="none" stroke="${RING_STROKE[ring.tone]}" stroke-width="${i === 2 ? 1.6 : 1.2}" stroke-dasharray="${planetRingDash(i, ring.progress)}" transform="rotate(-90 160 160)" opacity="0.85"/>`
  })
  return out
}

/** 整张星球台的 SVG 字符串（交给 parseSvg 插进 DOM） */
export function planetStageSvg(rings: OrbitRing[]): string {
  return `
      <svg class="fo-planet-svg" viewBox="0 0 320 320" role="img" aria-label="三圈轨道：下水、专注、水灵">
        <circle cx="160" cy="160" r="148" class="fo-planet-orbit-guide" fill="none" stroke="var(--fo-ink-12, rgba(28,36,32,0.12))" stroke-width="1"/>
        ${planetRingsSvg(rings)}
        <circle cx="160" cy="160" r="42" class="fo-planet-core" fill="var(--fo-paper, #dbc7ab)" stroke="var(--fo-ink, #433721)" stroke-width="1.2"/>
        <text x="160" y="156" text-anchor="middle" class="fo-planet-core-label" fill="var(--fo-ink, #433721)" font-size="18" font-weight="700">水</text>
        <text x="160" y="176" text-anchor="middle" class="fo-planet-core-sub" fill="var(--fo-muted, #2c455f)" font-size="14">灵</text>
      </svg>`
}
