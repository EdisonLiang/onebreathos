/**
 * 通用对话框：确认框 + 输入框。
 *
 * 为什么不用 window.confirm / window.prompt：
 * - Electron **不支持** window.prompt —— 调用即抛错，「新建分类」这类输入根本填不了；
 * - window.confirm 会阻塞整个渲染进程，点一下整个 Obsidian 卡住。
 *
 * 两个都换成 Obsidian 原生 Modal：样式统一、不卡界面、键盘可达。
 */
import { App, Modal } from 'obsidian'
import { t } from './i18n'

/** 确认框。onResolve 只会被调用一次。 */
export class FoConfirmModal extends Modal {
  private confirmed = false

  constructor(
    app: App,
    private readonly message: string,
    private readonly onResolve: (confirmed: boolean) => void,
    private readonly confirmText?: string,
    private readonly cancelText?: string,
  ) {
    super(app)
  }

  onOpen(): void {
    const { contentEl } = this
    contentEl.createEl('p', { cls: 'fo-lede', text: this.message })

    const foot = contentEl.createDiv({ cls: 'fo-modal-foot' })
    foot
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: this.cancelText ?? t('modals.cancel'),
      })
      .addEventListener('click', () => this.close())
    foot
      .createEl('button', {
        cls: 'fo-btn fo-btn-primary',
        text: this.confirmText ?? t('modals.confirm'),
      })
      .addEventListener('click', () => {
        this.confirmed = true
        this.close()
      })
  }

  onClose(): void {
    this.contentEl.empty()
    this.onResolve(this.confirmed)
  }
}

/** Promise 版确认框：确认 true、取消/Esc false。 */
export function confirmFo(
  app: App,
  message: string,
  confirmText?: string,
): Promise<boolean> {
  return new Promise((resolve) => {
    new FoConfirmModal(app, message, resolve, confirmText).open()
  })
}

/** 输入框。回车确认、Esc 取消；取消或空值返回 null。 */
export class FoPromptModal extends Modal {
  private value = ''

  constructor(
    app: App,
    private readonly label: string,
    private readonly placeholder: string,
    private readonly onResolve: (value: string | null) => void,
  ) {
    super(app)
  }

  onOpen(): void {
    const { contentEl } = this
    contentEl.createEl('p', { cls: 'fo-lede', text: this.label })

    const input = contentEl.createEl('input', { type: 'text' })
    input.placeholder = this.placeholder
    input.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter') return
      ev.preventDefault()
      this.value = input.value
      this.close()
    })
    window.setTimeout(() => input.focus(), 0)

    const foot = contentEl.createDiv({ cls: 'fo-modal-foot' })
    foot
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: t('modals.cancel'),
      })
      .addEventListener('click', () => this.close())
    foot
      .createEl('button', {
        cls: 'fo-btn fo-btn-primary',
        text: t('modals.confirm'),
      })
      .addEventListener('click', () => {
        this.value = input.value
        this.close()
      })
  }

  onClose(): void {
    this.contentEl.empty()
    const trimmed = this.value.trim()
    this.onResolve(trimmed ? trimmed : null)
  }
}

/** Promise 版输入框。 */
export function promptFo(
  app: App,
  label: string,
  placeholder?: string,
): Promise<string | null> {
  return new Promise((resolve) => {
    new FoPromptModal(app, label, placeholder ?? '', resolve).open()
  })
}
