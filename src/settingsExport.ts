import { TFile, type App } from 'obsidian'
import { FOLDERS } from './paths'
import { isSecretRef, looksLikeSecret, NON_SECRET_HEADERS } from './secretStore'
import type { McpServerConfig, PluginData } from './types'

/** 设置备份落到 vault 的固定位置。 */
export const SETTINGS_BACKUP_PATH = `${FOLDERS.attachments}/一息设置备份.json`

const REDACTED = '<redacted>'

/**
 * 请求头里可能有明文密钥。
 *
 * 备份文件以前是丢进剪贴板（瞬时、本机），现在改成落 vault —— vault 会跟着
 * iCloud 同步出去，是**持久**的。所以导出前必须把可能带凭据的值洗掉：
 *
 * - 密钥引用（`keychain://…` / `obsidian-secret://…`）是本机指针，不是凭据，留着；
 * - 已知无害的头（accept / content-type / …）留着；
 * - 其余一律替换成 `<redacted>` —— 宁可少备份一格，也不把密钥写进会同步的文件。
 */
function sanitizeHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers || {})) {
    const v = (value ?? '').trim()
    if (!v) {
      out[name] = ''
      continue
    }
    if (isSecretRef(v)) {
      out[name] = value
      continue
    }
    if (NON_SECRET_HEADERS.has(name.toLowerCase())) {
      out[name] = value
      continue
    }
    out[name] = REDACTED
  }
  return out
}

/** stdio 传输的 argv 里也可能夹着 `--token=xxx`。 */
function sanitizeArgs(args: string[]): string[] {
  return (args || []).map((arg) => {
    const a = (arg ?? '').trim()
    if (!a) return arg
    if (/^--?[a-z-]*(key|token|secret|password)[a-z-]*=/i.test(a)) return REDACTED
    if (looksLikeSecret(a)) return REDACTED
    return arg
  })
}

function sanitizeServer(server: McpServerConfig): McpServerConfig {
  return {
    ...server,
    headers: sanitizeHeaders(server.headers || {}),
    args: sanitizeArgs(server.args || []),
  }
}

/** 备份内容 —— 洗过一遍的设置副本。 */
export function buildSettingsBackup(data: PluginData): string {
  const payload: PluginData = {
    ...data,
    mcpServers: (data.mcpServers || []).map(sanitizeServer),
  }
  return JSON.stringify(payload, null, 2)
}

async function ensureFolder(app: App, path: string): Promise<void> {
  let cur = ''
  for (const part of path.split('/')) {
    cur = cur ? `${cur}/${part}` : part
    if (!app.vault.getAbstractFileByPath(cur)) {
      await app.vault.createFolder(cur)
    }
  }
}

/**
 * 把当前设置导出成 vault 里的一个 JSON 文件（覆盖同名文件）。
 *
 * 不走剪贴板：社区目录扫描器把 `navigator.clipboard` 判成 Clipboard Access，
 * 而 clipboard 会把内容暴露给剪贴板里的其它程序；落 vault 则完全在用户自己
 * 的库里，不外传。
 */
export async function exportSettingsBackup(
  app: App,
  data: PluginData,
): Promise<string> {
  const json = buildSettingsBackup(data)
  await ensureFolder(app, FOLDERS.attachments)
  const existing = app.vault.getAbstractFileByPath(SETTINGS_BACKUP_PATH)
  if (existing instanceof TFile) {
    await app.vault.modify(existing, json)
  } else {
    await app.vault.create(SETTINGS_BACKUP_PATH, json)
  }
  return SETTINGS_BACKUP_PATH
}
