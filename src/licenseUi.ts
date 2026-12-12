/**
 * 授权面板 —— 设置页（插件设置 tab）与插件内设置弹窗共用同一块。
 *
 * 两处渲染的是同一个函数，所以状态、按钮、文案不会走偏。
 *
 * 页面只有两种形态，都极简：
 * - **已激活** → 标题 + 状态徽章。别的什么都不摆。
 * - **其余状态**（未激活 / 宽限过期 / 被拒 / 验证中）→ 标题 + 状态徽章 +
 *   「激活码」一行（密码框 + 激活按钮）。
 *
 * 端点不用用户填 —— 插件连的是内置的 DiveBuddy 知识库地址
 * （见 `src/divebuddy.ts`）；激活码就是 DiveBuddy token，粘进去点「激活」完事。
 */
import { Notice, Setting } from 'obsidian'
import { t } from './i18n'
import type FreedivingOsPlugin from './main'

export function renderLicensePanel(
  el: HTMLElement,
  plugin: FreedivingOsPlugin,
  refresh: () => void,
): void {
  const license = plugin.license
  const status = license.status
  const active = status.kind === 'active'

  el.createEl('h3', { text: t('license.title') })

  // ---- 状态徽章 --------------------------------------------------------
  const bar = el.createDiv({
    cls: 'fo-license-status',
    attr: { role: 'status', 'aria-live': 'polite' },
  })
  const badge = bar.createSpan({
    cls: `fo-license-badge fo-license-badge--${status.kind}`,
    text: statusText(status.kind),
  })
  badge.dataset.foLicenseKind = status.kind

  // 已激活 → 到此为止。徽章之外什么都不摆。
  if (active) return

  // ---- 激活码 ----------------------------------------------------------
  let code = ''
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
        const result = await license.activate(code)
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
