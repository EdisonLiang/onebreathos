/**
 * macOS 钥匙串存取。
 *
 * 为什么走钥匙串：插件配置（`data.json`）会跟着 Obsidian 库一起被 iCloud 同步，
 * 明文密钥落在这里等于躺在云端。改成只存引用 —— `keychain://<service>/<account>`，
 * 真实密钥留在 `login.keychain`，运行时用 `security find-generic-password -w` 取。
 *
 * 读的时候密钥只出现在子进程 stdout，不进 argv、不落盘、不进日志。
 * 写的时候（`security add-generic-password -w <value>`）密钥会短暂出现在
 * argv 里 —— macOS 的 `security` 不支持从 stdin 取密码，这是工具本身的限制。
 */
import { nodeRequire } from './nodeBridge'

export const KEYCHAIN_SCHEME = 'keychain://'

const SECURITY_BIN = '/usr/bin/security'

export type KeychainRef = { service: string; account: string }

export function isKeychainRef(value: string): boolean {
  return typeof value === 'string' && value.startsWith(KEYCHAIN_SCHEME)
}

/** `keychain://service/account` → { service, account }；account 可省略。 */
export function parseKeychainRef(value: string): KeychainRef | null {
  if (!isKeychainRef(value)) return null
  const rest = value.slice(KEYCHAIN_SCHEME.length).replace(/^\/+/, '')
  const slash = rest.indexOf('/')
  if (slash < 0) return rest ? { service: rest, account: '' } : null
  const service = rest.slice(0, slash)
  const account = rest.slice(slash + 1)
  return service ? { service, account } : null
}

export function formatKeychainRef(service: string, account: string): string {
  return `${KEYCHAIN_SCHEME}${service}/${account}`
}

/** 钥匙串可用性：macOS 且有 security 二进制。 */
export function keychainSupported(): boolean {
  try {
    const proc = nodeRequire('process') as { platform?: string }
    if (proc.platform !== 'darwin') return false
  } catch {
    return false
  }
  try {
    const fs = nodeRequire('fs') as {
      existsSync: (p: string) => boolean
    }
    return fs.existsSync(SECURITY_BIN)
  } catch {
    return false
  }
}

type ExecResult = { ok: true; stdout: string } | { ok: false; stderr: string; code: number }

function runSecurity(args: string[]): ExecResult {
  let cp: {
    execFileSync: (
      file: string,
      args: string[],
      opts: { encoding?: string; timeout?: number; stdio?: string[] },
    ) => string
  }
  try {
    cp = nodeRequire('child_process') as typeof cp
  } catch (e) {
    return {
      ok: false,
      stderr: e instanceof Error ? e.message : String(e),
      code: -1,
    }
  }
  try {
    const stdout = cp.execFileSync(SECURITY_BIN, args, {
      encoding: 'utf8',
      timeout: 8000,
      // 不继承 stdin —— `security` 拿不到交互输入就会挂住
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { ok: true, stdout: String(stdout ?? '') }
  } catch (e) {
    const err = e as { stderr?: Buffer | string; status?: number; message?: string }
    const stderr = err.stderr
      ? String(err.stderr)
      : err.message || 'unknown error'
    return { ok: false, stderr: stderr.trim(), code: err.status ?? -1 }
  }
}

/** 把 `security` 的原始报错翻成人话。 */
function explain(stderr: string, code: number): string {
  const s = stderr.toLowerCase()
  if (code === 44 || s.includes('could not be found')) {
    return '钥匙串里没有这一项'
  }
  if (s.includes('operation not permitted') || s.includes('not permitted')) {
    return '钥匙串拒绝访问（可能需要授权，或钥匙串已锁定）'
  }
  if (s.includes('user interaction is not allowed')) {
    return '钥匙串已锁定，无法交互'
  }
  return stderr.split('\n')[0] || `security 退出码 ${code}`
}

/** 读取一项。找不到或无权限都抛错，消息已脱敏。 */
export function readKeychainItem(service: string, account: string): string {
  const args = ['find-generic-password', '-s', service]
  if (account) args.push('-a', account)
  args.push('-w')
  const res = runSecurity(args)
  if (!res.ok) {
    throw new Error(`钥匙串读取失败（${service}${account ? '/' + account : ''}）：${explain(res.stderr, res.code)}`)
  }
  const value = res.stdout.replace(/\n$/, '')
  if (!value) {
    throw new Error(`钥匙串项为空（${service}${account ? '/' + account : ''}）`)
  }
  return value
}

/** 写入一项；已存在则覆盖（-U）。 */
export function writeKeychainItem(
  service: string,
  account: string,
  secret: string,
): void {
  const args = ['add-generic-password', '-U', '-s', service]
  if (account) args.push('-a', account)
  args.push('-w', secret)
  const res = runSecurity(args)
  if (!res.ok) {
    throw new Error(`钥匙串写入失败（${service}${account ? '/' + account : ''}）：${explain(res.stderr, res.code)}`)
  }
}

/** 删除一项。 */
export function deleteKeychainItem(service: string, account: string): boolean {
  const args = ['delete-generic-password', '-s', service]
  if (account) args.push('-a', account)
  const res = runSecurity(args)
  return res.ok
}

/**
 * 把请求头里的 `keychain://` 引用换成真实值。
 * 非引用项原样返回；引用项读不到就抛错，不静默吞掉。
 */
export function resolveHeaderSecrets(
  headers: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers || {})) {
    if (isKeychainRef(v)) {
      const ref = parseKeychainRef(v)
      if (!ref) {
        throw new Error(`请求头 ${k} 的钥匙串引用格式不对：${v}`)
      }
      out[k] = readKeychainItem(ref.service, ref.account)
    } else {
      out[k] = v
    }
  }
  return out
}

/** 值看起来像密钥吗？用于自动迁移时挑出该搬走的项。 */
export function looksLikeSecret(value: string): boolean {
  const v = (value || '').trim()
  if (!v) return false
  if (isKeychainRef(v)) return false
  return /^(bearer|basic|token)\s+\S/i.test(v) || /^mcp_[A-Za-z0-9_\-]{8,}$/.test(v)
}

/** 手动「存入钥匙串」时，这些头不值得进钥匙串。 */
const NON_SECRET_HEADERS = new Set([
  'accept',
  'content-type',
  'user-agent',
  'mcp-session-id',
])

/** 该不该把这个请求头搬进钥匙串（手动操作用；已经是引用的不动）。 */
export function isStorableHeader(name: string, value: string): boolean {
  if (isKeychainRef(value)) return false
  if (!(value || '').trim()) return false
  if (NON_SECRET_HEADERS.has((name || '').trim().toLowerCase())) return false
  return true
}
