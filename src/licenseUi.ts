/**
 * 授权面板 —— 设置页（插件设置 tab）与插件内设置弹窗共用同一块。
 *
 * 照 `mcpSettingsUi.ts` 的房子模式：`renderMcpServersPanel(el, plugin, refresh)`。
 * 两处渲染的是同一个函数，所以状态、按钮、文案不会走偏。
 */
import { Notice, Setting } from 'obsidian'
import { t } from './i18n'
import type FreedivingOsPlugin from './main'

function formatDay(ts: number | null): string {
  if (!ts) return '—'
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/**
 * 端点输入框的默认值：优先用已记录的端点，其次用已配置的那台 MCP 服务器的 URL。
 * 用户一般就是拿自己那台 MCP 端点来验的 —— 少抄一次。
 */
function defaultEndpoint(plugin: FreedivingOsPlugin): string {
  const rec = plugin.data.license
  if (rec?.endpoint) return rec.endpoint
  const servers = plugin.data.mcpServers || []
  const usable = servers.find(
    (s) =>
      s.enabled &&
      (s.transport === 'http' || s.transport === 'sse') &&
      (s.url || '').trim(),
  )
  return usable ? usable.url.trim() : ''
}

export function renderLicensePanel(
  el: HTMLElement,
  plugin: FreedivingOsPlugin,
  refresh: () => void,
): void {
  const license = plugin.license
  const status = license.status

  el.createEl('h3', { text: t('license.title') })
  el.createEl('p', {
    cls: 'setting-item-description fo-license-lede',
    text: t('license.statusDesc'),
  })

  // ---- 状态条 ----------------------------------------------------------
  const bar = el.createDiv({
    cls: 'fo-license-status',
    attr: { role: 'status', 'aria-live': 'polite' },
  })
  const badge = bar.createSpan({
    cls: `fo-license-badge fo-license-badge--${status.kind}`,
    text: statusText(status.kind),
  })
  badge.dataset.foLicenseKind = status.kind
  bar.createSpan({ cls: 'fo-license-message', text: status.message })

  if (status.kind !== 'active') {
    el.createEl('p', {
      cls: 'setting-item-description fo-license-hint',
      text: t('license.readOnlyHint'),
    })
  }

  // ---- 端点 + 激活码 ---------------------------------------------------
  const rec = plugin.data.license
  let endpoint = defaultEndpoint(plugin)
  let code = ''

  new Setting(el)
    .setName(t('license.endpoint'))
    .setDesc(t('license.endpointDesc'))
    .addText((inp) => {
      inp.setPlaceholder(t('license.endpointPh'))
      inp.setValue(endpoint)
      inp.onChange((v) => {
        endpoint = v
      })
    })

  new Setting(el)
    .setName(t('license.code'))
    .setDesc(t('license.codeDesc'))
    .addText((inp) => {
      // 激活码是密文性质的输入 —— 输入框一律用密码框，不回显。
      inp.inputEl.type = 'password'
      inp.setPlaceholder(t('license.codePh'))
      inp.setValue('')
      inp.onChange((v) => {
        code = v
      })
    })
    .addButton((b) => {
      b.setButtonText(t('license.activate')).setCta()
      b.onClick(async () => {
        b.setDisabled(true)
        const result = await license.activate(endpoint, code)
        b.setDisabled(false)
        // 激活码不留在输入框里 —— 成功或失败都不回显。
        code = ''
        if (result.ok) {
          new Notice(
            result.serverName
              ? `${t('license.activated')} · ${result.serverName}`
              : t('license.activated'),
          )
        } else {
          new Notice(result.message)
        }
        refresh()
      })
    })

  // ---- 「用已配置的 MCP 凭据」一键激活 ----
  // 密钥留在钥匙串里，不经过输入框 —— 激活码永远不落到屏幕上。
  const mcpServer = (plugin.data.mcpServers || []).find(
    (s) =>
      s.enabled &&
      (s.transport === 'http' || s.transport === 'sse') &&
      (s.url || '').trim(),
  )
  if (mcpServer) {
    new Setting(el)
      .setName(t('license.useMcpCredentials'))
      .setDesc(t('license.useMcpCredentialsDesc'))
      .addButton((b) =>
        b
          .setButtonText(t('license.useMcpCredentials'))
          .onClick(async () => {
            b.setDisabled(true)
            const result = await license.activateFromConfiguredMcp()
            b.setDisabled(false)
            if (!result) {
              new Notice(t('license.noMcpCredentials'))
            } else if (result.ok) {
              new Notice(
                result.serverName
                  ? `${t('license.activated')} · ${result.serverName}`
                  : t('license.activated'),
              )
            } else {
              new Notice(result.message)
            }
            refresh()
          }),
      )
  }

  // ---- 已激活时的信息与操作 --------------------------------------------
  if (rec) {
    const info = el.createDiv({ cls: 'fo-license-info' })
    info.createSpan({
      cls: 'fo-license-info__row',
      text: `${t('license.endpointLabel')} · ${rec.endpoint}`,
    })
    info.createSpan({
      cls: 'fo-license-info__row',
      text: `${t('license.verifiedAt')} · ${formatDay(rec.verifiedAt)}`,
    })
    info.createSpan({
      cls: 'fo-license-info__row',
      text: `${t('license.expiresAt')} · ${formatDay(status.expiresAt)}`,
    })
  }

  if (rec) {
    new Setting(el)
      .setName(t('license.reverify'))
      .setDesc(t('license.lastResult'))
      .addButton((b) =>
        b.setButtonText(t('license.reverify')).onClick(async () => {
          b.setDisabled(true)
          const result = await license.revalidate()
          b.setDisabled(false)
          if (result) {
            new Notice(
              result.ok ? t('license.activated') : result.message,
            )
          }
          refresh()
        }),
      )
      .addButton((b) =>
        b.setButtonText(t('license.deactivate')).onClick(async () => {
          await license.deactivate()
          refresh()
        }),
      )
  }

  el.createEl('p', {
    cls: 'setting-item-description fo-license-hint',
    text: t('license.keyStoredHint'),
  })
}

function statusText(kind: string): string {
  switch (kind) {
    case 'active':
      return t('license.badgeActive')
    case 'expired':
      return t('license.badgeExpired')
    case 'invalid':
      return t('license.badgeInvalid')
    case 'checking':
      return t('license.badgeChecking')
    case 'error':
      return t('license.badgeError')
    default:
      return t('license.badgeUnlicensed')
  }
}
