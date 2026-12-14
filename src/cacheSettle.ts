/**
 * 等 Obsidian 的元数据缓存追上一次写入。
 *
 * ## 为什么需要它
 *
 * Obsidian 的 `vault.create()` / `vault.modify()` 只保证**文件落盘**，
 * frontmatter 的解析结果存在 `app.metadataCache` 里，而那份缓存是**异步刷新**的：
 * 写盘之后，Obsidian 把文件丢进 workQueue，交给 worker 重新解析，
 * 解析完才 `trigger('changed')`（见 Obsidian app.js 的 `computeFileMetadataAsync`）。
 *
 * 也就是说：写完立刻读 `metadataCache.getFileCache(file)`，
 * 拿到的可能是**旧值**（改过的键没变），新建文件更是直接拿不到 frontmatter。
 *
 * 插件的读取路径（`loadProjects` / `loadSessions` / `loadReviews` / …）
 * 全部走 `metadataCache`，所以写完立刻刷新，读到的是旧数据 ——
 * 用户看到的就是「第一次没反应」：文件确实建好了，界面却像什么都没发生。
 * 再点一次，缓存这时已经追上了，于是「好像第二次才生效」。
 *
 * 在 iCloud 同步的 vault 上更明显：文件写入到 watcher 收到事件之间还有一段延迟，
 * 缓存追得更慢。
 *
 * ## 为什么不用固定延时
 *
 * 固定 `setTimeout` 是赌机器快慢。`metadataCache.on('changed')` 是
 * Obsidian 自己发出的「这篇笔记的缓存已经更新好了」信号 —— 等它才有确定性。
 * 兜底超时只是防止极端情况下永远等下去。
 */
import type { App, TFile } from 'obsidian'

/**
 * 兜底超时。
 *
 * Obsidian 一直不发信号时也要往下走，不能把界面卡死。
 * iCloud 同步的 vault 上索引可能慢一点，所以给得宽一些。
 */
const FALLBACK_TIMEOUT_MS = 3000

/**
 * 写盘 → 等缓存追上 → 返回。
 *
 * **监听必须先于写盘注册** —— Obsidian 的 changed 事件是异步 worker 发的，
 * 如果先写完再注册，事件可能已经发过了（那就只能白等到超时）。
 *
 * @param app    Obsidian app
 * @param path   笔记路径（vault 绝对路径）
 * @param write  写盘动作
 * @param timeoutMs 兜底超时
 */
export async function withCacheSettled<T>(
  app: App,
  path: string,
  write: () => Promise<T>,
  timeoutMs: number = FALLBACK_TIMEOUT_MS,
): Promise<T> {
  let settled = false
  let resolveSettled: () => void = () => {}
  const settledPromise = new Promise<void>((resolve) => {
    resolveSettled = resolve
  })

  const finish = () => {
    if (settled) return
    settled = true
    window.clearTimeout(timer)
    try {
      app.metadataCache.offref(changedRef)
    } catch {
      /* 插件卸载后 offref 可能失效 —— 不影响流程 */
    }
    resolveSettled()
  }

  // Obsidian 说「这篇笔记的缓存更新好了」—— 这是权威信号。
  const changedRef = app.metadataCache.on('changed', (file: TFile) => {
    if (file.path === path) finish()
  })

  // 兜底：万一这次写入没有触发 changed（比如内容完全没变），也不能一直等。
  const timer = window.setTimeout(finish, timeoutMs)

  let result: T
  try {
    result = await write()
  } catch (e) {
    finish()
    throw e
  }
  await settledPromise
  return result
}

/**
 * 删文件后等 vault 的文件树与缓存都对齐。
 *
 * 删除走的是 `vault` 的 'delete' 事件（不是 metadataCache 的 'changed'），
 * 所以要单独等一次 —— 列表是从活的目录树与缓存两边拼出来的，
 * 两边不一致时会出现「删了但还在」。
 */
export async function withDeleteSettled<T>(
  app: App,
  path: string,
  remove: () => Promise<T>,
  timeoutMs: number = FALLBACK_TIMEOUT_MS,
): Promise<T> {
  let settled = false
  let resolveSettled: () => void = () => {}
  const settledPromise = new Promise<void>((resolve) => {
    resolveSettled = resolve
  })

  const finish = () => {
    if (settled) return
    settled = true
    window.clearTimeout(timer)
    try {
      app.vault.offref(deleteRef)
    } catch {
      /* ignore */
    }
    resolveSettled()
  }

  const deleteRef = app.vault.on('delete', (file) => {
    if (file.path === path) finish()
  })

  const timer = window.setTimeout(finish, timeoutMs)

  let result: T
  try {
    result = await remove()
  } catch (e) {
    finish()
    throw e
  }
  await settledPromise
  return result
}
