/**
 * 使用授权 —— 全功能锁 + MCP 握手验证 + 离线宽限。
 *
 * 三个决定（与产品约定一致）：
 * 1. **闸门 = 全功能锁**：未授权时插件进入只读演示 —— 看得到，动不了。
 *    闸门落在「用户发起的写」入口（见各模块里的 `licenseGate(...)`），
 *    **种子内容豁免**，否则新用户打开插件看到的是空库，而不是演示。
 * 2. **激活码 = DiveBuddy token**：拿它对用户自己填的 MCP 端点做一次
 *    `initialize` 握手，返回 HTTP 200 **且**能解析出 JSON-RPC `result` 才算有效。
 *    端点地址由用户在授权页填写，插件里不写死任何服务地址。
 * 3. **离线宽限 30 天**：验证成功后完全离线也能用满 30 天；超期降级成只读，
 *    联网复验成功后自动恢复。
 *
 * 激活码只落在**密钥存储**（Obsidian 自带钥匙串优先，macOS 钥匙串回落），
 * `data.json` 里只留引用 —— 密钥不会跟着 vault 同步到云端。
 *
 * 边界说明（别把它当 DRM）：这是**客户端软闸门**。插件产物是明文 JS，
 * 用户可以改；`data.json` 也在 vault 里，可以手改。真正的强制授权需要服务端
 * 在业务接口上做校验 —— 那已经超出插件的范围了。
 */
import { Notice, requestUrl } from 'obsidian'
import { t } from './i18n'
import { DIVEBUDDY_MCP_ENDPOINT } from './divebuddy'
import { formatKeychainRef } from './keychain'
import type FreedivingOsPlugin from './main'
import { formatObsidianSecretRef } from './obsidianSecret'
import {
  isSecretRef,
  readSecretRefValue,
  secretBackend,
  writeSecret,
  type SecretSlot,
} from './secretStore'
import type { FoLicenseRecord } from './types'

/** 离线宽限：验证成功后仍可离线使用 30 天。 */
export const LICENSE_GRACE_MS = 30 * 24 * 60 * 60 * 1000

/** 静默复验间隔：24 小时。 */
export const LICENSE_RECHECK_MS = 24 * 60 * 60 * 1000

/** MCP 协议版本（与 mcpRuntime 保持一致）。 */
export const LICENSE_PROTOCOL = '2024-11-05'

/**
 * 激活码在密钥存储里的落点。
 * `header` 只借「Authorization」这个名字，好复用「摘 Bearer / 补 Bearer」那套逻辑 ——
 * 钥匙串里存的永远是**原始 token**，不带认证方案。
 */
export const LICENSE_SLOT: SecretSlot = {
  id: 'freediving-os-license-key',
  service: 'freediving-os-license',
  account: 'license-key',
  header: 'Authorization',
}

/**
 * 这个引用是不是「激活码那一格」。
 *
 * 迁移脚本要靠它跳过：激活码全插件只存**一份**，MCP 条目直接引用它，
 * 不该被复制成第二个密钥条目。
 */
export function isLicenseSlotRef(ref: string): boolean {
  const v = (ref || '').trim()
  if (!v) return false
  return (
    v === formatObsidianSecretRef(LICENSE_SLOT.id) ||
    v === formatKeychainRef(LICENSE_SLOT.service, LICENSE_SLOT.account)
  )
}

/**
 * URL 归一 —— 用来判断「是不是同一个端点」。
 *
 * 比 scheme + host + path + 查询串：host 小写、path 去掉结尾的斜杠。
 * hash 不参与比较（MCP 端点用不上）。
 *
 * 查询串**保留** —— `/mcp?tenant=a` 与 `/mcp?tenant=b` 是两台服务器，
 * 归一成同一个就会把两条条目错并成一条。宁可多一条，不错并。
 */
export function normalizeMcpUrl(raw: string): string {
  const v = (raw || '').trim()
  if (!v) return ''
  try {
    const u = new URL(v)
    const path = u.pathname.replace(/\/+$/, '')
    return `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}${path}${u.search}`
  } catch {
    // 不是绝对 URL（用户手滑填了个主机名）—— 退化成去尾斜杠 + 小写比较。
    return v.replace(/\/+$/, '').toLowerCase()
  }
}

/** 生成一个不撞车的条目 id：`divebuddy` → `divebuddy-2` → `divebuddy-3`… */
export function uniqueMcpId(existing: { id: string }[], base: string): string {
  const taken = new Set(existing.map((s) => s.id))
  if (!taken.has(base)) return base
  for (let i = 2; i < 1000; i += 1) {
    const id = `${base}-${i}`
    if (!taken.has(id)) return id
  }
  return `${base}-${Date.now().toString(36)}`
}

/**
 * 激活握手要打哪个端点。
 *
 * 已记录过端点的老用户沿用他自己那一条（不推翻既有配置）；
 * 没有记录就用内置的 DiveBuddy 知识库地址 —— 界面上不再让用户填。
 */
export function resolveLicenseEndpoint(plugin: FreedivingOsPlugin): string {
  const recorded = (plugin.data.license?.endpoint || '').trim()
  return recorded || DIVEBUDDY_MCP_ENDPOINT
}

/** 授权状态。 */
export type LicenseKind =
  /** 从未激活 */
  | 'unlicensed'
  /** 正在验证（用户手动点「激活」时） */
  | 'checking'
  /** 已激活，在离线宽限期内 */
  | 'active'
  /** 宽限期已过，需要联网复验 */
  | 'expired'
  /** 服务端拒绝了激活码 */
  | 'invalid'
  /** 验证过程出错（网络 / 服务端异常） */
  | 'error'

export type LicenseStatus = {
  kind: LicenseKind
  message: string
  /** 最近一次验证成功的时间 */
  verifiedAt: number | null
  /** 离线宽限到什么时候 */
  expiresAt: number | null
  /** 当前记录的端点（没激活过就是空串） */
  endpoint: string
}

/** 握手失败的分类。 */
export type LicenseFailureReason =
  /** 服务端说凭证不对（401/403） */
  | 'auth'
  /** HTTP 层出错 */
  | 'http'
  /** 服务端回了 JSON-RPC error */
  | 'server'
  /** 这压根不是 MCP 端点（200 但不是 MCP 响应） */
  | 'not-mcp'
  /** 连不上 */
  | 'network'

export type LicenseProbeResult =
  | { ok: true; serverName: string; protocolVersion: string }
  | {
      ok: false
      reason: LicenseFailureReason
      message: string
      status?: number
    }

/** 发一次 HTTP 请求 —— 抽出来是为了测试能换掉。 */
export type LicenseHttpProbe = (args: {
  url: string
  headers: Record<string, string>
  body: string
}) => Promise<{ status: number; text: string }>

/** 默认探针：走 Obsidian 的 requestUrl（绕开 CORS）。 */
const defaultHttpProbe: LicenseHttpProbe = async ({
  url,
  headers,
  body,
}) => {
  const res = await requestUrl({
    url,
    method: 'POST',
    headers,
    body,
    throw: false,
  })
  return { status: res.status, text: res.text || '' }
}

/** 错误文本脱敏：别把 token 带回界面或日志。 */
export function sanitizeLicenseText(s: string): string {
  return String(s || '')
    .replace(/Bearer\s+[A-Za-z0-9_\-./+=]+/gi, 'Bearer ***')
    .replace(/mcp_[A-Za-z0-9_-]+/g, 'mcp_***')
    .slice(0, 180)
}

function tryJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object') {
      return Array.isArray(parsed)
        ? ({
            batch: parsed,
          })
        : (parsed as Record<string, unknown>)
    }
  } catch {
    /* not JSON */
  }
  return null
}

/**
 * 从响应里抠出 JSON-RPC 消息。
 * 兼容两种：直接 JSON，或 SSE（`data:` 行）。
 */
export function parseJsonRpcPayload(
  text: string,
): Record<string, unknown> | null {
  const raw = (text || '').trim()
  if (!raw) return null
  if (raw.startsWith('{')) {
    const parsed = tryJson(raw)
    if (parsed) return parsed
  }
  if (raw.includes('data:')) {
    let last: string | null = null
    for (const line of raw.split('\n')) {
      const m = line.match(/^data:\s*(.+)$/)
      if (!m) continue
      last = m[1].trim()
    }
    if (!last || last === '[DONE]') return null
    const parsed = tryJson(last)
    if (parsed) return parsed
  }
  return tryJson(raw)
}

type RpcExtract =
  | { ok: true; result: Record<string, unknown> }
  | { ok: false; error: string }

/** 从 JSON-RPC 负载里取 result / error。 */
export function extractRpcResult(
  payload: Record<string, unknown> | null,
): RpcExtract {
  if (!payload) return { ok: false, error: '' }
  const batch = payload.batch
  if (Array.isArray(batch)) {
    for (const item of batch) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Record<string, unknown>
      if (rec.error) {
        const e = rec.error as Record<string, unknown>
        return {
          ok: false,
          error: sanitizeLicenseText(String(e?.message ?? 'unknown error')),
        }
      }
      if (rec.result && typeof rec.result === 'object') {
        return { ok: true, result: rec.result as Record<string, unknown> }
      }
    }
    return { ok: false, error: '' }
  }
  if (payload.error) {
    const e = payload.error as Record<string, unknown>
    return {
      ok: false,
      error: sanitizeLicenseText(String(e?.message ?? 'unknown error')),
    }
  }
  if (payload.result && typeof payload.result === 'object') {
    return { ok: true, result: payload.result as Record<string, unknown> }
  }
  return { ok: false, error: '' }
}

/**
 * 对端点做一次 MCP `initialize` 握手。
 *
 * 判定有效的条件是**两件事同时成立**：
 * - HTTP 2xx；
 * - 响应里能解析出 JSON-RPC 的 `result`。
 *
 * 只看状态码是不够的 —— 站点根路径也会返回 200 HTML，那不是 MCP。
 */
export async function probeLicenseEndpoint(args: {
  url: string
  authorization: string
  clientVersion?: string
  probe?: LicenseHttpProbe
}): Promise<LicenseProbeResult> {
  const url = (args.url || '').trim()
  if (!url) {
    return { ok: false, reason: 'not-mcp', message: '请填写 MCP 端点地址' }
  }
  let parsedUrl: URL
  try {
    parsedUrl = new URL(url)
  } catch {
    return { ok: false, reason: 'not-mcp', message: '端点地址不是合法的 URL' }
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return {
      ok: false,
      reason: 'not-mcp',
      message: '端点地址必须是 http:// 或 https://',
    }
  }

  const body = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: LICENSE_PROTOCOL,
      capabilities: {},
      clientInfo: {
        name: 'freediving-os',
        version: args.clientVersion || 'freediving-os',
      },
    },
  })

  const probe = args.probe ?? defaultHttpProbe
  let res: { status: number; text: string }
  try {
    res = await probe({
      url,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: args.authorization,
      },
      body,
    })
  } catch (e) {
    return {
      ok: false,
      reason: 'network',
      message: `连不上端点：${sanitizeLicenseText(
        e instanceof Error ? e.message : String(e),
      )}`,
    }
  }

  const status = Number(res.status) || 0
  if (status === 401 || status === 403) {
    return {
      ok: false,
      reason: 'auth',
      message: '激活码无效或已被吊销',
      status,
    }
  }
  if (status < 200 || status >= 300) {
    return {
      ok: false,
      reason: 'http',
      message: `端点返回 HTTP ${status}`,
      status,
    }
  }

  const payload = parseJsonRpcPayload(res.text)
  const rpc = extractRpcResult(payload)
  if (!rpc.ok) {
    if (rpc.error) {
      return {
        ok: false,
        reason: 'server',
        message: `端点拒绝了握手：${rpc.error}`,
        status,
      }
    }
    return {
      ok: false,
      reason: 'not-mcp',
      message: '这个地址返回的不是 MCP 响应（200 但没有 JSON-RPC result）',
      status,
    }
  }
  const info = rpc.result
  const serverInfo = (info.serverInfo ?? {}) as Record<string, unknown>
  return {
    ok: true,
    serverName: typeof serverInfo.name === 'string' ? serverInfo.name : '',
    protocolVersion:
      typeof info.protocolVersion === 'string' ? info.protocolVersion : '',
  }
}

/**
 * 规范化激活码：摘掉粘贴时带的认证方案前缀（`Bearer ` / `Token ` …）。
 *
 * 只认**已知**的方案名 —— 不能用「首段像单词就当方案」那种启发式：
 * 激活码本身若含空格，会被误判成已经带了方案，反而把 token 截断。
 */
const KNOWN_SCHEME_RE = /^(Bearer|Basic|Token)\s+/i

export function normalizeLicenseCode(raw: string): string {
  const v = (raw || '').trim()
  return v.replace(KNOWN_SCHEME_RE, '').trim()
}

/**
 * 拼 Authorization 头。
 *
 * 激活码是**裸 token**，方案由插件后台加 —— 所以这里无条件补 `Bearer `，
 * 不复用「看着像方案就不加」的启发式（那样含空格的 token 会漏掉前缀）。
 */
export function licenseAuthHeader(token: string): string {
  const v = (token || '').trim()
  if (!v) return ''
  return KNOWN_SCHEME_RE.test(v) ? v : `Bearer ${v}`
}

/* ------------------------------------------------------------------ */
/* 内部写入豁免                                                          */
/* ------------------------------------------------------------------ */

let internalDepth = 0

/**
 * 内部写入豁免：种子内容（首次启动的示范工程、能力点模板、锦囊种子等）
 * 不受授权限制 —— 否则新用户打开插件看到的是空库，不是「只读演示」。
 *
 * 只有插件自己调用才用得上；用户发起的写入一律要过闸。
 *
 * 注意：计数器是**模块全局**的，豁免范围是整个 async 上下文。
 * 所以只在启动播种这种「不可能有用户操作并发」的场合用；
 * 别拿它包住任何会等用户输入的流程。
 */
export async function internalWrite<T>(fn: () => Promise<T> | T): Promise<T> {
  internalDepth += 1
  try {
    return await fn()
  } finally {
    internalDepth -= 1
  }
}

/** 当前是否在内部写入上下文里。 */
export function inInternalWrite(): boolean {
  return internalDepth > 0
}

/* ------------------------------------------------------------------ */
/* 闸门                                                                  */
/* ------------------------------------------------------------------ */

/**
 * 动作 → 文案键。放在这里而不是各调用点，是为了让「拼错动作名」变成编译错误，
* 也让中英文案只维护一份。
 */
const ACTION_LABEL_KEYS = {
  newTemplate: 'license.actions.newTemplate',
  newProject: 'license.actions.newProject',
  newSession: 'license.actions.newSession',
  writeSession: 'license.actions.writeSession',
  newFeeling: 'license.actions.newFeeling',
  moveFeeling: 'license.actions.moveFeeling',
  hatchFeeling: 'license.actions.hatchFeeling',
  newReview: 'license.actions.newReview',
  writeReview: 'license.actions.writeReview',
  writeDiveLog: 'license.actions.writeDiveLog',
  updateDiveSite: 'license.actions.updateDiveSite',
  saveSiteWeather: 'license.actions.saveSiteWeather',
  enrichWeather: 'license.actions.enrichWeather',
  linkDiveLog: 'license.actions.linkDiveLog',
  deleteDiveLog: 'license.actions.deleteDiveLog',
  saveCategories: 'license.actions.saveCategories',
  newNotebookNote: 'license.actions.newNotebookNote',
  saveNotebookNote: 'license.actions.saveNotebookNote',
  deleteNotebookNote: 'license.actions.deleteNotebookNote',
  updateAnnotation: 'license.actions.updateAnnotation',
  syncAnnotations: 'license.actions.syncAnnotations',
  importShelf: 'license.actions.importShelf',
  extractCover: 'license.actions.extractCover',
  ensureCover: 'license.actions.ensureCover',
  saveReading: 'license.actions.saveReading',
  saveAnnotations: 'license.actions.saveAnnotations',
  cacheDict: 'license.actions.cacheDict',
  cacheQa: 'license.actions.cacheQa',
} as const

/** 会被闸门拦住的动作。 */
export type LicenseAction = keyof typeof ACTION_LABEL_KEYS

let currentLicense: FoLicense | null = null

/** 注册当前插件的授权实例（构造时自动完成）。 */
export function registerLicense(instance: FoLicense): void {
  currentLicense = instance
}

/**
 * 写入口的闸门。
 *
 * 没注册实例时放行 —— 那只可能发生在单测里，插件运行时 `FoLicense`
 * 一构造就注册了，不会出现「插件活着但闸门没生效」。
 *
 * `quiet` 用于后台自动写（缓存、阅读进度这类）—— 被拦就安静地跳过，
 * 不弹提示打扰用户。
 */
export function licenseGate(
  action: LicenseAction,
  opts?: { quiet?: boolean },
): boolean {
  if (!currentLicense) return true
  return currentLicense.requireAction(t(ACTION_LABEL_KEYS[action]), opts)
}

/* ------------------------------------------------------------------ */
/* 授权实例                                                              */
/* ------------------------------------------------------------------ */

function formatDay(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

type Listener = (status: LicenseStatus) => void

export class FoLicense {
  private listeners = new Set<Listener>()
  /** 激活码（内存里，不落盘）。 */
  private token: string | null = null
  private tokenLoaded = false
  /** 同一条提示别连着弹。 */
  private noticeAt = 0

  status: LicenseStatus = {
    kind: 'unlicensed',
    message: t('license.unlicensed'),
    verifiedAt: null,
    expiresAt: null,
    endpoint: '',
  }

  constructor(private plugin: FreedivingOsPlugin) {
    registerLicense(this)
  }

  /* ---------------- 状态 ---------------- */

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    fn(this.status)
    return () => this.listeners.delete(fn)
  }

  private setStatus(next: LicenseStatus): void {
    this.status = next
    for (const fn of [...this.listeners]) {
      try {
        fn(next)
      } catch {
        /* ignore */
      }
    }
  }

  private get record(): FoLicenseRecord | null {
    return this.plugin.data.license ?? null
  }

  /** 从 data.json 读回记录，算出当前状态。启动时调用一次。 */
  hydrate(): void {
    const rec = this.record
    this.tokenLoaded = false
    this.token = null
    if (!rec) {
      this.setStatus({
        kind: 'unlicensed',
        message: t('license.unlicensed'),
        verifiedAt: null,
        expiresAt: null,
        endpoint: '',
      })
      return
    }
    const token = this.readToken(rec.keyRef)
    if (!token) {
      // 记录跟着 vault 同步，密钥留在本机 —— 换设备就得在这台机器上重新激活。
      this.setStatus({
        kind: 'unlicensed',
        message: t('license.needReactivate'),
        verifiedAt: rec.verifiedAt,
        expiresAt: rec.verifiedAt + LICENSE_GRACE_MS,
        endpoint: rec.endpoint,
      })
      return
    }
    // 升级到「激活即生成条目」之后，老用户的库里可能还没有那条 —— 补上。
    // 服务端已经拒绝过的授权不生成条目：那条密钥连不上。
    if (!rec.rejectedAt && this.syncMcpEntry(rec.endpoint, rec.keyRef, token)) {
      void this.plugin.saveSettings()
    }
    this.setStatus(this.statusFor(rec))
  }

  /**
   * 把激活端点落成一条 MCP 服务器条目。
   *
   * 激活之后用户不需要再自己拼端点与请求头 —— 授权页填的地址直接变成
   * 「MCP」面板里的一条 DiveBuddy 条目。`Authorization` **直接引用激活码
   * 那一格**（同一份密文，不存第二份）。
   *
   * 落法：
   * - 同端点（URL 归一后相同）已有条目 → 复用，不重复添加；
   * - 那条还没有 `Authorization` → 补上激活码引用（**用户自己填过的不覆盖**）；
   * - 那条已经有 `Authorization`，但存的**就是激活码这一份** → 改成直接引用
   *   激活码那一格（同一份密文不留两份；以后换激活码，两边一起变）；
   * - 都没有 → 新建一条（id `divebuddy`、name `DiveBuddy`、http、启用）。
   *
   * 复用时**不动**那条原有的名字与启用状态 —— 那是用户的配置，插件不越权改。
   *
   * 返回 true 表示配置变了，调用方要 `saveSettings()`。
   */
  private syncMcpEntry(
    endpoint: string,
    keyRef: string,
    token?: string | null,
  ): boolean {
    const url = (endpoint || '').trim()
    if (!url || !keyRef) return false
    const servers = this.plugin.data.mcpServers || []
    const target = normalizeMcpUrl(url)
    const existing = servers.find(
      (s) => s.transport !== 'stdio' && normalizeMcpUrl(s.url) === target,
    )
    if (existing) {
      const headers = existing.headers || {}
      const authKey = Object.keys(headers).find(
        (k) => k.trim().toLowerCase() === 'authorization',
      )
      if (!authKey) {
        existing.headers = { ...headers, Authorization: keyRef }
        this.plugin.data.mcpServers = servers
        return true
      }
      const current = headers[authKey]
      if (current === keyRef) return false
      // 用户自己填的凭据不覆盖。
      // 但如果它存的**就是激活码这一份**（同一个值），那就改成直接引用
      // 激活码那一格 —— 同一份密文不留两份。
      if (isSecretRef(current)) {
        const stored = this.readToken(current)
        const licensed = token ?? this.readToken(keyRef)
        if (stored && licensed && stored === licensed) {
          existing.headers = { ...headers, [authKey]: keyRef }
          this.plugin.data.mcpServers = servers
          return true
        }
      }
      return false
    }
    servers.push({
      id: uniqueMcpId(servers, 'divebuddy'),
      name: 'DiveBuddy',
      enabled: true,
      transport: 'http',
      url,
      command: '',
      args: [],
      headers: { Authorization: keyRef },
    })
    this.plugin.data.mcpServers = servers
    return true
  }

  private statusFor(rec: FoLicenseRecord): LicenseStatus {
    const now = Date.now()
    const expiresAt = rec.verifiedAt + LICENSE_GRACE_MS
    if (rec.rejectedAt) {
      return {
        kind: 'invalid',
        message: t('license.invalid'),
        verifiedAt: rec.verifiedAt,
        expiresAt,
        endpoint: rec.endpoint,
      }
    }
    if (now >= expiresAt) {
      return {
        kind: 'expired',
        message: t('license.expired'),
        verifiedAt: rec.verifiedAt,
        expiresAt,
        endpoint: rec.endpoint,
      }
    }
    return {
      kind: 'active',
      message: t('license.active', { date: formatDay(expiresAt) }),
      verifiedAt: rec.verifiedAt,
      expiresAt,
      endpoint: rec.endpoint,
    }
  }

  /** 读密钥存储里的激活码。读不到返回 null（不抛）。 */
  private readToken(ref: string): string | null {
    if (!ref) return null
    try {
      const value = readSecretRefValue(this.plugin.app, ref)
      return value && value.trim() ? value.trim() : null
    } catch {
      return null
    }
  }

  private ensureToken(): string | null {
    if (!this.tokenLoaded) {
      const rec = this.record
      this.token = rec ? this.readToken(rec.keyRef) : null
      this.tokenLoaded = true
    }
    return this.token
  }

  /**
   * 现在能不能写。
   *
   * 三个条件缺一不可：有过验证记录、密钥在这台机器上读得到、还在 30 天宽限期内。
   * 服务端明确拒绝过（`rejectedAt`）的一律不行。
   */
  isActive(): boolean {
    const rec = this.record
    if (!rec) return false
    if (rec.rejectedAt) return false
    if (!this.ensureToken()) return false
    return Date.now() < rec.verifiedAt + LICENSE_GRACE_MS
  }

  /** 闸门本体：能不能做这个动作。 */
  requireAction(action: string, opts?: { quiet?: boolean }): boolean {
    if (this.isActive()) return true
    if (inInternalWrite()) return true
    if (!opts?.quiet) this.notifyLocked(action)
    return false
  }

  private notifyLocked(action: string): void {
    const now = Date.now()
    if (now - this.noticeAt < 3000) return
    this.noticeAt = now
    const doc = activeDocument
    const msg = doc.createDocumentFragment()
    msg.append(
      doc.createTextNode(t('license.lockedNotice', { action })),
    )
    const go = doc.createElement('button')
    go.type = 'button'
    go.className = 'fo-license-notice__go'
    go.textContent = t('license.openLicense')
    go.addEventListener('click', () => {
      this.plugin.openLicenseSettings()
    })
    msg.append(go)
    new Notice(msg, 0)
  }

  /* ---------------- 激活 / 复验 ---------------- */

  /**
   * 用激活码握手验证，成功后把码存进密钥存储、记录写进 data.json。
   * 失败不动任何现有状态（原来有效的授权不会被一次失败验证清掉）。
   *
   * 端点不用用户填：默认打内置的 DiveBuddy 知识库地址
   * （见 `src/divebuddy.ts`）；已记录过端点的老用户沿用他自己那一条。
   */
  async activate(
    code: string,
    opts?: { probe?: LicenseHttpProbe; endpoint?: string },
  ): Promise<LicenseProbeResult> {
    const url = (opts?.endpoint || resolveLicenseEndpoint(this.plugin)).trim()
    const raw = (code || '').trim()
    if (!url) {
      const result: LicenseProbeResult = {
        ok: false,
        reason: 'not-mcp',
        message: t('license.needEndpoint'),
      }
      this.setStatus({ ...this.status, kind: 'error', message: result.message })
      return result
    }
    if (!raw) {
      const result: LicenseProbeResult = {
        ok: false,
        reason: 'auth',
        message: t('license.needCode'),
      }
      this.setStatus({ ...this.status, kind: 'error', message: result.message })
      return result
    }

    // 钥匙串里只放原始 token —— 认证方案在发送时后台拼。
    const token = normalizeLicenseCode(raw)
    const authorization = licenseAuthHeader(token)

    this.setStatus({ ...this.status, kind: 'checking', message: t('license.checking') })

    const result = await probeLicenseEndpoint({
      url,
      authorization,
      clientVersion: this.plugin.manifest.version,
      probe: opts?.probe,
    })

    if (!result.ok) {
      const kind: LicenseKind = result.reason === 'auth' ? 'invalid' : 'error'
      this.setStatus({
        ...this.status,
        kind,
        message: result.message,
        endpoint: url,
      })
      return result
    }

    const backend = secretBackend(this.plugin.app)
    if (backend === 'none') {
      const message = t('license.noSecretStore')
      this.setStatus({ ...this.status, kind: 'error', message })
      return { ok: false, reason: 'network', message }
    }

    let keyRef: string
    try {
      keyRef = writeSecret(this.plugin.app, backend, LICENSE_SLOT, token)
    } catch (e) {
      const message = t('license.storeFailed', {
        detail: sanitizeLicenseText(
          e instanceof Error ? e.message : String(e),
        ),
      })
      this.setStatus({ ...this.status, kind: 'error', message })
      return { ok: false, reason: 'network', message }
    }

    const record: FoLicenseRecord = {
      verifiedAt: Date.now(),
      endpoint: url,
      keyRef,
    }
    this.plugin.data.license = record
    this.token = token
    this.tokenLoaded = true
    // 激活成功 → 把端点落成一条 MCP 服务器条目（面板不再让用户自己拼端点）
    this.syncMcpEntry(url, keyRef, token)
    await this.plugin.saveSettings()
    this.setStatus(this.statusFor(record))
    return result
  }

  /**
   * 用已存的激活码重新验证一次。
   *
   * - 成功 → 刷新 `verifiedAt`，离线宽限期重新起算；
   * - 服务端拒绝（401/403）→ 记下 `rejectedAt`，立刻降级；
   * - 网络 / 服务端异常 → **不降级**，宽限期内照常可用（这正是宽限的意义）。
   */
  async revalidate(opts?: {
    silent?: boolean
    probe?: LicenseHttpProbe
  }): Promise<LicenseProbeResult | null> {
    const rec = this.record
    if (!rec) return null
    const token = this.ensureToken()
    if (!token) {
      this.hydrate()
      return null
    }
    const authorization = licenseAuthHeader(token)
    const result = await probeLicenseEndpoint({
      url: rec.endpoint,
      authorization,
      clientVersion: this.plugin.manifest.version,
      probe: opts?.probe,
    })

    if (result.ok) {
      const next: FoLicenseRecord = {
        verifiedAt: Date.now(),
        endpoint: rec.endpoint,
        keyRef: rec.keyRef,
      }
      this.plugin.data.license = next
      await this.plugin.saveSettings()
      this.setStatus(this.statusFor(next))
      return result
    }

    if (result.reason === 'auth') {
      const next: FoLicenseRecord = {
        verifiedAt: rec.verifiedAt,
        endpoint: rec.endpoint,
        keyRef: rec.keyRef,
        rejectedAt: Date.now(),
      }
      this.plugin.data.license = next
      await this.plugin.saveSettings()
      this.setStatus(this.statusFor(next))
      if (!opts?.silent) new Notice(result.message)
      return result
    }

    // 网络类失败：保持原状，只把提示挂上。
    this.setStatus({
      ...this.statusFor(rec),
      message: result.message,
    })
    if (!opts?.silent) new Notice(result.message)
    return result
  }

  /* ---------------- 定时复验 ---------------- */

  /** 启动后每 24 小时静默复验一次。 */
  scheduleAutoCheck(): void {
    const tick = () => {
      void this.maybeRevalidate()
    }
    this.plugin.registerInterval(
      window.setInterval(tick, LICENSE_RECHECK_MS),
    )
    // 启动后先跑一次（等几秒，别跟 Obsidian 启动抢网络）。
    this.plugin.registerInterval(
      window.setTimeout(tick, 5000),
    )
  }

  /** 距上次验证超过 24 小时才复验。 */
  private async maybeRevalidate(): Promise<void> {
    const rec = this.record
    if (!rec) return
    if (rec.rejectedAt) return
    if (Date.now() - rec.verifiedAt < LICENSE_RECHECK_MS) return
    await this.revalidate({ silent: true })
  }
}
