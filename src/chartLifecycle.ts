/**
 * 图表实例的收尾。
 *
 * 为什么需要：Chart.js 的实例自己持有 ResizeObserver 和动画帧。重新渲染时
 * `contentEl.empty()` 把画布从 DOM 上摘掉了，但**实例还活着** —— 反复进出
 * 星球台 / 潜次日志页，实例会一个个攒起来（内存涨、还可能对着已摘掉的画布报错）。
 *
 * 约定：图表容器带 `data-fo-chart`，实例挂在容器的 `__foChart` 上。
 * 清空前先 destroy 一遍，容器和实例一起走。
 */
export type FoChartHost = HTMLElement & {
  __foChart?: { destroy?: () => void }
}

/** 把这一段里的图表实例都销毁（清空 DOM 之前调）。 */
export function destroyChartsIn(root: ParentNode): void {
  const hosts = root.querySelectorAll<HTMLElement>('[data-fo-chart]')
  hosts.forEach((host) => {
    const chart = (host as FoChartHost).__foChart
    chart?.destroy?.()
    delete (host as FoChartHost).__foChart
  })
}
