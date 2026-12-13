import { TFile, TFolder, type App } from 'obsidian'

/**
 * 只在插件自有目录里枚举文件。
 *
 * `vault.getMarkdownFiles()` / `vault.getFiles()` 一次性把整个 vault 的文件路径
 * 都交给插件 —— Obsidian 社区目录扫描器把这种调用判成 "Vault Enumeration"
 * （等于把用户所有文件的路径开放给插件）。
 *
 * 这里改成顺着 `TFolder.children` 走插件自己那几个目录：能看到的路径范围收缩到
 * 插件管的文件夹。原来的「路径前缀过滤」逻辑本来就是这个意思，只是以前用全库
 * 枚举 + 前缀过滤实现，等于白拿了一遍全库路径。
 */
export function filesUnder(
  app: App,
  folderPath: string,
  opts: { recursive?: boolean } = {},
): TFile[] {
  const recursive = opts.recursive !== false
  const root = app.vault.getAbstractFileByPath(folderPath)
  if (!(root instanceof TFolder)) return []
  const out: TFile[] = []
  const walk = (node: TFolder): void => {
    const children = node.children
    if (!Array.isArray(children)) return
    for (const child of children) {
      if (child instanceof TFile) out.push(child)
      else if (recursive && child instanceof TFolder) walk(child)
    }
  }
  walk(root)
  // 按路径排序：老实现 `getMarkdownFiles()` 的顺序取决于 vault 内部顺序，
  // 这里固定成路径序，读取结果可复现。
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

/** 多个目录合起来枚举（按路径去重，目录重叠也不会重复计入）。 */
export function filesUnderAll(
  app: App,
  folderPaths: readonly string[],
  opts: { recursive?: boolean } = {},
): TFile[] {
  const out: TFile[] = []
  const seen = new Set<string>()
  for (const folderPath of folderPaths) {
    for (const file of filesUnder(app, folderPath, opts)) {
      if (seen.has(file.path)) continue
      seen.add(file.path)
      out.push(file)
    }
  }
  return out
}

/**
 * 在给定目录里按文件名找第一个匹配项（深度优先，目录顺序即优先级）。
 *
 * 以前这里是 `vault.getFiles()` 全库按文件名兜底；现在只在插件自有目录里找。
 */
export function findFileByName(
  app: App,
  name: string,
  folderPaths: readonly string[],
): TFile | null {
  if (!name) return null
  for (const folderPath of folderPaths) {
    const hit = filesUnder(app, folderPath).find((f) => f.name === name)
    if (hit) return hit
  }
  return null
}
