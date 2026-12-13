/**
 * Node 能力的**唯一入口** —— 而且只有桌面端有。
 *
 * 移动端（iOS / Android 的 Capacitor 运行时）没有 Node。官方文档写明：
 * "The Node.js API, and the Electron API aren't available on mobile devices.
 * Any calls to these libraries made by your plugin or it's dependencies can cause
 * your plugin to crash."
 * —— docs.obsidian.md/Plugins/Getting started/Mobile development
 *
 * 所以这里每个入口都先问 `Platform.isDesktopApp`：不是桌面端就返回 `null`，
 * 由调用方决定怎么降级（明说、隐藏入口，或者这件事在移动端根本不存在）。
 *
 * **本文件是全仓唯一允许出现 `require('fs'|'child_process'|'process'|…)` 的地方。**
 * scripts/publish-preflight.mjs 会检查这条规则：Node 调用散落在别处 = 发布闸门失败。
 * 想加新的 Node 能力，先加到这里，并想清楚它在移动端的行为。
 */
import { Platform } from 'obsidian'

/** `fs` 里我们实际用到的那部分。 */
export type NodeFsLike = {
  existsSync(p: string): boolean
}

/** `process` 里我们实际用到的那部分。 */
export type NodeProcessLike = {
  platform?: string
  env?: Record<string, string>
}

/** 子进程对象。 */
export type NodeChildLike = {
  stdin: { write: (s: string) => void; end?: () => void }
  stdout: { on: (ev: string, cb: (d: Buffer | string) => void) => void }
  stderr: { on: (ev: string, cb: (d: Buffer | string) => void) => void }
  kill: (sig?: string) => void
  on: (ev: string, cb: (...a: unknown[]) => void) => void
}

/** `child_process` 里我们实际用到的那部分。 */
export type NodeChildProcessLike = {
  execFileSync: (
    file: string,
    args: string[],
    opts: { encoding?: string; timeout?: number; stdio?: string[] },
  ) => string
  spawn: (
    cmd: string,
    args: string[],
    opts: Record<string, unknown>,
  ) => NodeChildLike
}

/**
 * 桌面端的 `require`。非桌面端返回 null。
 *
 * 只在这里出现 `window.require` / `window.electronRequire` —— 别的模块问能力，
 * 不自己拿 require。
 */
function desktopRequire(id: string): unknown {
  if (!Platform.isDesktopApp) return null
  try {
    const g = window as unknown as {
      require?: (id: string) => unknown
      electronRequire?: (id: string) => unknown
    }
    if (typeof g.require === 'function') return g.require(id)
    if (typeof g.electronRequire === 'function') return g.electronRequire(id)
  } catch {
    /* 拿不到就当没有 */
  }
  return null
}

/** 文件系统（桌面端；移动端 null）。 */
export function desktopFs(): NodeFsLike | null {
  return (desktopRequire('fs') as NodeFsLike | null) ?? null
}

/** 进程信息（桌面端；移动端 null）。 */
export function desktopProcess(): NodeProcessLike | null {
  return (desktopRequire('process') as NodeProcessLike | null) ?? null
}

/** 子进程（桌面端；移动端 null）。 */
export function desktopChildProcess(): NodeChildProcessLike | null {
  return (desktopRequire('child_process') as NodeChildProcessLike | null) ?? null
}

/** 这个平台有没有 Node。移动端没有 —— 用来决定"这件事能不能做"。 */
export function hasNode(): boolean {
  return Platform.isDesktopApp
}
