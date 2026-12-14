/**
 * 图表配色令牌。
 *
 * 单独一个文件，是因为不只一处画图：view.ts 里的折线图要用，
 * 轨道环（planetRoom.ts 的 RING_STROKE）也得跟它对得上，散着写迟早漂。
 *
 * ⚠ Chart.js 画在 canvas 上，canvas 不解析 CSS 变量 —— 颜色得先从计算样式里
 * 取出真值（跟 feelingPoolField.ts 一个路子）。所以这里给的是函数，不是常量。
 * 主题一换（深色走 Dune 夜间），图上的颜色自动跟着换，不用再改代码。
 */

/** 取一个 CSS 变量的真值；取不到就用兜底色。 */
function cssVar(style: CSSStyleDeclaration, name: string, fallback: string): string {
  return style.getPropertyValue(name).trim() || fallback
}

/**
 * 给一个颜色加透明度（认 #rgb / #rrggbb / rgb()）。
 * canvas 只认 rgba()，不认 color-mix()，也不认裸 hex。
 */
function withAlpha(color: string, alpha: number, fallback: string): string {
  const hex = color.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1]
    const r = parseInt(h.slice(0, 2), 16)
    const g = parseInt(h.slice(2, 4), 16)
    const b = parseInt(h.slice(4, 6), 16)
    return `rgba(${r}, ${g}, ${b}, ${alpha})`
  }
  const rgb = color.trim().match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i)
  if (rgb) return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${alpha})`
  return fallback
}

export type FoChartTokens = {
  paper: string
  ink: string
  muted: string
  accent: string
  area: string
  grid: string
  border: string
}

/**
 * 按当前主题取图表颜色。
 *
 * root 要是已经挂到页面上的元素 —— 计算样式要从那儿取，
 * 拿不到真实令牌时回落到日间那套暖调。
 */
export function foChartTokens(root: HTMLElement): FoChartTokens {
  const style = getComputedStyle(root)
  const paper = cssVar(style, '--fo-paper', '#dbc7ab')
  const ink = cssVar(style, '--fo-ink', '#433721')
  const accent = cssVar(style, '--fo-accent', '#7a2e16')
  return {
    paper,
    ink,
    muted: cssVar(style, '--fo-muted', '#2c455f'),
    accent,
    area: withAlpha(accent, 0.14, 'rgba(154, 73, 49, 0.14)'),
    grid: withAlpha(ink, 0.12, 'rgba(67, 55, 33, 0.12)'),
    border: withAlpha(ink, 0.18, 'rgba(67, 55, 33, 0.18)'),
  }
}
