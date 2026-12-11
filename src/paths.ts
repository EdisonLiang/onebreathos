export const FOLDERS = {
  projects: '10-项目',
  abilityRoot: '20-能力点',
  skill: '20-能力点/技巧点',
  assess: '20-能力点/考核点',
  templates: '30-课卡模版',
  feelings: '40-感觉池',
  resources: '60-资源',
  /** DiveBuddy wiki/dict MCP cache (menus · nodes · bodies) */
  dictCache: '60-资源/词典缓存',
  /** Local reading shelf (overview 本地书架) */
  bookshelf: '65-书架',
  /** Training notebook (一息笔记本 port under 周期工具) */
  notebook: '66-笔记本',
  generated: '70-课卡生成',
  /** Port of 旧版写作产品的 02-复盘 → training reviews */
  reviews: '80-训练复盘',
  dailyReviews: '80-训练复盘/每日复盘',
  weeklyReviews: '80-训练复盘/每周复盘',
  monthlyReviews: '80-训练复盘/每月复盘',
  /** Imported .fit / .uddf dive logs */
  diveLogs: '90-潜水日志',
  /** Attachments (covers / pdf / epub originals stay beside their note) */
  attachments: '90-附件',
} as const

export const CAPABILITY_PATH = '50-能力画像.md'

export function sanitizeFileName(title: string): string {
  return title
    .replace(/[\\/:*?"<>|#^[\]]/g, '·')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
}

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 7)}`
}
