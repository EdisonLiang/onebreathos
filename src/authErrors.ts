/**
 * 「没授权」这一类失败的统一类型与判定。
 *
 * 为什么单独一个模块：密钥存储（secretStore.ts）和 MCP 运行时（mcpRuntime.ts）
 * 都要抛这种错，界面（view.ts）要统一显示「未授权」——
 * 放一个什么都不依赖的小模块里，三边都不会形成循环依赖。
 *
 * 为什么要有这个类型：用户看到的应该是「未授权，去激活」，
 * 而不是「钥匙串里没有 freediving-os-license-key 这一项」这种技术细节。
 */

/**
 * 密钥读不到。
 *
 * 激活码只落在**本机**钥匙串里（不写进 data.json、不随 vault 同步）——
 * 所以换设备、重装 Obsidian、或者 Obsidian 自己的密文存储被清掉，
 * 这台机器上就「没有授权」了。
 */
export class SecretUnavailableError extends Error {
  /** 出问题的请求头名（一般就是 Authorization）。 */
  readonly header: string
  constructor(header: string, detail: string) {
    super(detail)
    this.name = 'SecretUnavailableError'
    this.header = header
  }
}

/** 服务端说凭证不对（401 / 403）。 */
export class McpAuthError extends Error {
  readonly status: number
  constructor(status: number, detail: string) {
    super(`HTTP ${status}: ${detail}`)
    this.name = 'McpAuthError'
    this.status = status
  }
}

/**
 * 这个失败是不是「没授权」。
 *
 * 界面据此把技术错误换成「未授权」——用户要能看懂下一步该干什么，
 * 而不是去翻钥匙串。
 */
export function isUnauthorizedError(e: unknown): boolean {
  if (e instanceof SecretUnavailableError) return true
  if (e instanceof McpAuthError) return true
  // 别的错误类型只取字符串 —— 别把对象直接字符串化（那会变成 [object Object]）
  const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : ''
  // macOS 钥匙串回落：「没有这一项」= 这台设备上没有授权。
  // 「钥匙串已锁定 / 拒绝访问」不算 —— 那是临时访问问题，解锁就好了。
  return /没有这一项/.test(msg)
}
