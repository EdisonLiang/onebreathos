/**
 * Node 侧的桥。
 *
 * Obsidian 桌面端是 Electron，插件运行在 renderer 里，能拿到被 Electron 放行的
 * 少量 Node 内置模块。插件里凡是碰 Node 的地方都从这里取，避免各处重复造轮子。
 */
export function nodeRequire(id: string): unknown {
  // Obsidian desktop exposes Node require in the Electron renderer / plugin sandbox.
  const g = window as unknown as {
    require?: (id: string) => unknown
    electronRequire?: (id: string) => unknown
  }
  if (typeof g.require === 'function') return g.require(id)
  if (typeof g.electronRequire === 'function') return g.electronRequire(id)
  throw new Error(`Node require unavailable for ${id}`)
}
