/**
 * 密钥存储后端。
 *
 * 优先级（从新到旧）：
 * 1. `obsidian` —— Obsidian 自带钥匙串（`app.secretStorage`，1.11.4+）。官方维护，
 *    桌面端由系统钥匙串加密，密文落在 vault 之外，配置里只留 `obsidian-secret://<id>`。
 * 2. `macos` —— macOS 登录钥匙串（`security` 命令行）。Obsidian 太老时的回落，
 *    引用格式 `keychain://<service>/<account>`。
 * 3. `none` —— 都没有。密钥只能以明文留在 `data.json`（会随 vault 同步），
 *    UI 必须明确提示，不要静默。
 *
 * 两种引用都要能读：老配置里的 `keychain://` 不会因为升级就失效。
 */
import type { App } from 'obsidian'
import { SecretUnavailableError } from './authErrors'
import {
  formatKeychainRef,
  isKeychainRef,
  keychainSupported,
  parseKeychainRef,
  readKeychainItem,
  writeKeychainItem,
} from './keychain'
import {
  buildSecretId,
  formatObsidianSecretRef,
  isObsidianSecretRef,
  obsidianSecretSupported,
  parseObsidianSecretRef,
  readObsidianSecret,
  writeObsidianSecret,
} from './obsidianSecret'

export type SecretBackend = 'obsidian' | 'macos' | 'none'

/** 当前机器上能用的后端。 */
export function secretBackend(app: App | undefined | null): SecretBackend {
  if (obsidianSecretSupported(app)) return 'obsidian'
  if (keychainSupported()) return 'macos'
  return 'none'
}

/** 值是不是某种密钥引用（不是明文）。 */
export function isSecretRef(value: string): boolean {
  return isObsidianSecretRef(value) || isKeychainRef(value)
}

/** 一个密钥在三处落点的标识：Obsidian 的 id / macOS 的 service+account / 原请求头名。 */
export type SecretSlot = {
  id: string
  service: string
  account: string
  header: string
}

export function secretSlot(prefix: string, headerName: string): SecretSlot {
  return {
    id: buildSecretId(prefix, headerName),
    // macOS 钥匙串的 account 保留请求头原样（老的 keychain:// 引用就是这么写的，
    // 大小写不能改，否则读不到旧条目）
    service: (prefix || 'freediving-os').trim(),
    account: (headerName || '').trim(),
    header: (headerName || '').trim(),
  }
}

/* ------------------------------------------------------------------ */
/* 认证方案：钥匙串只存裸 token，方案在发送时后台拼                       */
/* ------------------------------------------------------------------ */

/** 已带认证方案的值（Bearer / Basic / Token …）—— 原样发送，不再加前缀。 */
const AUTH_SCHEME_RE = /^[A-Za-z][A-Za-z0-9_-]*\s/

function isAuthHeader(name: string): boolean {
  return (name || '').trim().toLowerCase() === 'authorization'
}

/**
 * 存进钥匙串前：把 Authorization 的 `Bearer ` 前缀摘掉。
 *
 * 钥匙串里放的是**原始 token**，认证方案属于 HTTP 层，不该混在密钥里 ——
 * 否则设置 → 钥匙串 的输入框里会看到 "Bearer mcp_…"，换一种鉴权方式就得重存一遍。
 */
export function stripAuthScheme(name: string, value: string): string {
  if (!isAuthHeader(name)) return value
  return value.replace(/^\s*Bearer\s+/i, '')
}

/**
 * 发送前：裸 token 补上认证方案；已带方案的原样发。
 *
 * 头是 `Bearer mcp_xxx` → 原样；头是 `mcp_xxx` → 补成 `Bearer mcp_xxx`。
 */
export function withAuthScheme(name: string, value: string): string {
  if (!isAuthHeader(name)) return value
  if (AUTH_SCHEME_RE.test(value)) return value
  return `Bearer ${value}`
}

/** 写一个值进指定后端，返回配置里该写的引用。 */
export function writeSecret(
  app: App,
  backend: SecretBackend,
  slot: SecretSlot,
  value: string,
): string {
  const stored = stripAuthScheme(slot.header, value)
  if (backend === 'obsidian') {
    writeObsidianSecret(app, slot.id, stored)
    return formatObsidianSecretRef(slot.id)
  }
  writeKeychainItem(slot.service, slot.account, stored)
  return formatKeychainRef(slot.service, slot.account)
}

/** 读出某个引用当前存着的真值（读不到返回 null）。 */
export function readSecretRefValue(app: App, ref: string): string | null {
  if (isObsidianSecretRef(ref)) {
    const r = parseObsidianSecretRef(ref)
    return r ? readObsidianSecret(app, r.id) : null
  }
  if (isKeychainRef(ref)) {
    const r = parseKeychainRef(ref)
    return r ? readKeychainItem(r.service, r.account) : null
  }
  return null
}

/** 把某个引用当前存着的值改写掉（同一个后端、同一个 id，不动引用本身）。 */
export function writeSecretRefValue(app: App, ref: string, value: string): void {
  if (isObsidianSecretRef(ref)) {
    const r = parseObsidianSecretRef(ref)
    if (!r) throw new Error('Obsidian 钥匙串引用格式不对')
    writeObsidianSecret(app, r.id, value)
    return
  }
  if (isKeychainRef(ref)) {
    const r = parseKeychainRef(ref)
    if (!r) throw new Error('钥匙串引用格式不对')
    writeKeychainItem(r.service, r.account, value)
    return
  }
  throw new Error('不是密钥引用')
}

/**
 * 把请求头里的 `keychain://` / `obsidian-secret://` 引用换成真实值。
 * 非引用项原样返回；引用项读不到就抛错，不静默吞掉。
 *
 * 取出来的裸 token 会在**后台**补上认证方案（Authorization 头专用）。
 */
export function resolveHeaderSecrets(
  app: App,
  headers: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers || {})) {
    if (isObsidianSecretRef(v)) {
      const ref = parseObsidianSecretRef(v)
      if (!ref) {
        throw new Error(`请求头 ${k} 的 Obsidian 钥匙串引用格式不对：${v}`)
      }
      const value = readObsidianSecret(app, ref.id)
      if (!value) {
        // 读不到 = 这台设备上没有授权（激活码只落本机）——
        // 界面要显示「未授权」，不是这句技术细节。
        throw new SecretUnavailableError(
          k,
          `请求头 ${k}：Obsidian 钥匙串里没有「${ref.id}」这一项（设置 → 钥匙串 里查看）`,
        )
      }
      out[k] = withAuthScheme(k, value)
    } else if (isKeychainRef(v)) {
      const ref = parseKeychainRef(v)
      if (!ref) {
        throw new Error(`请求头 ${k} 的钥匙串引用格式不对：${v}`)
      }
      try {
        out[k] = withAuthScheme(k, readKeychainItem(ref.service, ref.account))
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        // 「没有这一项」= 这台设备上确实没有授权；
        // 「钥匙串被锁 / 拒绝访问」是临时的访问问题 —— 那是另一回事，
        // 别混成「未授权」，否则用户会去重新激活，而钥匙一解锁就好了。
        if (/没有这一项/.test(msg)) {
          throw new SecretUnavailableError(k, msg)
        }
        throw e
      }
    } else {
      // 明文值：同样在后台补认证方案（裸 token 的 Authorization 头才发得出去）
      out[k] = withAuthScheme(k, v)
    }
  }
  return out
}

/** 值看起来像密钥吗？用于自动迁移时挑出该搬走的项。 */
export function looksLikeSecret(value: string): boolean {
  const v = (value || '').trim()
  if (!v) return false
  if (isSecretRef(v)) return false
  return /^(bearer|basic|token)\s+\S/i.test(v) || /^mcp_[A-Za-z0-9_-]{8,}$/.test(v)
}

/** 手动「存入钥匙串」时，这些头不值得进钥匙串。 */
export const NON_SECRET_HEADERS = new Set([
  'accept',
  'content-type',
  'user-agent',
  'mcp-session-id',
])

/** 该不该把这个请求头搬进密钥存储（手动操作用；已经是引用的不动）。 */
export function isStorableHeader(name: string, value: string): boolean {
  if (isSecretRef(value)) return false
  if (!(value || '').trim()) return false
  if (NON_SECRET_HEADERS.has((name || '').trim().toLowerCase())) return false
  return true
}

export type StoreHeadersResult = {
  /** 写完之后该存进 data.json 的请求头（明文已换成引用） */
  headers: Record<string, string>
  stored: number
  /** 失败的请求头名 */
  failed: string[]
}

/** 把一批明文请求头写进密钥存储，返回换好引用的请求头。 */
export function storeHeaders(
  app: App,
  headers: Record<string, string>,
  opts: { prefix: string; backend: SecretBackend },
): StoreHeadersResult {
  const out: Record<string, string> = { ...(headers || {}) }
  const failed: string[] = []
  let stored = 0

  for (const [name, value] of Object.entries(headers || {})) {
    if (!isStorableHeader(name, value)) continue
    try {
      out[name] = writeSecret(
        app,
        opts.backend,
        secretSlot(opts.prefix, name),
        value,
      )
      stored += 1
    } catch (e) {
      failed.push(`${name}：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  return { headers: out, stored, failed }
}
