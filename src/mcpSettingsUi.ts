import { Modal, Notice, Setting } from 'obsidian'
import { t } from './i18n'
import type FreedivingOsPlugin from './main'
import type { McpSessionState } from './mcpRuntime'
import {
  isSecretRef,
  isStorableHeader,
  secretBackend,
  storeHeaders,
  type SecretBackend,
} from './secretStore'
import {
  emptyMcpServer,
  mcpHeadersFromText,
  mcpHeadersToText,
  type McpServerConfig,
  type McpTransport,
} from './types'

function parseArgs(raw: string): string[] {
  return raw
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function summaryLine(server: McpServerConfig): string {
  const on = server.enabled ? t('mcp.summaryOn') : t('mcp.summaryOff')
  const headerKeys = Object.keys(server.headers || {})
  const hdr =
    headerKeys.length > 0
      ? ` · ${t('mcp.summaryHeaders', { n: headerKeys.length })}`
      : ''
  const locked = Object.values(server.headers || {}).filter(isSecretRef).length
  const lockMark =
    locked > 0 ? ` · ${t('mcp.summaryKeychain', { n: locked })}` : ''
  if (server.transport === 'stdio') {
    const cmd = [server.command, ...server.args].filter(Boolean).join(' ')
    return `${on} · ${t('mcp.summaryStdio', { cmd: cmd || '—' })}${hdr}${lockMark}`
  }
  return `${on} · ${t('mcp.summaryUrl', {
    transport: server.transport.toUpperCase(),
    url: server.url || '—',
  })}${hdr}${lockMark}`
}

function statusLabel(st: McpSessionState): string {
  switch (st.status) {
    case 'connecting':
      return t('mcp.statusConnecting')
    case 'connected':
      return t('mcp.statusConnected', { n: st.tools.length })
    case 'error':
      return t('mcp.statusError', { err: st.error || '—' })
    case 'disconnected':
      return t('mcp.statusDisconnected')
    default:
      return t('mcp.statusIdle')
  }
}

/** 后端名字（给用户看的）。 */
function backendLabel(backend: SecretBackend): string {
  if (backend === 'obsidian') return t('mcp.keychainBackendObsidian')
  if (backend === 'macos') return t('mcp.keychainBackendMacos')
  return t('mcp.keychainBackendNone')
}

/** Shared MCP list + runtime controls for PluginSettingTab and SettingsModal. */
export function renderMcpServersPanel(
  el: HTMLElement,
  plugin: FreedivingOsPlugin,
  refresh: () => void,
): void {
  el.createEl('h3', { text: t('mcp.title') })
  el.createEl('p', {
    cls: 'setting-item-description fo-mcp-lede',
    text: t('mcp.lede'),
  })

  // Runtime toolbar
  new Setting(el)
    .setName(t('mcp.runtime'))
    .setDesc(t('mcp.runtimeDesc'))
    .setClass('fo-mcp-runtime-bar')
    .addButton((b) =>
      b.setButtonText(t('mcp.connectEnabled')).onClick(async () => {
        new Notice(t('mcp.connecting'))
        await plugin.mcp.connectEnabled()
        const ok = plugin.mcp
          .listStates()
          .filter((s) => s.status === 'connected').length
        new Notice(t('mcp.connectedCount', { n: ok }))
        refresh()
      }),
    )
    .addButton((b) =>
      b.setButtonText(t('mcp.disconnectAll')).onClick(async () => {
        await plugin.mcp.disconnectAll()
        new Notice(t('mcp.disconnectedAll'))
        refresh()
      }),
    )

  const list = el.createDiv({ cls: 'fo-mcp-list' })
  const servers = plugin.data.mcpServers

  if (!servers.length) {
    list.createDiv({ cls: 'fo-mcp-empty', text: t('mcp.empty') })
  }

  for (const server of servers) {
    const st = plugin.mcp.getState(server.id)
    const card = list.createDiv({
      cls:
        'fo-mcp-card' +
        (server.enabled ? '' : ' is-disabled') +
        (st.status === 'connected' ? ' is-connected' : '') +
        (st.status === 'error' ? ' is-error' : ''),
      attr: { 'data-mcp-id': server.id, 'data-mcp-status': st.status },
    })

    const badge = card.createDiv({
      cls: `fo-mcp-status fo-mcp-status--${st.status}`,
      text: statusLabel(st),
    })
    if (st.status === 'connected' && st.tools.length) {
      badge.title = st.tools.map((x) => x.name).join(', ')
      const toolsRow = card.createDiv({ cls: 'fo-mcp-tools' })
      toolsRow.createSpan({
        cls: 'fo-mcp-tools__label',
        text: t('mcp.toolsLabel'),
      })
      toolsRow.createSpan({
        cls: 'fo-mcp-tools__names',
        text: st.tools.map((x) => x.name).join(' · '),
      })
    } else if (st.status === 'error' && st.error) {
      card.createDiv({ cls: 'fo-mcp-error', text: st.error })
    }

    new Setting(card)
      .setName(server.name || '—')
      .setDesc(summaryLine(server))
      .addToggle((tog) => {
        tog.setTooltip(t('mcp.enabled'))
        tog.setValue(server.enabled)
        tog.onChange(async (v) => {
          server.enabled = v
          await plugin.saveSettings()
          if (!v) {
            await plugin.mcp.disconnect(server.id)
          }
          refresh()
        })
      })
      .addButton((b) => {
        const connected = st.status === 'connected'
        b.setButtonText(
          connected ? t('mcp.disconnect') : t('mcp.connect'),
        )
        if (connected) b.setCta()
        b.setDisabled(!server.enabled && !connected)
        b.onClick(async () => {
          if (connected) {
            await plugin.mcp.disconnect(server.id)
            new Notice(t('mcp.disconnectedOne', { name: server.name }))
            refresh()
            return
          }
          try {
            new Notice(t('mcp.connecting'))
            const next = await plugin.mcp.connect(server.id)
            new Notice(
              t('mcp.connectedOne', {
                name: server.name,
                n: next.tools.length,
              }),
            )
          } catch (e) {
            new Notice(
              t('mcp.connectFailed', {
                name: server.name,
                err: e instanceof Error ? e.message : String(e),
              }),
            )
          }
          refresh()
        })
      })
      .addExtraButton((btn) => {
        btn
          .setIcon('pencil')
          .setTooltip(t('mcp.edit'))
          .onClick(() => {
            new McpServerEditModal(plugin, server, refresh).open()
          })
      })
      .addExtraButton((btn) => {
        btn
          .setIcon('trash')
          .setTooltip(t('mcp.remove'))
          .onClick(async () => {
            await plugin.mcp.disconnect(server.id)
            plugin.data.mcpServers = plugin.data.mcpServers.filter(
              (s) => s.id !== server.id,
            )
            await plugin.saveSettings()
            new Notice(t('mcp.removed'))
            refresh()
          })
      })
  }

  new Setting(el)
    .setName(t('mcp.add'))
    .setClass('fo-mcp-add')
    .addButton((b) =>
      b
        .setButtonText(t('mcp.addBtn'))
        .setCta()
        .onClick(() => {
          new McpServerEditModal(plugin, null, refresh).open()
        }),
    )
}

export class McpServerEditModal extends Modal {
  private draft: McpServerConfig
  private isEdit: boolean
  /** 请求头输入框 —— 存钥匙串后要回写引用 */
  private headersArea?: HTMLTextAreaElement
  /** 密钥标识前缀（默认用服务器 id，改显示名不影响） */
  private secretPrefix: string

  constructor(
    private plugin: FreedivingOsPlugin,
    existing: McpServerConfig | null,
    private onDone: () => void,
  ) {
    super(plugin.app)
    this.isEdit = !!existing
    this.draft = existing
      ? {
          ...existing,
          args: [...existing.args],
          headers: { ...(existing.headers || {}) },
        }
      : emptyMcpServer()
    this.secretPrefix = this.draft.id
  }

  onOpen() {
    const { contentEl, modalEl } = this
    contentEl.empty()
    modalEl.addClass('fo-mcp-edit-modal')
    // Obsidian 的 addClass 不按空格拆（classList.add 会抛 InvalidCharacterError），
    // 多类名必须分开加，否则抛在 empty() 之后 → 弹窗只剩空壳。
    contentEl.addClass('fo-simple-modal')
    contentEl.addClass('fo-plugin-settings-panel')
    contentEl.createEl('h2', {
      text: this.isEdit ? t('mcp.edit') : t('mcp.add'),
    })
    this.paintForm(contentEl)
  }

  private paintForm(root: HTMLElement) {
    const form = root.createDiv({ cls: 'fo-mcp-form' })

    new Setting(form).setName(t('mcp.name')).addText((inp) => {
      inp.setPlaceholder(t('mcp.namePh')).setValue(this.draft.name)
      inp.onChange((v) => {
        this.draft.name = v
      })
    })

    new Setting(form)
      .setName(t('mcp.enabled'))
      .addToggle((tog) => {
        tog.setValue(this.draft.enabled)
        tog.onChange((v) => {
          this.draft.enabled = v
        })
      })

    new Setting(form).setName(t('mcp.transport')).addDropdown((dd) => {
      dd.addOption('stdio', t('mcp.transportStdio'))
      dd.addOption('sse', t('mcp.transportSse'))
      dd.addOption('http', t('mcp.transportHttp'))
      dd.setValue(this.draft.transport)
      dd.onChange((v) => {
        this.draft.transport = v as McpTransport
        for (const child of Array.from(root.children)) {
          if (
            (child as HTMLElement).classList?.contains('fo-mcp-form') ||
            (child as HTMLElement).classList?.contains('fo-mcp-form-actions')
          ) {
            child.remove()
          }
        }
        this.paintForm(root)
      })
    })

    if (this.draft.transport === 'stdio') {
      new Setting(form).setName(t('mcp.command')).addText((inp) => {
        inp.setPlaceholder(t('mcp.commandPh')).setValue(this.draft.command)
        inp.onChange((v) => {
          this.draft.command = v
        })
      })
      new Setting(form)
        .setName(t('mcp.args'))
        .setDesc(t('mcp.argsHint'))
        .addText((inp) => {
          inp
            .setPlaceholder(t('mcp.argsPh'))
            .setValue(this.draft.args.join(' '))
          inp.onChange((v) => {
            this.draft.args = parseArgs(v)
          })
        })
      // stdio 没有请求头 —— 明说，免得以为"密钥栏不见了"
      form.createEl('p', {
        cls: 'setting-item-description fo-mcp-hint',
        text: t('mcp.stdioNoHeadersHint'),
      })
    } else {
      new Setting(form).setName(t('mcp.url')).addText((inp) => {
        inp.setPlaceholder(t('mcp.urlPh')).setValue(this.draft.url)
        inp.onChange((v) => {
          this.draft.url = v
        })
      })
      new Setting(form)
        .setName(t('mcp.headers'))
        .setDesc(t('mcp.headersHint'))
        .addTextArea((ta) => {
          ta.setPlaceholder(t('mcp.headersPh'))
          ta.setValue(mcpHeadersToText(this.draft.headers || {}))
          ta.inputEl.rows = 3
          ta.inputEl.addClass('fo-mcp-headers-input')
          this.headersArea = ta.inputEl
          ta.onChange((v) => {
            this.draft.headers = mcpHeadersFromText(v)
          })
        })

      const backend = secretBackend(this.plugin.app)
      new Setting(form)
        .setName(t('mcp.keychain'))
        .setDesc(t('mcp.keychainHint', { backend: backendLabel(backend) }))
        .addText((inp) => {
          inp
            .setPlaceholder(t('mcp.keychainServicePh'))
            .setValue(this.secretPrefix)
          inp.onChange((v) => {
            this.secretPrefix = v
          })
        })
        .addButton((b) =>
          b
            .setButtonText(t('mcp.keychainStore'))
            .onClick(async () => {
              await this.storeHeadersInSecretStore()
            }),
        )
    }

    const actions = root.createDiv({ cls: 'fo-mcp-form-actions' })
    new Setting(actions)
      .addButton((b) =>
        b.setButtonText(t('mcp.cancel')).onClick(() => this.close()),
      )
      .addButton((b) =>
        b
          .setButtonText(t('mcp.save'))
          .setCta()
          .onClick(() => void this.save()),
      )
  }

  /**
   * 把请求头里的明文值搬进密钥存储（首选 Obsidian 自带钥匙串），
   * 输入框回写成引用。已经是指引的不动；Accept / Content-Type 这类不值得存。
   */
  private async storeHeadersInSecretStore() {
    const area = this.headersArea
    if (!area) return

    const backend = secretBackend(this.plugin.app)
    if (backend === 'none') {
      new Notice(t('mcp.keychainUnsupported'))
      return
    }

    const prefix = (this.secretPrefix || this.draft.id).trim()
    if (!prefix) {
      new Notice(t('mcp.keychainServiceRequired'))
      return
    }

    const headers = mcpHeadersFromText(area.value)
    const targets = Object.entries(headers).filter(([name, value]) =>
      isStorableHeader(name, value),
    )
    if (!targets.length) {
      new Notice(t('mcp.keychainNothing'))
      return
    }

    const result = storeHeaders(this.plugin.app, headers, {
      prefix,
      backend,
    })

    area.value = mcpHeadersToText(result.headers)
    this.draft.headers = result.headers

    if (result.stored > 0) {
      new Notice(
        t('mcp.keychainStored', { n: result.stored, backend: backendLabel(backend) }),
      )
    }
    for (const f of result.failed) {
      new Notice(t('mcp.keychainFailed', { err: f }))
    }
  }

  private async save() {
    const name = this.draft.name.trim()
    if (!name) {
      new Notice(t('mcp.nameRequired'))
      return
    }
    this.draft.name = name
    this.draft.command = this.draft.command.trim()
    this.draft.url = this.draft.url.trim()

    if (this.draft.transport === 'stdio') {
      if (!this.draft.command) {
        new Notice(t('mcp.commandRequired'))
        return
      }
      this.draft.url = ''
    } else {
      if (!this.draft.url) {
        new Notice(t('mcp.urlRequired'))
        return
      }
      this.draft.command = ''
      this.draft.args = []
    }

    const list = this.plugin.data.mcpServers
    const idx = list.findIndex((s) => s.id === this.draft.id)
    const wasConnected =
      this.plugin.mcp.getState(this.draft.id).status === 'connected'
    if (wasConnected) await this.plugin.mcp.disconnect(this.draft.id)

    const saved: McpServerConfig = {
      ...this.draft,
      args: [...this.draft.args],
      headers: { ...(this.draft.headers || {}) },
    }
    if (idx >= 0) {
      list[idx] = saved
    } else {
      list.push(saved)
    }
    await this.plugin.saveSettings()
    new Notice(t('mcp.saved'))
    this.close()
    this.onDone()
  }

  onClose() {
    this.contentEl.empty()
  }
}
