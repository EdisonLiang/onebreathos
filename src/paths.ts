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
  /** One Obsidian note per dictionary page. Drawer and 资料目录 read this file. */
  dictNotes: '60-资源/词典',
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

/**
 * session 笔记只有两类：课次笔记（挂在项目下）与全局笔记（不挂项目）。
 *
 * - 课次笔记只建在 `10-项目/<项目>/课次/` 下 —— `createSessionNote()` 强制走
 *   项目目录，课次不游离在项目外。
 * - 全局笔记落在 `66-笔记本/`，与笔记本笔记同池（靠 `fo_type` 区分，互不干扰）：
 *   它不挂任何项目，在哪个项目下都算数。
 *
 * 读取时只扫这两个根，不再全库枚举。
 */
export const SESSION_ROOTS = [FOLDERS.projects, FOLDERS.notebook] as const

/**
 * 封面图兜底查找时允许翻的目录 —— 全是插件自有目录。
 * 插件自己抽出来的 epub 封面在 `65-书架/封面/`，附件在 `90-附件/`。
 */
export const COVER_SEARCH_FOLDERS = [FOLDERS.bookshelf, FOLDERS.attachments] as const

export const CAPABILITY_PATH = '50-能力画像.md'

/**
 * 这条路径是不是插件自有内容。
 *
 * 用来判断「Obsidian 索引变化」是否值得触发一次重读重绘 ——
 * 用户在自己的笔记里改字，不该让插件跟着抖。
 */
export function isPluginOwnedPath(path: string): boolean {
  if (path === CAPABILITY_PATH) return true
  for (const folder of Object.values(FOLDERS)) {
    if (path === folder || path.startsWith(`${folder}/`)) return true
  }
  return false
}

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
