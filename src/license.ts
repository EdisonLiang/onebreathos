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
import type FreedivingOsPlugin from './main'
import {
  readSecretRefValue,
  resolveHeaderSecrets,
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
    .replace(/mcp_[A-Za-z0-9_\-]+/g, 'mcp_***')
    .slice(0, 180)
}

function tryJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object') {
      return Array.isArray(parsed)
        ? ({
            batch: parsed,
          } as unknown as Record<string, unknown>)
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
    this.setStatus(this.statusFor(rec))
  }

  private statusFor(rec: FoLicenseRecord): LicenseStatus {
    const expiresAt = rec.verifiedAt + LICENSE_GRACE_MS
    const now = Date.now()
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
    const doc = document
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
   * 用**已配置的 MCP 服务器**直接激活：端点取服务器 URL，激活码取它
   * 已经存在钥匙串里的 Authorization 头。
   *
   * 这样用户不用把密钥抄进输入框 —— 密钥全程待在钥匙串里，界面上不出现。
   * 前提是那台服务器的密钥本身有效（就是 DiveBuddy token）。
   */
  async activateFromConfiguredMcp(opts?: {
    probe?: LicenseHttpProbe
  }): Promise<LicenseProbeResult | null> {
    const server = (this.plugin.data.mcpServers || []).find(
      (s) =>
        s.enabled &&
        (s.transport === 'http' || s.transport === 'sse') &&
        (s.url || '').trim(),
    )
    if (!server) return null
    let authorization: string
    try {
      const headers = resolveHeaderSecrets(this.plugin.app, {
        ...(server.headers || {}),
      })
      authorization = headers.Authorization || ''
    } catch {
      return null
    }
    if (!authorization) return null
    // 头里可能是 "Bearer xxx"，摘掉方案留裸 token。
    const token = authorization.replace(/^\s*Bearer\s+/i, '').trim()
    if (!token) return null
    return this.activate(server.url.trim(), token, opts)
  }

  /**
   * 用激活码握手验证，成功后把码存进密钥存储、记录写进 data.json。
   * 失败不动任何现有状态（原来有效的授权不会被一次失败验证清掉）。
   */
  async activate(
    endpoint: string,
    code: string,
    opts?: { probe?: LicenseHttpProbe },
  ): Promise<LicenseProbeResult> {
    const url = (endpoint || '').trim()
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

  /** 停用：清掉记录与密钥存储里的激活码。 */
  async deactivate(): Promise<void> {
    const rec = this.record
    if (rec) {
      try {
        const backend = secretBackend(this.plugin.app)
        if (backend === 'obsidian') {
          const { deleteObsidianSecret } = await import('./obsidianSecret')
          deleteObsidianSecret(this.plugin.app, LICENSE_SLOT.id)
        } else if (backend === 'macos') {
          const { deleteKeychainItem } = await import('./keychain')
          deleteKeychainItem(LICENSE_SLOT.service, LICENSE_SLOT.account)
        }
      } catch {
        /* 删不掉也不影响 —— 记录已经清了 */
      }
    }
    this.plugin.data.license = null
    this.token = null
    this.tokenLoaded = true
    await this.plugin.saveSettings()
    this.setStatus({
      kind: 'unlicensed',
      message: t('license.unlicensed'),
      verifiedAt: null,
      expiresAt: null,
      endpoint: '',
    })
  }

  /* ---------------- 定时复验 ---------------- */

  /** 启动后每 24 小时静默复验一次。 */
  scheduleAutoCheck(): void {
    const tick = () => {
      void this.maybeRevalidate()
    }
    this.plugin.registerInterval(
      window.setInterval(tick, LICENSE_RECHECK_MS) as unknown as number,
    )
    // 启动后先跑一次（等几秒，别跟 Obsidian 启动抢网络）。
    this.plugin.registerInterval(
      window.setTimeout(tick, 5000) as unknown as number,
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
