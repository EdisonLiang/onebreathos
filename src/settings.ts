import {
  Notice,
  PluginSettingTab,
  Setting,
  getLanguage,
  type SettingDefinitionItem,
} from 'obsidian'
import { onAsync } from './async'
import type FreedivingOsPlugin from './main'
import {
  getFoLocale,
  settingsPageLabel,
  syncLocaleFromObsidian,
  t,
} from './i18n'
import { renderLicensePanel } from './licenseUi'
import { exportSettingsBackup, SETTINGS_BACKUP_PATH } from './settingsExport'
import {
  SETTINGS_PAGES,
  type SettingsPageId,
} from './types'

/**
 * Patch Obsidian Settings left nav so community-plugin group for this plugin
 * reads「一息第三方插件」/「一息freediving」.
 */
export function installSettingsNavChrome(plugin: FreedivingOsPlugin): void {
  const setting = (plugin.app as unknown as {
    setting?: {
      open?: (...a: unknown[]) => unknown
      openTabById?: (id: string) => unknown
    }
  }).setting
  if (!setting?.open) return

  const patch = () => {
    const modal =
      activeDocument.querySelector('.modal.mod-settings') ||
      activeDocument.querySelector('.vertical-tabs-container')
    if (!modal) return

    const navItems = Array.from(
      modal.querySelectorAll<HTMLElement>('.vertical-tab-nav-item'),
    )

    let ourItem: HTMLElement | null = null
    for (const item of navItems) {
      const text = (item.textContent || '').replace(/\s+/g, ' ').trim()
      if (
        text.includes('一息freediving') ||
        text.includes('一息·OS') ||
        text.includes('OneBreathfreediving') ||
        text.includes('OneBreath·OS') ||
        text.includes('Freediving OS') ||
        text.includes('一息 · Freediving') ||
        text.includes('OneBreath · Freediving') ||
        text === t('settingsNav.label') ||
        item.getAttribute('data-fo-settings-nav') === '1'
      ) {
        ourItem = item
        // Force short label like 一息freediving
        const titleEl =
          item.querySelector('.vertical-tab-nav-item-title') || item
        const navLabel = t('settingsNav.label')
        if (titleEl.textContent !== navLabel) {
          titleEl.textContent = navLabel
        }
        item.setAttribute('data-fo-settings-nav', '1')
        item.classList.add('fo-settings-nav-item')
        break
      }
    }
    if (!ourItem) return

    const group = ourItem.closest<HTMLElement>('.vertical-tab-header-group')
    if (group) {
      group.classList.add('fo-settings-nav-group')
      const title = group.querySelector<HTMLElement>(
        '.vertical-tab-header-group-title',
      )
      const groupLabel = t('settingsNav.group')
      if (title && title.textContent !== groupLabel) {
        title.textContent = groupLabel
        title.setAttribute('data-fo-settings-group', '1')
      }
      // Move group to bottom of header (一息 bottom section)
      const header = group.parentElement
      if (header && header.lastElementChild !== group) {
        header.appendChild(group)
      }
    }
  }

  const origOpen = setting.open.bind(setting)
  setting.open = (...args: unknown[]) => {
    const result = origOpen(...args)
    window.requestAnimationFrame(patch)
    window.setTimeout(patch, 40)
    window.setTimeout(patch, 160)
    window.setTimeout(patch, 400)
    return result
  }

  // Also patch when our tab is opened
  const origTab = setting.openTabById?.bind(setting)
  if (origTab) {
    setting.openTabById = (id: string) => {
      const result = origTab(id)
      window.requestAnimationFrame(patch)
      window.setTimeout(patch, 40)
      return result
    }
  }

  plugin.register(() => {
    // best-effort restore — Obsidian owns setting.open
  })
}

export class FreedivingSettingTab extends PluginSettingTab {
  plugin: FreedivingOsPlugin
  private unsubUpdates: (() => void) | null = null

  constructor(plugin: FreedivingOsPlugin) {
    super(plugin.app, plugin)
    this.plugin = plugin
    // Sidebar short name — Obsidian reads SettingTab.name for plugin tabs
    ;(this as unknown as { name: string }).name = t('settingsNav.label')
  }

  /**
   * Obsidian 1.13+ 的声明式设置 API。
   *
   * 这个插件的设置页是自绘的多页导航（不是标准 Setting 行）。Obsidian 1.13+ 只要
   * getSettingDefinitions() 返回非空数组，就会改用声明式渲染并跳过 display() ——
   * 那会把现有 UI 整个换掉。所以这里返回空数组：display() 仍是唯一渲染入口，
   * 代价只是设置项不进 Obsidian 的设置搜索框。
   */
  getSettingDefinitions(): SettingDefinitionItem[] {
    return []
  }

  /**
   * Obsidian 调用设置页的入口。
   *
   * 这里只做一层适配，真正的渲染在 renderAll()。分开的原因是：
   *
   * 1. display() 从 Obsidian 1.13 起被标记 deprecated，但本插件 minAppVersion 是
   *    1.11.4 —— eslint-plugin-obsidianmd 的 require-display 规则明确要求
   *    minAppVersion < 1.13.0 的插件必须实现 display()（否则旧版 Obsidian 上设置页
   *    根本不渲染）；no-deprecated-display 只在 minAppVersion ≥ 1.13.0 且
   *    getSettingDefinitions() 返回非空数组时才要求删掉它。两条我们都不满足，
   *    所以 display() 保留 —— 这是官方给低版本插件留的口子，不是漏改。
   * 2. 页内刷新（切页、授权后、更新检查后）走自己的 renderAll()，
   *    而不是反过来去调 Obsidian 的入口：插件自己的代码不该引用一个已废弃的 API。
   */
  display(): void {
    this.renderAll()
  }

  /** 渲染整个设置页。Obsidian 的入口和页内刷新都走这里。 */
  private renderAll(): void {
    syncLocaleFromObsidian()
    const { containerEl } = this
    this.unsubUpdates?.()
    this.unsubUpdates = null
    containerEl.empty()
    containerEl.addClass('fo-plugin-settings-panel')

    new Setting(containerEl).setName(t('brandFull')).setHeading()
    containerEl.createEl('p', {
      cls: 'setting-item-description',
      text: t('settingsBlurb'),
    })

    const nav = containerEl.createEl('nav', {
      cls: 'fo-settings-pages',
      attr: { role: 'tablist', 'aria-label': t('appearance.language') },
    })

    const panels = containerEl.createDiv({ cls: 'fo-settings-panels' })
    const page = this.plugin.data.settingsPage

    for (const p of SETTINGS_PAGES) {
      const tab = nav.createEl('button', {
        cls: 'fo-settings-page-tab',
        text: settingsPageLabel(p.id),
        attr: {
          type: 'button',
          role: 'tab',
          'data-page': p.id,
          'aria-selected': String(p.id === page),
          tabindex: p.id === page ? '0' : '-1',
        },
      })
      tab.addEventListener('click', onAsync(async () => {
        this.plugin.data.settingsPage = p.id
        await this.plugin.saveSettings()
        this.renderAll()
      }))
    }

    nav.addEventListener('keydown', (event) => {
      const tabs = Array.from(
        nav.querySelectorAll<HTMLButtonElement>('.fo-settings-page-tab'),
      )
      const index = tabs.indexOf(activeDocument.activeElement as HTMLButtonElement)
      if (index < 0) return
      const map: Record<string, number> = {
        ArrowRight: index + 1,
        ArrowLeft: index - 1,
        Home: 0,
        End: tabs.length - 1,
      }
      const next = map[event.key]
      if (next === undefined) return
      event.preventDefault()
      const target = tabs[(next + tabs.length) % tabs.length]
      void (async () => {
        this.plugin.data.settingsPage = target.dataset.page as SettingsPageId
        await this.plugin.saveSettings()
        this.renderAll()
        containerEl
          .querySelector<HTMLButtonElement>(
            `.fo-settings-page-tab[data-page="${target.dataset.page}"]`,
          )
          ?.focus()
      })()
    })

    const panel = panels.createDiv({
      cls:
        'fo-settings-page' +
        (page === 'appearance' ||
        page === 'journal' ||
        page === 'ai' ||
        page === 'license' ||
        page === 'updates'
          ? ' is-single'
          : ''),
      attr: { role: 'tabpanel', 'data-page': page },
    })

    switch (page) {
      case 'general':
        this.renderGeneral(panel)
        break
      case 'appearance':
        this.renderAppearance(panel)
        break
      case 'journal':
        this.renderJournal(panel)
        break
      case 'ai':
        this.renderAi(panel)
        break
      case 'license':
        this.renderLicense(panel)
        break
      case 'updates':
        this.renderUpdates(panel)
        break
    }
  }

  private renderGeneral(el: HTMLElement) {
    new Setting(el).setName(t('general.fileTree')).setHeading()
    new Setting(el)
      .setName(t('general.nativeTree'))
      .setDesc(t('general.nativeTreeDesc'))
      .addToggle((tog) => {
        tog.setValue(this.plugin.data.nativeExplorerEnabled)
        tog.onChange(async (v) => {
          this.plugin.data.nativeExplorerEnabled = v
          await this.plugin.saveSettings()
        })
      })

    new Setting(el).setName(t('general.startup')).setHeading()
    new Setting(el)
      .setName(t('general.openHome'))
      .setDesc(t('general.openHomeDesc'))
      .addToggle((tog) => {
        tog.setValue(this.plugin.data.openHomeOnStartup)
        tog.onChange(async (v) => {
          this.plugin.data.openHomeOnStartup = v
          await this.plugin.saveSettings()
        })
      })
    new Setting(el)
      .setName(t('general.openBinder'))
      .setDesc(t('general.openBinderDesc'))
      .addToggle((tog) => {
        tog.setValue(this.plugin.data.openBinderOnStartup)
        tog.onChange(async (v) => {
          this.plugin.data.openBinderOnStartup = v
          await this.plugin.saveSettings()
        })
      })
    new Setting(el).setName(t('general.displayName')).addText((inp) => {
      inp.setValue(this.plugin.data.displayName)
      inp.setPlaceholder(t('brand'))
      inp.onChange(async (v) => {
        this.plugin.data.displayName = v.trim()
        await this.plugin.saveSettings()
        this.plugin.rerenderOs()
      })
    })
    new Setting(el)
      .setName(t('general.rescan'))
      .setDesc(t('general.rescanDesc'))
      .addButton((b) =>
        b.setButtonText(t('general.scan')).onClick(async () => {
          await this.plugin.refreshFromVault()
          this.plugin.rerenderOs()
          new Notice(t('general.scanned'))
        }),
      )

    new Setting(el).setName(t('general.backup')).setHeading()
    new Setting(el)
      .setName(t('general.backupCurrent'))
      .setDesc(t('general.backupDesc', { path: SETTINGS_BACKUP_PATH }))
      .addButton((b) =>
        b.setButtonText(t('general.backupBtn')).onClick(async () => {
          try {
            const path = await exportSettingsBackup(
              this.plugin.app,
              this.plugin.data,
            )
            new Notice(t('general.backedUp', { path }))
          } catch (e) {
            console.warn('[freediving-os] 设置备份导出失败', e)
            new Notice(t('general.backupFailed'))
          }
        }),
      )
  }

  private renderAppearance(el: HTMLElement) {
    new Setting(el).setName(t('appearance.title')).setHeading()
    const tc = this.plugin.themeController

    new Setting(el)
      .setName(t('appearance.globalTheme'))
      .setDesc(t('appearance.globalThemeDesc'))
      .addToggle((tog) => {
        tog.setValue(tc.isEnabled())
        tog.onChange(async (v) => {
          await tc.setEnabled(v)
          new Notice(v ? t('appearance.globalOn') : t('appearance.globalOff'))
        })
      })

    new Setting(el)
      .setName(t('appearance.skin'))
      .setDesc(t('appearance.skinDesc'))
      .addDropdown((dd) => {
        for (const [value, label] of tc.skinOptions()) {
          dd.addOption(value, label)
        }
        dd.setValue(tc.skin())
        dd.onChange(async (value) => {
          try {
            await tc.configure({
              themeSkin: value as import('./types').ThemeSkin,
            })
            new Notice(
              value === 'parchment'
                ? t('appearance.skinParchmentOn')
                : t('appearance.skinDefaultOn'),
            )
          } catch (e) {
            new Notice((e as Error)?.message || t('appearance.skin'))
          }
        })
      })

    const desk = new Setting(el).setName(t('appearance.desk'))
    desk.addDropdown((dd) => {
      for (const [value, label] of tc.deskOptions()) {
        dd.addOption(value, label)
      }
      dd.setValue(tc.desk())
      dd.setDisabled(!tc.isEnabled())
      dd.onChange(async (value) => {
        try {
          await tc.configure({ themeDesk: value as import('./types').ThemeDesk })
        } catch (e) {
          new Notice((e as Error)?.message || t('appearance.desk'))
        }
      })
    })

    new Setting(el)
      .setName(t('appearance.paperLines'))
      .setDesc(t('appearance.paperLinesDesc'))
      .addToggle((tog) => {
        tog.setValue(tc.paperLines())
        tog.onChange(async (v) => {
          await tc.configure({ paperLines: v })
          new Notice(v ? t('appearance.paperOn') : t('appearance.paperOff'))
        })
      })

    new Setting(el)
      .setName(t('appearance.motion'))
      .setDesc(t('appearance.motionDesc'))
      .addToggle((tog) => {
        tog.setValue(tc.motionEffects())
        tog.onChange(async (v) => {
          await tc.configure({ motionEffects: v })
          new Notice(v ? t('appearance.motionOn') : t('appearance.motionOff'))
        })
      })

    new Setting(el)
      .setName(t('appearance.cover'))
      .setDesc(t('appearance.coverDesc'))
      .addToggle((tog) => {
        tog.setValue(this.plugin.coverController.isEnabled())
        tog.onChange(async (v) => {
          await this.plugin.coverController.setEnabled(v)
          new Notice(v ? t('appearance.coverOn') : t('appearance.coverOff'))
        })
      })

    new Setting(el)
      .setName(t('appearance.dayNight'))
      .setDesc(t('appearance.dayNightDesc'))
      .addDropdown((dd) => {
        dd.addOption('auto', t('appearance.auto'))
        dd.addOption('day', t('appearance.day'))
        dd.addOption('night', t('appearance.night'))
        dd.setValue(this.plugin.data.theme)
        dd.onChange(async (v) => {
          await tc.configure({ theme: v as 'day' | 'night' | 'auto' })
        })
      })

    new Setting(el)
      .setName(t('appearance.density'))
      .setDesc(t('appearance.densityDesc'))
      .addDropdown((dd) => {
        dd.addOption('comfortable', t('appearance.comfortable'))
        dd.addOption('compact', t('appearance.compact'))
        dd.setValue(this.plugin.data.themeDensity)
        dd.onChange(async (v) => {
          await tc.configure({
            themeDensity: v as 'comfortable' | 'compact',
          })
        })
      })

    // Bound to Obsidian app language — no independent FO locale picker.
    const appLang = (() => {
      // getLanguage() 需要 Obsidian 1.8.7+ —— manifest 的 minAppVersion 就是它。
      // 这里仍留一道 typeof 检查：万一装到了更老的 Obsidian，退回自己的语言推断，
      // 而不是让插件起不来。写成 `typeof x === "function"` 这种形式，
      // 社区目录的审核才认得出「这是特性检测，不是漏判版本」。
      if (typeof getLanguage === 'function') {
        try {
          return getLanguage()
        } catch {
          /* 落到下面的兜底 */
        }
      }
      return getFoLocale()
    })()
    new Setting(el)
      .setName(t('appearance.language'))
      .setDesc(t('appearance.languageDesc'))
      .addText((inp) => {
        inp
          .setValue(
            t('appearance.languageFollows', {
              lang: `${appLang} → ${getFoLocale()}`,
            }),
          )
          .setDisabled(true)
      })
  }

  /** 旧版「写作」→ Freediving「日志」 */
  private renderJournal(el: HTMLElement) {
    new Setting(el).setName(t('journal.title')).setHeading()
    new Setting(el)
      .setName(t('journal.cabin'))
      .setDesc(t('journal.cabinDesc'))
      .addToggle((tog) => {
        tog.setValue(this.plugin.data.immersiveCabinEnabled)
        tog.onChange(async (v) => {
          this.plugin.data.immersiveCabinEnabled = v
          await this.plugin.saveSettings()
          this.plugin.rerenderOs()
        })
      })
    // Dive-log .fit/.uddf upload is only on 训练复盘 · 潜水日志 — not settings.
    new Setting(el)
      .setName(t('journal.openOs'))
      .setDesc(t('journal.openOsDesc'))
      .addButton((b) =>
        b.setButtonText(t('journal.open')).onClick(() => {
          void this.plugin.activateViews()
        }),
      )
  }

  private renderAi(el: HTMLElement) {
    new Setting(el).setName(t('ai.title')).setHeading()
    new Setting(el)
      .setName(t('ai.enable'))
      .setDesc(t('ai.enableDesc'))
      .addToggle((tog) => {
        tog.setValue(this.plugin.data.aiEnabled)
        tog.onChange(async (v) => {
          this.plugin.data.aiEnabled = v
          await this.plugin.saveSettings()
        })
      })
    new Setting(el)
      .setName(t('ai.provider'))
      .setDesc(t('ai.providerDesc'))
      .addText((inp) => {
        inp.setPlaceholder(t('ai.providerPh')).setDisabled(true)
      })
  }

  private renderLicense(el: HTMLElement) {
    renderLicensePanel(el, this.plugin, () => this.renderAll())
  }

  private renderUpdates(el: HTMLElement) {
    new Setting(el).setName(t('updates.title')).setHeading()

    const banner = el.createDiv({
      cls: 'fo-update-banner',
      attr: { role: 'status', 'aria-live': 'polite' },
    })
    const paintBanner = () => {
      banner.empty()
      const avail = this.plugin.updater.availableRelease
      const ver = this.plugin.updater.availableVersion
      const st = this.plugin.updater.state
      const busy =
        st.kind === 'checking' ||
        st.kind === 'downloading' ||
        st.kind === 'installing' ||
        st.kind === 'error'
      if (!busy && avail?.version && ver) {
        banner.addClass('is-available')
        banner.dataset.foAvailVersion = ver
        banner.createSpan({
          cls: 'fo-update-banner__tag',
          text: t('updates.hasNew'),
        })
        banner.createSpan({
          cls: 'fo-update-banner__msg',
          text: t('updates.availableMsg', {
            ver,
            cur: this.plugin.manifest.version,
          }),
        })
      } else {
        banner.removeClass('is-available')
        delete banner.dataset.foAvailVersion
        banner.createSpan({
          cls: 'fo-update-banner__msg',
          text: st.message || t('updates.notChecked'),
        })
      }
    }
    let installButton: {
      setDisabled: (disabled: boolean) => void
      setButtonText: (text: string) => void
    } | null = null
    const syncInstall = () => {
      const st = this.plugin.updater.state
      const busy = st.kind === 'downloading' || st.kind === 'installing'
      installButton?.setDisabled(busy || !this.plugin.updater.availableVersion)
      installButton?.setButtonText(
        st.kind === 'downloading'
          ? '正在下载…'
          : st.kind === 'installing'
            ? '正在安装…'
            : t('updates.install'),
      )
    }
    paintBanner()

    new Setting(el)
      .setName(t('updates.current'))
      .addText((inp) => {
        inp.setValue(this.plugin.manifest.version).setDisabled(true)
      })

    new Setting(el)
      .setName(t('updates.check'))
      .setDesc(t('updates.checkDesc'))
      .addButton((b) => {
        b.setButtonText(t('updates.check')).onClick(() => {
          void this.plugin.updater.check({ showNotice: true }).then(async (release) => {
            if (release) {
              await this.plugin.updater.install(release)
              return
            }
            this.plugin.updater.syncNotice({ force: true })
            this.renderAll()
          })
        })
      })

    const installHost = el.createDiv({ cls: 'fo-update-install-host' })
    const paintInstall = () => {
      const st = this.plugin.updater.state
      const show =
        !!this.plugin.updater.availableVersion ||
        st.kind === 'downloading' ||
        st.kind === 'installing'
      if (!show) {
        installHost.empty()
        installButton = null
        return
      }
      if (installHost.childElementCount) {
        syncInstall()
        return
      }
      new Setting(installHost)
        .setName(t('updates.install'))
        .setDesc(t('updates.installDesc'))
        .addButton((b) => {
          installButton = b
          b.buttonEl.classList.add('fo-update-install')
          b.setButtonText(t('updates.install'))
          b.setCta()
          syncInstall()
          b.onClick(() => {
            void this.plugin.updater.install()
          })
        })
    }
    this.unsubUpdates?.()
    this.unsubUpdates = this.plugin.updater.subscribe(() => {
      paintBanner()
      paintInstall()
    })

    new Setting(el)
      .setName(t('updates.notify'))
      .setDesc(t('updates.notifyDesc'))
      .addToggle((tog) => {
        tog.setValue(this.plugin.data.updateNotify)
        tog.onChange(async (v) => {
          this.plugin.data.updateNotify = v
          await this.plugin.saveSettings()
          this.plugin.updater.syncNotice({ force: true })
        })
      })

    const avail = this.plugin.updater.availableRelease
    if (avail?.notes || avail?.version) {
      const pre = el.createEl('pre', { cls: 'fo-update-notes' })
      pre.dataset.foAvailVersion = avail.version
      pre.textContent = avail.notes
        ? `${avail.version}\n${avail.notes}`
        : avail.version
    }
  }
}
