/**
 * vault 路径解析（install / migrate 脚本共用）。
 *
 * 不硬编码 vault 路径 —— 唯一权威来源是 Obsidian 的 obsidian.json。
 * 优先环境变量 FO_VAULT_PATH，否则按目录名匹配目标 vault。
 */
import { readFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, basename } from 'node:path'

export const PLUGIN_ID = 'freediving-os'

/** 目标 vault 的目录名（可传别的名字覆盖） */
export const VAULT_NAME_HINT = process.env.FO_VAULT_NAME || '一息OS'

export function resolveVault() {
  const override = process.env.FO_VAULT_PATH?.trim()
  if (override) {
    if (!existsSync(override)) {
      throw new Error(`FO_VAULT_PATH 指向的目录不存在: ${override}`)
    }
    return { path: override, source: 'FO_VAULT_PATH' }
  }

  const cfgPath = join(
    homedir(),
    'Library/Application Support/obsidian/obsidian.json',
  )
  if (!existsSync(cfgPath)) {
    throw new Error(
      `找不到 Obsidian 配置: ${cfgPath}\n` +
        '请先在 Obsidian 里打开该 vault，或用 FO_VAULT_PATH 指定路径。',
    )
  }

  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'))
  const vaults = Object.values(cfg.vaults || {})
  const hit =
    vaults.find((v) => basename(v.path || '') === VAULT_NAME_HINT) ||
    vaults.find((v) => (v.path || '').includes(VAULT_NAME_HINT))
  if (!hit) {
    const names = vaults.map((v) => basename(v.path || '')).join(', ')
    throw new Error(
      `在 obsidian.json 里找不到名为「${VAULT_NAME_HINT}」的 vault。已登记: ${names}`,
    )
  }
  return { path: hit.path, source: 'obsidian.json' }
}

/** vault 里的插件目录 */
export function pluginDir(vaultPath) {
  return join(vaultPath, '.obsidian', 'plugins', PLUGIN_ID)
}
