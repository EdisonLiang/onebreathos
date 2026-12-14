/**
 * 图表配色令牌。
 *
 * 单独一个文件，是因为不只一处画图：view.ts 里的折线图、planetRadar.ts 里的
 * 雷达图要用同一套颜色 —— 雷达图的系列色还得跟星球台的轨道环（RING_STROKE）
 * 对得上，散着写迟早漂。
 *
 * 值跟 styles.css 里那套暖调一致：纸 #f7f4ee、墨 #1c2420、灰 #5c6b64。
 */
export const FO_CHART = {
  paper: '#f7f4ee',
  ink: '#1c2420',
  muted: '#5c6b64',
  accent: '#c0392b',
  area: 'rgba(192, 57, 43, 0.14)',
  grid: 'rgba(28, 36, 32, 0.12)',
  border: 'rgba(28, 36, 32, 0.18)',
}
