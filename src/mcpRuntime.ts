import { FileSystemAdapter, requestUrl } from 'obsidian'
import type FreedivingOsPlugin from './main'
import type { McpServerConfig, McpTransport } from './types'
import { McpAuthError } from './authErrors'
import { resolveHeaderSecrets } from './secretStore'
import { desktopChildProcess, desktopProcess } from './nodeBridge'
import { fmStr } from './frontmatter'
import { t } from './i18n'

export type McpConnStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'error'
  | 'disconnected'

export type McpToolInfo = {
  name: string
  description?: string
}

export type McpSessionState = {
  serverId: string
  status: McpConnStatus
  error: string | null
  tools: McpToolInfo[]
  connectedAt: string | null
  transport: McpTransport | null
}

/**
 * SSE endpoint 等待器。
 *
 * endpointWait 在 Promise executor 里赋值，TypeScript 的控制流分析会把它
 * 在闭包外窄化成 null（`?.` 分支变成 never）。走参数化 helper 把窄化挡在
 * 外面，运行时行为完全不变。
 */
type EndpointWaiter = {
  resolve: (u: string) => void
  reject: (e: Error) => void
}

function settleEndpoint(w: EndpointWaiter | null, url: string): void {
  w?.resolve(url)
}

function failEndpoint(w: EndpointWaiter | null, err: Error): void {
  w?.reject(err)
}

type JsonRpcId = string | number
type JsonRpcReq = {
  jsonrpc: '2.0'
  id?: JsonRpcId
  method: string
  params?: unknown
}
type JsonRpcRes = {
  jsonrpc: '2.0'
  id?: JsonRpcId
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

type Pending = {
  resolve: (v: unknown) => void
  reject: (e: Error) => void
}

const PROTOCOL = '2024-11-05'

/**
 * HTTP 传输没有内置超时。服务端挂住（连接不关、响应不落）时，
 * requestUrl 会一直等下去 —— 界面表现就是「点了没反应、按钮一直转」。
 * 词库同步一次要发 5 个请求，任何一个挂住都会把整个同步拖住，
 * 所以这里给一道硬超时：超时按错误抛出来，让界面能提示、能重试。
 * 实测最慢的一次（wiki_index，约 380 KB）2.5 秒，30 秒留足余量。
 */
const MCP_HTTP_TIMEOUT_MS = 30000

function withHttpTimeout<T>(p: Promise<T>, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), MCP_HTTP_TIMEOUT_MS)
    p.then(
      (v) => {
        window.clearTimeout(timer)
        resolve(v)
      },
      (e) => {
        window.clearTimeout(timer)
        reject(e instanceof Error ? e : new Error(String(e)))
      },
    )
  })
}

function emptyState(serverId: string): McpSessionState {
  return {
    serverId,
    status: 'idle',
    error: null,
    tools: [],
    connectedAt: null,
    transport: null,
  }
}

/**
 * 移动端能不能起本地进程。
 *
 * stdio 传输要 spawn 一个本地 MCP 服务器进程 —— 移动端没有 Node，
 * 也就没有子进程，这条路在移动端**不存在**。这里提前拦住并说清楚，
 * 而不是等 spawn 抛一个看不懂的错。
 */
export function stdioSupported(): boolean {
  return desktopChildProcess() !== null
}

function pluginAbsDir(plugin: FreedivingOsPlugin): string | null {
  const adapter = plugin.app.vault.adapter
  if (!(adapter instanceof FileSystemAdapter)) return null
  // 配置目录可能被用户改名 —— 用 vault.configDir 拼插件目录，绝不写死 .obsidian
  const configDir = plugin.app.vault.configDir
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
  const dir = plugin.manifest.dir
  if (dir && dir.includes('/')) {
    const base = adapter.getBasePath().replace(/\\/g, '/').replace(/\/+$/, '')
    return `${base}/${dir}`
  }
  return `${configDir}/plugins/${plugin.manifest.id}`
}

/** Resolve {{plugin}} token in command/args/url to plugin absolute dir. */
export function resolveMcpTokens(
  plugin: FreedivingOsPlugin,
  value: string,
): string {
  const dir = pluginAbsDir(plugin)
  if (!dir) return value
  return value.replace(/\{\{plugin\}\}/g, dir)
}

abstract class McpTransportSession {
  protected nextId = 1
  protected pending = new Map<JsonRpcId, Pending>()
  abstract connect(): Promise<void>
  abstract disconnect(): Promise<void>
  abstract request(method: string, params?: unknown): Promise<unknown>

  protected allocId(): number {
    return this.nextId++
  }

  protected settle(msg: JsonRpcRes) {
    if (msg.id === undefined || msg.id === null) return
    const p = this.pending.get(msg.id)
    if (!p) return
    this.pending.delete(msg.id)
    if (msg.error) {
      p.reject(new Error(msg.error.message || `RPC ${msg.error.code}`))
    } else {
      p.resolve(msg.result)
    }
  }
}

/** stdio: spawn command, NDJSON JSON-RPC on stdin/stdout. */
class StdioSession extends McpTransportSession {
  private child: {
    stdin: { write: (s: string) => void; end?: () => void }
    stdout: { on: (ev: string, cb: (d: Buffer | string) => void) => void }
    stderr: { on: (ev: string, cb: (d: Buffer | string) => void) => void }
    kill: (sig?: string) => void
    on: (ev: string, cb: (...a: unknown[]) => void) => void
  } | null = null
  private buf = ''
  private closed = false

  constructor(
    private command: string,
    private args: string[],
  ) {
    super()
  }

  async connect(): Promise<void> {
    const cp = desktopChildProcess()
    if (!cp) {
      throw new Error(t('mcp.stdioMobile'))
    }
    this.child = cp.spawn(this.command, this.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...processEnv() },
      shell: false,
    })
    if (!this.child) throw new Error('spawn failed')

    this.child.stdout.on('data', (d) => {
      this.buf += String(d)
      let idx
      while ((idx = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, idx).trim()
        this.buf = this.buf.slice(idx + 1)
        if (!line) continue
        try {
          this.settle(JSON.parse(line) as JsonRpcRes)
        } catch {
          /* ignore non-json */
        }
      }
    })
    this.child.stderr.on('data', () => {
      /* keep stderr flowing; surface via request timeouts if needed */
    })
    this.child.on('exit', () => {
      this.closed = true
      for (const [, p] of this.pending) {
        p.reject(new Error('MCP process exited'))
      }
      this.pending.clear()
    })
    this.child.on('error', (err: unknown) => {
      const e = err instanceof Error ? err : new Error(String(err))
      for (const [, p] of this.pending) p.reject(e)
      this.pending.clear()
    })
  }

  async disconnect(): Promise<void> {
    this.closed = true
    try {
      this.child?.kill('SIGTERM')
    } catch {
      /* ignore */
    }
    this.child = null
    for (const [, p] of this.pending) p.reject(new Error('disconnected'))
    this.pending.clear()
  }

  request(method: string, params?: unknown): Promise<unknown> {
    if (this.closed || !this.child) {
      return Promise.reject(new Error('stdio session closed'))
    }
    const id = this.allocId()
    const req: JsonRpcReq = { jsonrpc: '2.0', id, method, params }
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`timeout: ${method}`))
      }, 20000)
      this.pending.set(id, {
        resolve: (v) => {
          window.clearTimeout(timer)
          resolve(v)
        },
        reject: (e) => {
          window.clearTimeout(timer)
          reject(e)
        },
      })
      try {
        this.child!.stdin.write(JSON.stringify(req) + '\n')
      } catch (e) {
        window.clearTimeout(timer)
        this.pending.delete(id)
        reject(e instanceof Error ? e : new Error(String(e)))
      }
    })
  }

  notify(method: string, params?: unknown) {
    if (!this.child) return
    const req: JsonRpcReq = { jsonrpc: '2.0', method, params }
    try {
      this.child.stdin.write(JSON.stringify(req) + '\n')
    } catch {
      /* ignore */
    }
  }
}

function processEnv(): Record<string, string> {
  const proc = desktopProcess()
  return { ...(proc?.env || {}) }
}

/** HTTP: JSON-RPC POST round-trips (streamable-http / simple JSON). */
class HttpSession extends McpTransportSession {
  private sessionHeader: string | null = null

  constructor(
    private url: string,
    private extraHeaders: Record<string, string> = {},
  ) {
    super()
  }

  private baseHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...this.extraHeaders,
    }
    if (this.sessionHeader) headers['Mcp-Session-Id'] = this.sessionHeader
    return headers
  }

  async connect(): Promise<void> {
    /* lazy — first request establishes session */
  }

  async disconnect(): Promise<void> {
    this.sessionHeader = null
    for (const [, p] of this.pending) p.reject(new Error('disconnected'))
    this.pending.clear()
  }

  async request(method: string, params?: unknown): Promise<unknown> {
    const id = this.allocId()
    const body: JsonRpcReq = { jsonrpc: '2.0', id, method, params }
    const res = await withHttpTimeout(
      requestUrl({
        url: this.url,
        method: 'POST',
        headers: this.baseHeaders(),
        body: JSON.stringify(body),
        throw: false,
      }),
      `timeout: ${method}`,
    )
    const sid =
      res.headers?.['mcp-session-id'] ||
      res.headers?.['Mcp-Session-Id'] ||
      null
    if (typeof sid === 'string' && sid) this.sessionHeader = sid

    const text = (res.text || '').trim()
    if (res.status >= 400) {
      // Never echo Authorization / bearer material from bodies
      const detail = sanitizeErrText(text.slice(0, 180))
      // 401/403 = 服务端说凭证不对 —— 界面要显示「未授权」
      if (res.status === 401 || res.status === 403) {
        throw new McpAuthError(res.status, detail)
      }
      throw new Error(`HTTP ${res.status}: ${detail}`)
    }
    // SSE-style body: pick last data: JSON line
    if (text.includes('data:')) {
      const lines = text.split('\n')
      let last: JsonRpcRes | null = null
      for (const line of lines) {
        const m = line.match(/^data:\s*(.+)$/)
        if (!m) continue
        try {
          last = JSON.parse(m[1]) as JsonRpcRes
        } catch {
          /* skip */
        }
      }
      if (last) {
        if (last.error) throw new Error(sanitizeErrText(last.error.message))
        return last.result
      }
    }
    let parsed: JsonRpcRes
    try {
      parsed = JSON.parse(text) as JsonRpcRes
    } catch {
      throw new Error(`Bad HTTP JSON: ${sanitizeErrText(text.slice(0, 120))}`)
    }
    if (parsed.error) throw new Error(sanitizeErrText(parsed.error.message))
    return parsed.result
  }

  async notify(method: string, params?: unknown) {
    try {
      await requestUrl({
        url: this.url,
        method: 'POST',
        headers: this.baseHeaders(),
        body: JSON.stringify({ jsonrpc: '2.0', method, params }),
        throw: false,
      })
    } catch {
      /* notifications may 202 / empty */
    }
  }
}

function sanitizeErrText(s: string): string {
  return String(s || '')
    .replace(/Bearer\s+[A-Za-z0-9_\-./+=]+/gi, 'Bearer ***')
    .replace(/mcp_[A-Za-z0-9_-]+/g, 'mcp_***')
}

/**
 * SSE (legacy MCP): GET event-stream for `endpoint`, POST JSON-RPC to it.
 * Responses arrive as SSE `message` events (matched by id).
 *
 * 流式读取用 XMLHttpRequest，不用 fetch：Obsidian 的网络约定是「用 requestUrl
 * 代替 fetch」，而 requestUrl 会把整个 body 读完才返回 —— SSE 的连接本来就一直
 * 开着，等它结束等于永远等不到。XHR 的 onprogress 能增量拿到 responseText，
 * 效果一样。
 */
class SseSession extends McpTransportSession {
  private xhr: XMLHttpRequest | null = null
  private messageUrl: string | null = null
  private readerDone: Promise<void> | null = null

  constructor(
    private url: string,
    private extraHeaders: Record<string, string> = {},
  ) {
    super()
  }

  async connect(): Promise<void> {
    const xhr = new XMLHttpRequest()
    this.xhr = xhr
    xhr.open('GET', this.url, true)
    // 保证 responseText 一定能读（服务端偶尔会回 application/octet-stream）
    xhr.overrideMimeType('text/plain; charset=utf-8')
    xhr.setRequestHeader('Accept', 'text/event-stream')
    for (const [k, v] of Object.entries(this.extraHeaders)) {
      xhr.setRequestHeader(k, v)
    }

    let buf = ''
    let consumed = 0
    let endpointWait: EndpointWaiter | null = null
    const endpointPromise = new Promise<string>((resolve, reject) => {
      endpointWait = { resolve, reject }
      window.setTimeout(() => reject(new Error('SSE endpoint timeout')), 12000)
    })

    const fail = (e: unknown) => {
      const err = e instanceof Error ? e : new Error(String(e))
      failEndpoint(endpointWait, err)
      for (const [, p] of this.pending) p.reject(err)
      this.pending.clear()
    }

    const drain = () => {
      let text = ''
      try {
        text = xhr.responseText
      } catch {
        return
      }
      if (text.length <= consumed) return
      buf += text.slice(consumed)
      consumed = text.length
      let split: number
      while ((split = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, split)
        buf = buf.slice(split + 2)
        const event = parseSseBlock(block)
        if (event.event === 'endpoint' && event.data) {
          const abs = resolveUrl(this.url, event.data.trim())
          this.messageUrl = abs
          settleEndpoint(endpointWait, abs)
          endpointWait = null
        } else if (
          (event.event === 'message' || !event.event) &&
          event.data
        ) {
          try {
            this.settle(JSON.parse(event.data) as JsonRpcRes)
          } catch {
            /* ignore */
          }
        }
      }
    }

    this.readerDone = new Promise<void>((resolve) => {
      xhr.onreadystatechange = () => {
        // HEADERS_RECEIVED：这时候才拿得到状态码
        if (xhr.readyState !== 2) return
        if (xhr.status === 401 || xhr.status === 403) {
          fail(new McpAuthError(xhr.status, 'SSE open failed'))
          xhr.abort()
          return
        }
        if (xhr.status < 200 || xhr.status >= 300) {
          fail(new Error(`SSE open failed: HTTP ${xhr.status}`))
          xhr.abort()
          return
        }
        drain()
      }
      xhr.onprogress = () => drain()
      xhr.onload = () => {
        drain()
        resolve()
      }
      xhr.onerror = () => {
        fail(new Error('SSE open failed'))
        resolve()
      }
      xhr.onabort = () => resolve()
      xhr.send()
    })

    try {
      await endpointPromise
    } catch (e) {
      xhr.abort()
      throw e
    }
  }

  async disconnect(): Promise<void> {
    this.xhr?.abort()
    this.xhr = null
    this.messageUrl = null
    for (const [, p] of this.pending) p.reject(new Error('disconnected'))
    this.pending.clear()
    await this.readerDone?.catch(() => undefined)
  }

  request(method: string, params?: unknown): Promise<unknown> {
    if (!this.messageUrl) {
      return Promise.reject(new Error('SSE message endpoint missing'))
    }
    const id = this.allocId()
    const body: JsonRpcReq = { jsonrpc: '2.0', id, method, params }
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`timeout: ${method}`))
      }, 20000)
      this.pending.set(id, {
        resolve: (v) => {
          window.clearTimeout(timer)
          resolve(v)
        },
        reject: (e) => {
          window.clearTimeout(timer)
          reject(e)
        },
      })
      void requestUrl({
        url: this.messageUrl!,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...this.extraHeaders,
        },
        body: JSON.stringify(body),
        throw: false,
      }).then((res) => {
        // Some servers reply inline JSON instead of SSE message
        if (res.status >= 200 && res.status < 300 && res.text) {
          const text = res.text.trim()
          if (text.startsWith('{')) {
            try {
              const parsed = JSON.parse(text) as JsonRpcRes
              if (parsed.id === id) this.settle(parsed)
            } catch {
              /* wait for SSE */
            }
          }
        }
        if (res.status >= 400) {
          window.clearTimeout(timer)
          this.pending.delete(id)
          if (res.status === 401 || res.status === 403) {
            reject(new McpAuthError(res.status, 'SSE POST'))
            return
          }
          reject(new Error(`SSE POST ${res.status}`))
        }
      }, reject)
    })
  }

  async notify(method: string, params?: unknown) {
    if (!this.messageUrl) return
    try {
      await requestUrl({
        url: this.messageUrl,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...this.extraHeaders,
        },
        body: JSON.stringify({ jsonrpc: '2.0', method, params }),
        throw: false,
      })
    } catch {
      /* ignore */
    }
  }
}

function parseSseBlock(block: string): { event: string; data: string } {
  let event = ''
  const dataLines: string[] = []
  for (const raw of block.split('\n')) {
    const line = raw.replace(/\r$/, '')
    if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
  }
  return { event, data: dataLines.join('\n') }
}

function resolveUrl(base: string, pathOrUrl: string): string {
  try {
    return new URL(pathOrUrl, base).toString()
  } catch {
    return pathOrUrl
  }
}

type Live = {
  configId: string
  transport: McpTransportSession & {
    notify?: (m: string, p?: unknown) => void | Promise<void>
  }
  state: McpSessionState
}

/** Plugin-level MCP connection manager. */
export class McpRuntime {
  private lives = new Map<string, Live>()
  private listeners = new Set<() => void>()

  constructor(private plugin: FreedivingOsPlugin) {}

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit() {
    for (const fn of this.listeners) {
      try {
        fn()
      } catch {
        /* ignore */
      }
    }
  }

  getState(serverId: string): McpSessionState {
    return this.lives.get(serverId)?.state ?? emptyState(serverId)
  }

  isConnected(serverId: string): boolean {
    return this.getState(serverId).status === 'connected'
  }

  listStates(): McpSessionState[] {
    return this.plugin.data.mcpServers.map((s) => this.getState(s.id))
  }

  /**
   * JSON-RPC `tools/call`. Returns raw MCP tool result
   * (`{ content: [{ type, text }], isError? }`).
   */
  async callTool(
    serverId: string,
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<unknown> {
    const live = this.lives.get(serverId)
    if (!live || live.state.status !== 'connected') {
      throw new Error('MCP server not connected')
    }
    return live.transport.request('tools/call', {
      name,
      arguments: args,
    })
  }

  /** Flatten tool result content blocks to text (no secrets assumed). */
  toolText(result: unknown): string {
    if (!result || typeof result !== 'object') return fmStr(result)
    const r = result as {
      content?: Array<{ type?: string; text?: string }>
      isError?: boolean
    }
    if (Array.isArray(r.content)) {
      return r.content
        .map((c) => (typeof c?.text === 'string' ? c.text : JSON.stringify(c)))
        .join('\n')
    }
    return JSON.stringify(result)
  }

  async connect(serverId: string): Promise<McpSessionState> {
    const cfg = this.plugin.data.mcpServers.find((s) => s.id === serverId)
    if (!cfg) throw new Error('server not found')
    if (!cfg.enabled) throw new Error('server disabled')

    await this.disconnect(serverId, { silent: true })

    const state: McpSessionState = {
      ...emptyState(serverId),
      status: 'connecting',
      transport: cfg.transport,
    }
    this.lives.set(serverId, {
      configId: serverId,
      transport: null as unknown as McpTransportSession,
      state,
    })
    this.emit()

    try {
      const transport = await this.openTransport(cfg)
      const live = this.lives.get(serverId)!
      live.transport = transport

      await this.handshake(transport, cfg)
      const tools = await this.fetchTools(transport)

      live.state = {
        serverId,
        status: 'connected',
        error: null,
        tools,
        connectedAt: new Date().toISOString(),
        transport: cfg.transport,
      }
      this.emit()
      return live.state
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e))
      const live = this.lives.get(serverId)
      if (live) {
        try {
          await live.transport?.disconnect()
        } catch {
          /* ignore */
        }
        live.state = {
          serverId,
          status: 'error',
          error: err.message,
          tools: [],
          connectedAt: null,
          transport: cfg.transport,
        }
      }
      this.emit()
      throw err
    }
  }

  async disconnect(
    serverId: string,
    opts?: { silent?: boolean },
  ): Promise<void> {
    const live = this.lives.get(serverId)
    if (!live) return
    try {
      await live.transport.disconnect()
    } catch {
      /* ignore */
    }
    live.state = {
      ...emptyState(serverId),
      status: 'disconnected',
      transport: live.state.transport,
    }
    this.lives.delete(serverId)
    // Keep a disconnected snapshot for UI
    this.lives.set(serverId, {
      configId: serverId,
      transport: {
        connect: async () => undefined,
        disconnect: async () => undefined,
        request: async () => {
          throw new Error('disconnected')
        },
      } as unknown as McpTransportSession,
      state: live.state,
    })
    if (!opts?.silent) this.emit()
  }

  async disconnectAll(): Promise<void> {
    const ids = [...this.lives.keys()]
    for (const id of ids) await this.disconnect(id, { silent: true })
    this.emit()
  }

  async connectEnabled(): Promise<void> {
    for (const s of this.plugin.data.mcpServers) {
      if (!s.enabled) continue
      try {
        await this.connect(s.id)
      } catch {
        /* status already error */
      }
    }
  }

  async onunload() {
    const ids = [...this.lives.keys()]
    for (const id of ids) {
      const live = this.lives.get(id)
      try {
        await live?.transport.disconnect()
      } catch {
        /* ignore */
      }
    }
    this.lives.clear()
    this.listeners.clear()
  }

  private async openTransport(
    cfg: McpServerConfig,
  ): Promise<
    McpTransportSession & {
      notify?: (m: string, p?: unknown) => void | Promise<void>
    }
  > {
    if (cfg.transport === 'stdio') {
      const command = resolveMcpTokens(this.plugin, cfg.command.trim())
      const args = cfg.args.map((a) => resolveMcpTokens(this.plugin, a))
      if (!command) throw new Error('command required')
      const session = new StdioSession(command, args)
      await session.connect()
      return session
    }
    const url = resolveMcpTokens(this.plugin, cfg.url.trim())
    if (!url) throw new Error('url required')
    // 头里的 obsidian-secret:// / keychain:// 引用在连接这一刻才换成真实值 ——
    // 真实密钥不进 data.json
    const headers = resolveHeaderSecrets(this.plugin.app, { ...(cfg.headers || {}) })
    if (cfg.transport === 'http') {
      const session = new HttpSession(url, headers)
      await session.connect()
      return session
    }
    const session = new SseSession(url, headers)
    await session.connect()
    return session
  }

  private async handshake(
    transport: McpTransportSession & {
      notify?: (m: string, p?: unknown) => void | Promise<void>
    },
    cfg: McpServerConfig,
  ) {
    await transport.request('initialize', {
      protocolVersion: PROTOCOL,
      capabilities: {},
      clientInfo: {
        name: 'freediving-os',
        version: this.plugin.manifest.version,
      },
    })
    // initialized notification (no response / no id)
    if (transport instanceof StdioSession) {
      transport.notify('notifications/initialized')
    } else if (transport instanceof HttpSession) {
      await transport.notify('notifications/initialized')
    } else if (transport instanceof SseSession) {
      await transport.notify('notifications/initialized')
    }
    void cfg
  }

  private async fetchTools(
    transport: McpTransportSession,
  ): Promise<McpToolInfo[]> {
    const result = (await transport.request('tools/list', {})) as {
      tools?: Array<{ name?: string; description?: string }>
    }
    const tools = Array.isArray(result?.tools) ? result.tools : []
    return tools
      .filter((t) => t && typeof t.name === 'string')
      .map((t) => ({
        name: t.name as string,
        description:
          typeof t.description === 'string' ? t.description : undefined,
      }))
  }
}
