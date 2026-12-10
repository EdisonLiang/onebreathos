/**
 * 明文密钥自动迁移。
 *
 * 插件配置会跟着 Obsidian 库被 iCloud 同步 —— 明文 bearer 放在里面等于躺在云端。
 * 启动时扫一遍 MCP 服务器的请求头，把看着像密钥的值搬进 macOS 钥匙串，
 * 配置里只留 `keychain://<service>/<account>` 引用。
 *
 * 搬不动的（比如钥匙串锁了、没授权）就保持原样，不阻断启动 —— 宁可先能用着。
 */
import {
  formatKeychainRef,
  keychainSupported,
  looksLikeSecret,
  writeKeychainItem,
} from './keychain'
import type FreedivingOsPlugin from './main'

export type SecretMigrationResult = {
  /** 搬进钥匙串的条目数 */
  migrated: number
  /** 搬不动的条目数 */
  skipped: number
  /** 钥匙串不可用（不是 macOS / 没有 security） */
  unsupported: boolean
  /** 给人看的提示 */
  note: string
}

export async function migratePlaintextSecrets(
  plugin: FreedivingOsPlugin,
): Promise<SecretMigrationResult> {
  const result: SecretMigrationResult = {
    migrated: 0,
    skipped: 0,
    unsupported: false,
    note: '',
  }

  if (!keychainSupported()) {
    result.unsupported = true
    result.note = '本机没有可用的 macOS 钥匙串，明文密钥保持原样。'
    return result
  }

  const servers = plugin.data.mcpServers || []
  let changed = false

  for (const server of servers) {
    const headers = server.headers || {}
    for (const [name, value] of Object.entries(headers)) {
      if (!looksLikeSecret(value)) continue
      // service 用服务器 id：改显示名不影响，引用不会失效
      const service = server.id
      try {
        writeKeychainItem(service, name, value)
        headers[name] = formatKeychainRef(service, name)
        result.migrated += 1
        changed = true
      } catch {
        result.skipped += 1
      }
    }
  }

  if (changed) {
    await plugin.saveSettings()
  }

  if (result.migrated > 0) {
    result.note = `已把 ${result.migrated} 个密钥搬进 macOS 钥匙串，配置里只留引用。`
  } else if (result.skipped > 0) {
    result.note = `有 ${result.skipped} 个密钥没能写进钥匙串，仍以明文留在配置里。`
  }

  return result
}
