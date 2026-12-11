/**
 * macOS 登录钥匙串存取 —— **回落后端**。
 *
 * 首选后端是 Obsidian 自带的钥匙串（`app.secretStorage`，见 `obsidianSecret.ts`）：
 * 官方维护、桌面端由系统钥匙串加密、密文落在 vault 之外。只有 Obsidian 版本太老
 * （< 1.11.4）时才退到这里。
 *
 * 插件配置（`data.json`）会跟着 Obsidian 库一起被 iCloud 同步，明文密钥落在里面
 * 等于躺在云端。所以这里也只存引用 —— `keychain://<service>/<account>`，
 * 真实密钥留在 `login.keychain`，运行时用 `security find-generic-password -w` 取。
 *
 * 读的时候密钥只出现在子进程 stdout，不进 argv、不落盘、不进日志。
 * 写的时候密钥会短暂出现在 argv 里 —— `security` 只认三种密码输入：
 * `-w <密码>`（argv）、`-X <十六进制>`（argv）、交互式 TTY 提示，
 * 没有从 stdin 读的口子（见 `security add-generic-password -h`）。
 * 这是工具本身的限制，不是我们代码的选择；也正是首选 Obsidian 自带钥匙串的原因之一。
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
 * 引用解析、请求头分类（哪些算密钥）都搬到了 `secretStore.ts`：
 * 首选 Obsidian 自带钥匙串（`app.secretStorage`），这里的 macOS 钥匙串只是回落后端。
 */
