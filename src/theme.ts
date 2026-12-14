import type FreedivingOsPlugin from './main'
import { t } from './i18n'
import type { ThemeDesk, ThemeMode, ThemeSkin } from './types'

export const BODY_THEME_CLASS = 'fo-theme-enabled'
export const CHROME_OFF_CLASS = 'fo-chrome-off'
export const PLAIN_PAPER_CLASS = 'fo-plain-paper'
export const MOTION_OFF_CLASS = 'fo-motion-off'
export const PARCHMENT_SKIN_CLASS = 'fo-skin-parchment'
export const DESK_ATTR = 'data-fo-desk'

/** Desk keys — labels come from active locale pack. */
export const DESK_KEYS: ThemeDesk[] = ['stack', 'island', 'seam', 'off']

export const SKIN_KEYS: ThemeSkin[] = ['default', 'parchment']

/** 一息 DESKS — 叠纸 / 浮岛 / 中缝 / 关闭 (zh fallback labels) */
export const DESK_OPTIONS: [ThemeDesk, string][] = [
  ['stack', '叠纸'],
  ['island', '浮岛'],
  ['seam', '中缝'],
  ['off', '关闭'],
]

const DEFAULT_DESK: ThemeDesk = 'stack'
const DEFAULT_SKIN: ThemeSkin = 'default'

/**
 * Obsidian 当前生效的深浅色。
 *
 * 判据是 body 上的 `theme-dark` / `theme-light` —— 这两个 class 由 Obsidian 自己
 * 维护：外观设为「跟随系统」时，它会跟着 macOS 切深浅色并改这两个 class。
 * 所以读它就等于「读 Obsidian 眼里的深浅色」，比直接问操作系统更准：
 * 用户要是把 Obsidian 钉死在浅色，一息也跟着浅色，不会出现外壳浅、面板深。
 *
 * Obsidian 没给标记（老版本 / 弹窗还没初始化）时，退回系统偏好。
 */
export function obsidianEffectiveTheme(): 'day' | 'night' {
  // 判据用 activeDocument —— 弹窗里 activeDocument 指向弹窗自己的 document，
  // 而 Obsidian 同样给弹窗 body 挂 theme-dark / theme-light。
  const body = activeDocument?.body
  if (body) {
    if (body.classList.contains('theme-dark')) return 'night'
    if (body.classList.contains('theme-light')) return 'day'
  }
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day'
  } catch {
    return 'day'
  }
}

/**
 * Applies appearance flags to activeDocument.body + FO leaves.
 * Mirrors desk / paperLines / motionEffects / themeSkin wiring.
 *
 * Default skin = Dune 日间（wood-sand）
 *   (paper #dbc7ab · side #d9b98c · ink #433721 · accent #7a2e16).
 * Optional 羊皮纸: body class `fo-skin-parchment` only when chosen —
 * aged yellow paper, copperplate engraving, crimson serif, sunburst.
 *
 * Desk (O148): data-fo-desk only when 全局主题 on AND desk !== off
 *   (叠纸/浮岛/中缝 style the Obsidian left-split + dotted desk).
 * Paper lines: fo-plain-paper hides the desk canvas (lines + water ripples).
 * Motion: fo-motion-off freezes water ripples + kills CSS transitions.
 */
export class ThemeController {
  /** 上一次重绘时的生效档 —— 跟随档靠它判断「是不是真的变了」。 */
  private lastEffective: 'day' | 'night' = 'day'

  constructor(private plugin: FreedivingOsPlugin) {}

  /** 当前生效的深浅色：手动档直接用存的值，跟随档读 Obsidian 眼里的深浅色。 */
  effectiveTheme(): 'day' | 'night' {
    const mode = this.plugin.data.theme
    if (mode === 'auto') return obsidianEffectiveTheme()
    return mode === 'night' ? 'night' : 'day'
  }

  /**
   * 跟随档的监听。
   *   css-change —— Obsidian 换主题 / 改 CSS 片段时响；
   *   matchMedia —— 系统切深浅色时响（Obsidian 外观若是「跟随系统」，它自己也会跟着切）。
   * 两条都接上，任一条先到都不漏。真的变了才重绘：css-change 在改片段时也会响，
   * 每次都 rerender 会把 Obsidian 拖慢。
   */
  startAutoWatch(): void {
    this.lastEffective = this.effectiveTheme()
    this.plugin.registerEvent(
      this.plugin.app.workspace.on('css-change', () => this.refreshAuto()),
    )
    try {
      const mql = window.matchMedia('(prefers-color-scheme: dark)')
      const onChange = () => this.refreshAuto()
      mql.addEventListener('change', onChange)
      this.plugin.register(() => mql.removeEventListener('change', onChange))
    } catch {
      /* 老环境没有 matchMedia —— 只靠 css-change */
    }
  }

  private refreshAuto(): void {
    if (this.plugin.data.theme !== 'auto') return
    const eff = this.effectiveTheme()
    if (eff === this.lastEffective) return
    this.lastEffective = eff
    this.applyAll()
  }

  isEnabled(): boolean {
    return this.plugin.data.themeEnabled !== false
  }

  skin(): ThemeSkin {
    const v = this.plugin.data.themeSkin
    return SKIN_KEYS.includes(v) ? v : DEFAULT_SKIN
  }

  skinOptions(): [ThemeSkin, string][] {
    return [
      ['default', t('appearance.skinDefault')],
      ['parchment', t('appearance.skinParchment')],
    ]
  }

  desk(): ThemeDesk {
    const v = this.plugin.data.themeDesk
    return DESK_KEYS.includes(v) ? v : DEFAULT_DESK
  }

  deskOptions(): [ThemeDesk, string][] {
    return [
      ['stack', t('appearance.deskStack')],
      ['island', t('appearance.deskIsland')],
      ['seam', t('appearance.deskSeam')],
      ['off', t('appearance.deskOff')],
    ]
  }

  paperLines(): boolean {
    return this.plugin.data.paperLines !== false
  }

  motionEffects(): boolean {
    return this.plugin.data.motionEffects !== false
  }

  /** Active desk shell key, or null when chrome-off / desk off (一息 applyDocument). */
  activeDesk(): ThemeDesk | null {
    const desk = this.desk()
    if (!this.isEnabled() || desk === 'off') return null
    return desk
  }

  applyAll(): void {
    const body = activeDocument.body
    if (!body) return

    // FO chrome class always on; chrome-off gates Obsidian shell tint
    body.classList.add(BODY_THEME_CLASS)
    body.classList.toggle(PARCHMENT_SKIN_CLASS, this.skin() === 'parchment')
    body.classList.toggle(CHROME_OFF_CLASS, !this.isEnabled())
    body.classList.toggle(PLAIN_PAPER_CLASS, !this.paperLines())
    body.classList.toggle(MOTION_OFF_CLASS, !this.motionEffects())

    // O148：桌面样式只铺在 Obsidian 外壳上，全局主题关着 / 关闭 就不挂
    const desk = this.activeDesk()
    if (desk) body.setAttribute(DESK_ATTR, desk)
    else body.removeAttribute(DESK_ATTR)

    if (this.effectiveTheme() === 'night') body.classList.add('fo-theme-night')
    else body.classList.remove('fo-theme-night')

    if (this.plugin.data.themeDensity === 'compact') {
      body.classList.add('fo-density-compact')
    } else {
      body.classList.remove('fo-density-compact')
    }

    this.plugin.rerenderOs()
  }

  async setEnabled(enabled: boolean): Promise<void> {
    this.plugin.data.themeEnabled = Boolean(enabled)
    this.applyAll()
    await this.plugin.saveSettings()
  }

  async configure(
    partial: Partial<{
      themeSkin: ThemeSkin
      themeDesk: ThemeDesk
      paperLines: boolean
      motionEffects: boolean
      theme: ThemeMode
      themeDensity: 'comfortable' | 'compact'
    }>,
  ): Promise<void> {
    const d = this.plugin.data
    if (partial.themeSkin && SKIN_KEYS.includes(partial.themeSkin)) {
      d.themeSkin = partial.themeSkin
    }
    if (partial.themeDesk && DESK_KEYS.includes(partial.themeDesk)) {
      d.themeDesk = partial.themeDesk
    }
    if (typeof partial.paperLines === 'boolean') d.paperLines = partial.paperLines
    if (typeof partial.motionEffects === 'boolean') {
      d.motionEffects = partial.motionEffects
    }
    if (
      partial.theme === 'day' ||
      partial.theme === 'night' ||
      partial.theme === 'auto'
    ) {
      d.theme = partial.theme
      // 用户自己挑过了 —— 之后别再被「旧默认迁移」拽回 auto
      d.themeAutoMigrated = true
    }
    if (partial.themeDensity === 'comfortable' || partial.themeDensity === 'compact') {
      d.themeDensity = partial.themeDensity
    }
    this.applyAll()
    await this.plugin.saveSettings()
  }

  clear(): void {
    const body = activeDocument.body
    if (!body) return
    body.classList.remove(
      BODY_THEME_CLASS,
      CHROME_OFF_CLASS,
      PLAIN_PAPER_CLASS,
      MOTION_OFF_CLASS,
      'fo-theme-night',
      'fo-density-compact',
      PARCHMENT_SKIN_CLASS,
    )
    body.removeAttribute(DESK_ATTR)
  }
}
