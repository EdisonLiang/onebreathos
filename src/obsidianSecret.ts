/**
 * Obsidian 自带钥匙串（设置 → 钥匙串）的薄封装。
 *
 * 为什么用它，而不是自己调 macOS 的 `security` 命令行：
 * - Obsidian 1.11.4 起官方提供 `app.secretStorage`（设置里的「钥匙串」就是它）。
 *   桌面端走 Electron `safeStorage`：macOS 钥匙串 / Windows DPAPI / Linux libsecret，
 *   密文落在 Obsidian 的**应用级**存储里，不在 vault 内 —— 不会被 iCloud、
 *   Obsidian Sync 或第三方同步带走。
 * - 插件配置（`data.json`，在 vault 内、会同步）里只留 `obsidian-secret://<id>` 引用。
 *
 * 官方实现带来的约束（扒 Obsidian 1.15.1 的 obsidian.asar 得到）：
 * - id 必须匹配 `^[a-z0-9-]+$`，且长度 ≤ 64。
 * - `getSecret` 会写「最近访问时间」；`peekSecret` 不会 —— 预览用 peek。
 * - 桌面端适配器是 `safeStorage`，移动端适配器把 JSON 明文放进应用自己的 kv
 *   存储（设备本地、不随 vault 同步）。移动端不是加密存储，别对外宣称加密。
 */
import type { App } from 'obsidian'

export const OBSIDIAN_SECRET_SCHEME = 'obsidian-secret://'

/** Obsidian 的 SecretStorage 运行时形状（只取我们用得到的部分）。 */
type SecretStorageLike = {
  setSecret(id: string, secret: string): void
  getSecret(id: string): string | null
  peekSecret(id: string): string | null
  listSecrets(): string[]
  deleteSecret(id: string): boolean
}

/** 官方 id 长度上限。 */
const MAX_SECRET_ID = 64

function storageOf(app: App | undefined | null): SecretStorageLike | null {
  const ss = (app as unknown as { secretStorage?: Partial<SecretStorageLike> } | undefined)
    ?.secretStorage
  if (!ss) return null
  if (typeof ss.setSecret !== 'function' || typeof ss.getSecret !== 'function') return null
  return ss as SecretStorageLike
}

/** Obsidian 有没有自带钥匙串（需要 1.11.4+）。 */
export function obsidianSecretSupported(app: App | undefined | null): boolean {
  return storageOf(app) !== null
}

export function isObsidianSecretRef(value: string): boolean {
  return typeof value === 'string' && value.startsWith(OBSIDIAN_SECRET_SCHEME)
}

/** `obsidian-secret://<id>` → `{ id }`。 */
export function parseObsidianSecretRef(value: string): { id: string } | null {
  if (!isObsidianSecretRef(value)) return null
  const id = value.slice(OBSIDIAN_SECRET_SCHEME.length).replace(/^\/+/, '')
  return id ? { id } : null
}

export function formatObsidianSecretRef(id: string): string {
  return `${OBSIDIAN_SECRET_SCHEME}${id}`
}

/** 读一项；读不到返回 null（不抛 —— 调用方决定要不要报错）。 */
export function readObsidianSecret(
  app: App | undefined | null,
  id: string,
): string | null {
  const ss = storageOf(app)
  if (!ss) return null
  let value: string | null = null
  try {
    value = ss.getSecret(id)
  } catch {
    return null
  }
  return value ? value : null
}

/** 写一项（覆盖同 id）。 */
export function writeObsidianSecret(
  app: App | undefined | null,
  id: string,
  value: string,
): void {
  const ss = storageOf(app)
  if (!ss) {
    throw new Error('Obsidian 钥匙串不可用（需要 Obsidian 1.11.4+）')
  }
  ss.setSecret(id, value)
}

export function deleteObsidianSecret(
  app: App | undefined | null,
  id: string,
): boolean {
  const ss = storageOf(app)
  if (!ss) return false
  try {
    return ss.deleteSecret(id)
  } catch {
    return false
  }
}

export function listObsidianSecrets(app: App | undefined | null): string[] {
  const ss = storageOf(app)
  if (!ss) return []
  try {
    return ss.listSecrets() || []
  } catch {
    return []
  }
}

/** 清洗成官方允许的 id：小写字母数字与连字符。 */
function sanitizeId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** 短哈希，用来给超长 id 收尾时保持唯一。 */
function hash8(raw: string): string {
  let h = 5381
  for (let i = 0; i < raw.length; i += 1) {
    h = ((h << 5) + h + raw.charCodeAt(i)) >>> 0
  }
  return h.toString(36).slice(0, 8)
}

/**
 * 生成合法的 secret id：`freediving-os-<前缀>-<请求头名>`。
 * 前缀默认用服务器 id，所以同一个服务器+请求头永远落在同一个 id 上 ——
 * 手动「存入钥匙串」和启动时自动迁移算出来的 id 必须一致。
 * 超过 64 字符就截断并补哈希，保证不撞 id。
 */
export function buildSecretId(prefix: string, headerName: string): string {
  const head =
    sanitizeId(['freediving-os', prefix, headerName].filter(Boolean).join('-')) ||
    'freediving-os'
  if (head.length <= MAX_SECRET_ID) return head
  return `${head.slice(0, MAX_SECRET_ID - 9)}-${hash8(head)}`
}
