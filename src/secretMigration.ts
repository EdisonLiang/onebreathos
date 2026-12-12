/**
 * 明文密钥自动迁移。
 *
 * 插件配置会跟着 Obsidian 库被 iCloud 同步 —— 明文 bearer 放在里面等于躺在云端。
 * 启动时扫一遍 MCP 服务器的请求头：
 * - 明文 → 搬进密钥存储（首选 Obsidian 自带钥匙串，回落到 macOS 登录钥匙串）
 * - 旧的 `keychain://` 引用 → 尝试升级成 `obsidian-secret://`（尽力而为，失败保留原样）
 *
 * 搬不动的（比如钥匙串锁了、没授权）就保持原样，不阻断启动 —— 宁可先能用着。
 */
import { isKeychainRef, parseKeychainRef, readKeychainItem } from './keychain'
import { isLicenseSlotRef } from './license'
import {
  isSecretRef,
  looksLikeSecret,
  readSecretRefValue,
  secretBackend,
  secretSlot,
  stripAuthScheme,
  writeSecret,
  writeSecretRefValue,
} from './secretStore'
import type FreedivingOsPlugin from './main'

export type SecretMigrationResult = {
  /** 搬进密钥存储的条目数 */
  migrated: number
  /** 从 macOS 钥匙串升级到 Obsidian 钥匙串的条目数 */
  upgraded: number
  /** 把已存的 "Bearer xxx" 改回裸 token 的条目数 */
  normalized: number
  /** 搬不动的条目数 */
  skipped: number
  /** 密钥存储不可用（Obsidian 太老且没有 macOS 钥匙串） */
  unsupported: boolean
  /** 给人看的提示 */
  note: string
}

export async function migratePlaintextSecrets(
  plugin: FreedivingOsPlugin,
): Promise<SecretMigrationResult> {
  const result: SecretMigrationResult = {
    migrated: 0,
    upgraded: 0,
    normalized: 0,
    skipped: 0,
    unsupported: false,
    note: '',
  }

  const backend = secretBackend(plugin.app)
  if (backend === 'none') {
    result.unsupported = true
    result.note = '本机没有可用的密钥存储，明文密钥保持原样。'
    return result
  }

  const servers = plugin.data.mcpServers || []
  let changed = false

  for (const server of servers) {
    const headers = server.headers || {}
    for (const [name, value] of Object.entries(headers)) {
      // 0) 激活码那一格：跳过。
      //    激活码全插件只存一份，MCP 条目直接引用它 —— 复制出第二份会让
      //    授权状态与 MCP 条目各持一份密文，改一处就断一处。
      if (isLicenseSlotRef(value)) continue

      // 1) 明文 → 密钥存储
      if (looksLikeSecret(value)) {
        try {
          headers[name] = writeSecret(
            plugin.app,
            backend,
            secretSlot(server.id, name),
            value,
          )
          result.migrated += 1
          changed = true
        } catch {
          result.skipped += 1
        }
        continue
      }

      // 2) 旧的 macOS 钥匙串引用 → Obsidian 钥匙串（尽力而为）
      if (backend === 'obsidian' && isKeychainRef(value)) {
        const ref = parseKeychainRef(value)
        if (!ref) continue
        try {
          const secret = readKeychainItem(ref.service, ref.account)
          headers[name] = writeSecret(
            plugin.app,
            backend,
            secretSlot(server.id, name),
            secret,
          )
          result.upgraded += 1
          changed = true
        } catch {
          // 读不到旧的（钥匙串锁了 / 授权没过）就保留原引用，不阻断启动
        }
        continue
      }

      // 3) 已存的 "Bearer xxx" → 裸 token（认证方案改由插件在发送时后台拼）
      //    引用本身不动，只把钥匙串里存的值原地改写一次。
      if (isSecretRef(value)) {
        try {
          const current = readSecretRefValue(plugin.app, value)
          if (!current) continue
          const bare = stripAuthScheme(name, current)
          if (bare === current) continue
          writeSecretRefValue(plugin.app, value, bare)
          result.normalized += 1
        } catch {
          // 读不到 / 写不进去就保持原样，不阻断启动
        }
      }
    }
  }

  if (changed) {
    await plugin.saveSettings()
  }

  if (result.migrated > 0) {
    result.note = `已把 ${result.migrated} 个密钥搬进密钥存储，配置里只留引用。`
  } else if (result.upgraded > 0) {
    result.note = `已把 ${result.upgraded} 个密钥升级到 Obsidian 钥匙串。`
  } else if (result.normalized > 0) {
    result.note = `已把 ${result.normalized} 个密钥值改成裸 token（认证方案在发送时自动补）。`
  } else if (result.skipped > 0) {
    result.note = `有 ${result.skipped} 个密钥没能写进密钥存储，仍以明文留在配置里。`
  }

  return result
}
