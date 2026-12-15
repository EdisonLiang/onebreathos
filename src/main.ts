import { Notice, Plugin, WorkspaceLeaf } from 'obsidian'
import { syncLocaleFromObsidian, t } from './i18n'
import { migratePlaintextSecrets } from './secretMigration'
import {
  DiveLocationMapModal,
  LessonCardModal,
  ProjectModal,
  SettingsModal,
  SwitchProjectModal,
} from './modals'
import { type AbilityPoint } from './abilityPoints'
import {
  ensureVaultLayout,
  feelingsForProject,
  loadAbilityLibrary,
  loadCapability,
  loadFeelings,
  loadProjects,
  loadSessions,
  seedAbilityNotes,
  seedCapability,
  seedDefaultTemplate,
  seedDemoProject,
  seedBookshelf,
  seedResources,
  sessionsForProject,
} from './notes'
import {
  SEED_BOARD_CARDS,
  SEED_LINKS,
  type BoardCard,
  type BoardSpan,
  type LoadLink,
} from './boardRoom'
import {
  ensureDiveLogFolders,
  loadDiveLogs,
  type FoDiveLog,
} from './diveLog'
import {
  emptyDictCatalog,
  type DictCatalogState,
} from './dictMcp'
import {
  ensureReviewFolders,
  loadReviews,
  type FoReview,
} from './reviews'
import { CoverController } from './cover'
import {
  FreedivingSettingTab,
  installSettingsNavChrome,
} from './settings'
import { ThemeController } from './theme'
import {
  defaultPluginData,
  migratePluginData,
  type FoCapability,
  type FoFeeling,
  type FoProject,
  type FoSession,
  type PluginData,
  type Room,
} from './types'
import { FoUpdater } from './updater'
import { isPluginOwnedPath } from './paths'
import {
  FoLicense,
  internalWrite,
  licenseAllowsRoom,
  licenseGate,
} from './license'
import { McpRuntime } from './mcpRuntime'
import {
  BookshelfReaderView,
  VIEW_TYPE_FO_READER,
  openBookshelfReader,
} from './bookshelfReader'
import {
  FreedivingMainView,
  FreedivingSidebarView,
  VIEW_TYPE_FO_MAIN,
  VIEW_TYPE_FO_SIDEBAR,
} from './view'

export default class FreedivingOsPlugin extends Plugin {
  data: PluginData = defaultPluginData()
  themeController = new ThemeController(this)
  coverController = new CoverController(this)
  updater = new FoUpdater(this)
  /** 使用授权（全功能锁 + MCP 握手验证 + 离线宽限）。 */
  license = new FoLicense(this)
  mcp = new McpRuntime(this)
  projects: FoProject[] = []
  sessions: FoSession[] = []
  feelings: FoFeeling[] = []
  reviews: FoReview[] = []
  diveLogs: FoDiveLog[] = []
  /** Ability point library (20-能力点 + seed). */
  abilityLibrary: AbilityPoint[] = []
  /** In-room writer focus path for 训练复盘 (runtime only). */
  reviewFocusPath: string | null = null
  /** Selected dive log path for 潜水日志 detail (runtime only; under 训练复盘). */
  diveLogFocusPath: string | null = null
  /**
   * 训练复盘 inner tab: reviews hub/writer vs dive logs.
   * Runtime only — dive logs are nested under review, not a sidebar room.
   */
  reviewTab: 'reviews' | 'dives' = 'reviews'
  /** 周期白板 runtime (seed plan surface — not persisted). */
  boardSpan: BoardSpan = 'week'
  boardLinkMode = false
  boardPickFrom: string | null = null
  boardCards: BoardCard[] = SEED_BOARD_CARDS.map((c) => ({ ...c }))
  boardLinks: LoadLink[] = SEED_LINKS.map((l) => ({ ...l }))
  /** 锦囊 (resources room) runtime */
  resourceQuery = ''
  /** Wiki menu id / title filter (全部 = all) */
  resourceCategory: string = '全部'
  resourceSelectedId = 'd1'
  resourceDrawerOpen = false
  resourceDrawnId: string | null = null
  /** 锦囊 shelf batch offset (一息-like 更换一批) */
  resourceShelfOffset = 0
  /** Last computed full-row spine count (responsive to shelf width) */
  resourceShelfCapacity = 0
  /** 锦囊随波 · DiveBuddy MCP Q&A (local vault cache first) */
  suiboQa: import('./suiboQa').SuiboQaCache = {
    version: 1,
    source: 'seed',
    syncedAt: '',
    items: [],
  }
  suiboQaEnsurePromise: Promise<import('./suiboQa').SuiboQaCache> | null = null
  /** In-flight answer hydrate for drawn Q */
  suiboHydratePromise: Promise<void> | null = null
  /** In-flight full KB question sync */
  suiboSyncPromise: Promise<import('./suiboQa').SuiboQaCache> | null = null
  /** 词典抽屉：抽出词卡是否收起；wiki 目录菜单 id 或 全部 */
  resourceDictCardHidden = false
  resourceDictGroup: string = '全部'
  /** 词典抽屉 grid：是否展开其余分类 */
  resourceDrawersExpanded = false
  /** 词典数据源：static seed 或 DiveBuddy MCP（连接成功时替换） */
  dictCatalog: DictCatalogState = emptyDictCatalog()
  /** In-flight MCP dict ensure — coalesce refreshes */
  dictEnsurePromise: Promise<DictCatalogState> | null = null
  /** In-flight keyword-tree sync (groups / category_path only) */
  dictTreeSyncPromise: Promise<DictCatalogState> | null = null
  /** Remote MCP search hits for current query (null = not fetched) */
  resourceMcpHits: import('./resourcesRoom').DictEntry[] | null = null
  resourceMcpHitsQuery = ''
  /** 在词典里寻找 · result list page (1-based; 10 / page) */
  resourceDictSearchPage = 1
  /** 资料目录 · 一息 mid layout (index cards → entries → reader) */
  resourceCatalogueOpen = false
  resourceCatalogueNodeId: string | null = null
  /** Expanded L1 keys (legacy / reader expand) */
  resourceCatalogueExpanded: string[] = []
  resourceCatalogueFilter = ''
  /** Catalogue tab (dictionary only; tips/mine removed) */
  resourceCatalogueTab = 'dict' as const
  /** Left 目录索引 selection: `all` or L1 group id */
  resourceCatalogueSideId: string = 'all'
  /** When set, right pane lists entries for this L1/L2 key (before reader) */
  resourceCatalogueBrowseKey: string | null = null
  /** 笔记本 room runtime (一息 layout) */
  notebookQuery = ''
  notebookCategory: string = '全部'
  /** Selected list item: notebook note id OR shelf path */
  notebookSelectedId: string | null = null
  notebookSelectedKind: 'note' | 'shelf' = 'note'
  notebookSort: 'recent' | 'created' | 'title' = 'recent'
  /** Optional filter: 全部 | none (unlinked) | project id */
  notebookProjectFilter: string = '全部'
  notebookDetailQuery = ''
  capability: FoCapability = {
    external_goal: '',
    weakness: '',
    fear: '',
    false_belief: '',
    bad_strategy: '',
    target_behavior: '',
    strength: '',
    completeness: 0,
    path: '50-能力画像.md',
  }
  /**
   * 索引变化后的重读重绘定时器。
   *
   * 批量导入时，Obsidian 会连着发一串 changed —— 一次导入 50 条日志就是 50 次
   * 事件。挨个重读重绘会把导入拖慢（读的数量一轮比一轮多）。这里合并成一次：
   * 静默一小段时间，等这批改动静下来再重读一次。
   */
  private vaultRefreshTimer: number | null = null

  async onload() {
    const rawData: unknown = await this.loadData()
    this.data = migratePluginData(rawData)
    // 日夜档从旧的 'day'（当年那版的默认值，多数人没主动挑过）迁到 auto。
    // 迁过一次就把标记落盘 —— 之后用户手动选日间/夜间就一直算数，不再被拽回去。
    const rawAutoMigrated =
      !!rawData && typeof rawData === 'object'
        ? (rawData as Record<string, unknown>).themeAutoMigrated === true
        : false
    if (this.data.themeAutoMigrated && !rawAutoMigrated) {
      await this.saveData(this.data)
    }
    // UI language follows Obsidian app language (English pack first).
    const locale = syncLocaleFromObsidian()
    if (this.data.locale !== locale) {
      this.data.locale = locale
      await this.saveData(this.data)
    }

    this.registerView(
      VIEW_TYPE_FO_SIDEBAR,
      (leaf) => new FreedivingSidebarView(leaf, this),
    )
    this.registerView(
      VIEW_TYPE_FO_MAIN,
      (leaf) => new FreedivingMainView(leaf, this),
    )
    this.registerView(
      VIEW_TYPE_FO_READER,
      (leaf) => new BookshelfReaderView(leaf, this),
    )

    this.addSettingTab(new FreedivingSettingTab(this))
    installSettingsNavChrome(this)
    this.themeController.applyAll()
    // 跟随档：Obsidian 换主题（css-change）与系统切深浅色都接上
    this.themeController.startAutoWatch()
    this.updater.hydrateFromData()
    this.updater.scheduleAutoCheck()
    // 授权：读回记录算出状态，之后每 24h 静默复验一次。
    this.license.hydrate()
    this.license.scheduleAutoCheck()
    // 上次停在「周期工具」那一组，而现在没激活 —— 落回总看板，别开天窗。
    if (!licenseAllowsRoom(this.data.room)) {
      this.data.room = 'home'
      void this.saveSettings()
    }

    this.addCommand({
      id: 'check-updates',
      name: t('commands.checkUpdates'),
      callback: () => void this.updater.check({ showNotice: true }),
    })

    this.registerMarkdownPostProcessor((el, ctx) => {
      this.coverController.process(el, ctx)
    })
    this.registerEvent(
      this.app.metadataCache.on('changed', (file) => {
        if (this.coverController.isEnabled()) {
          this.coverController.applyOpenViews()
        }
        // 插件自有目录里的笔记变了 → 数据可能已经过期，重新读一遍并重绘。
        // 用户在 Obsidian 里直接改了笔记（绕开插件写入）时，靠这条保持同步。
        if (!isPluginOwnedPath(file.path)) return
        this.scheduleVaultRefresh()
      }),
    )
    this.registerEvent(
      this.app.workspace.on('layout-change', () => {
        if (this.coverController.isEnabled()) {
          this.coverController.applyOpenViews()
        }
      }),
    )

    await this.bootstrapVault()
    await this.refreshFromVault()

    // 明文密钥搬进密钥存储（首选 Obsidian 自带钥匙串，配置里只留引用）
    void migratePlaintextSecrets(this).then((r) => {
      if (r.migrated > 0) new Notice(r.note)
      else if (r.upgraded > 0) new Notice(r.note)
      else if (r.normalized > 0) new Notice(r.note)
      else if (r.skipped > 0) new Notice(r.note)
    })

    this.addRibbonIcon('home', t('brandFull'), () => {
      void this.activateViews()
    })

    this.addCommand({
      id: 'open-os',
      name: t('commands.openOs'),
      callback: () => void this.activateViews(),
    })
    this.addCommand({
      id: 'open-lesson-card-templates',
      name: t('commands.lessonCards'),
      callback: () => new LessonCardModal(this).open(),
    })
    this.addCommand({
      id: 'create-lesson-card-template',
      name: t('commands.newLessonCard'),
      callback: () => {
        if (!licenseGate('newTemplate')) return
        new LessonCardModal(this, { create: true }).open()
      },
    })
    this.addCommand({
      id: 'new-project',
      name: t('modals.newProject'),
      callback: () => {
        if (!licenseGate('newProject')) return
        new ProjectModal(this).open()
      },
    })
    this.addCommand({
      id: 'switch-project',
      name: t('modals.switchProject'),
      callback: () => new SwitchProjectModal(this).open(),
    })
    this.addCommand({
      id: 'open-settings',
      name: t('commands.openSettings'),
      callback: () => {
        // 一息-style settings chrome (page tabs). Also registered as PluginSettingTab.
        new SettingsModal(this).open()
      },
    })

    this.app.workspace.onLayoutReady(() => {
      const side = this.data.openBinderOnStartup
      const main = this.data.openHomeOnStartup
      if (side || main) {
        void this.activateViews({ side, main })
      }
    })
  }

  onunload() {
    void this.mcp.onunload()
    this.coverController.destroy()
    this.themeController.clear()
    if (this.vaultRefreshTimer != null) {
      window.clearTimeout(this.vaultRefreshTimer)
      this.vaultRefreshTimer = null
    }
  }

  /**
   * 合并一串索引变化：静默一小段时间，等这批改动静下来再重读一次。
   *
   * 插件自己写入的路径在写完之后已经重读过了 —— 这条主要服务「用户在 Obsidian 里
   * 直接改笔记」的情况，所以延迟一点不影响体感。
   */
  private scheduleVaultRefresh(): void {
    if (this.vaultRefreshTimer != null) {
      window.clearTimeout(this.vaultRefreshTimer)
    }
    this.vaultRefreshTimer = window.setTimeout(() => {
      this.vaultRefreshTimer = null
      void this.refreshFromVault().then(() => this.rerenderOs())
    }, 200)
  }

  /** Open in-app warm-paper reader for a local-shelf note. */
  async openBookshelfReader(notePath: string) {
    // 阅读器属于「周期工具」那一组 —— 未激活时不开。
    if (!licenseAllowsRoom('bookshelf')) {
      licenseGate('openTools')
      return
    }
    await openBookshelfReader(this, notePath)
  }

  async saveSettings() {
    await this.saveData(this.data)
  }

  /** Open plugin settings on 更新 tab (一息 openUpdateSettings). */
  openUpdateSettings(): boolean {
    this.data.settingsPage = 'updates'
    void this.saveSettings()
    const settings = (
      this.app as unknown as {
        setting?: {
          open?: () => void
          openTabById?: (id: string) => void
        }
      }
    ).setting
    if (typeof settings?.open !== 'function') {
      new Notice(t('updates.openHint'))
      return false
    }
    settings.open()
    settings.openTabById?.(this.manifest.id)
    return true
  }

  /** Open plugin settings on 授权 tab (一息 openLicenseSettings). */
  openLicenseSettings(): boolean {
    this.data.settingsPage = 'license'
    void this.saveSettings()
    const settings = (
      this.app as unknown as {
        setting?: {
          open?: () => void
          openTabById?: (id: string) => void
        }
      }
    ).setting
    if (typeof settings?.open !== 'function') {
      new Notice(t('license.openHint'))
      return false
    }
    settings.open()
    settings.openTabById?.(this.manifest.id)
    return true
  }

  /** Open 一息 chrome in Obsidian's native left sidebar + main content pane. */
  async activateViews(opts?: { side?: boolean; main?: boolean }) {
    const { workspace } = this.app
    const openSide = opts?.side !== false
    const openMain = opts?.main !== false

    if (openSide) {
      let sideLeaf: WorkspaceLeaf | null =
        workspace.getLeavesOfType(VIEW_TYPE_FO_SIDEBAR)[0] ?? null
      if (!sideLeaf) {
        sideLeaf = workspace.getLeftLeaf(false)
        if (!sideLeaf) {
          sideLeaf = workspace.getLeaf('tab')
        }
        await sideLeaf.setViewState({
          type: VIEW_TYPE_FO_SIDEBAR,
          active: true,
        })
      }
      void workspace.revealLeaf(sideLeaf)
      if (workspace.leftSplit?.collapsed) {
        workspace.leftSplit.expand()
      }
    }

    if (openMain) {
      let mainLeaf: WorkspaceLeaf | null =
        workspace.getLeavesOfType(VIEW_TYPE_FO_MAIN)[0] ?? null
      if (!mainLeaf) {
        mainLeaf = workspace.getLeaf('tab')
        await mainLeaf.setViewState({
          type: VIEW_TYPE_FO_MAIN,
          active: true,
        })
      }
      void workspace.revealLeaf(mainLeaf)
    }
  }

  private async bootstrapVault() {
    try {
      // 种子内容豁免授权 —— 未激活的用户也要能看到一个「只读演示」的库，
      // 而不是打开插件空空如也。
      await internalWrite(async () => {
        await ensureVaultLayout(this.app)
        await ensureReviewFolders(this.app)
        await ensureDiveLogFolders(this.app)
        await seedAbilityNotes(this.app)
        await seedDefaultTemplate(this.app)
        await seedCapability(this.app)
        await seedResources(this.app)
        await seedBookshelf(this.app)
        await seedDemoProject(this.app)
      })
    } catch (e) {
      console.error('Freediving OS bootstrap failed', e)
      new Notice('Freediving OS 库初始化部分失败，见控制台')
    }
  }

  async refreshFromVault() {
    // 每个 loader 单独兜住：某一类笔记读坏了（比如 frontmatter 写坏了），
    // 不该把整次刷新打断 —— 打断的话调用方后面的界面重绘就不会执行，
    // 用户看到的就是「点了完全没反应」。
    const load = <T>(label: string, fn: () => T): T | undefined => {
      try {
        return fn()
      } catch (e) {
        console.error(`[freediving-os] 读取 ${label} 失败`, e)
        return undefined
      }
    }
    const loadAsync = async <T>(label: string, fn: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await fn()
      } catch (e) {
        console.error(`[freediving-os] 读取 ${label} 失败`, e)
        return undefined
      }
    }

    this.projects = load('项目', () => loadProjects(this.app)) ?? this.projects
    this.sessions = load('课次', () => loadSessions(this.app)) ?? this.sessions
    this.feelings = load('感觉', () => loadFeelings(this.app)) ?? this.feelings
    this.reviews = load('复盘', () => loadReviews(this.app)) ?? this.reviews
    this.diveLogs = load('潜水日志', () => loadDiveLogs(this.app)) ?? this.diveLogs
    this.abilityLibrary =
      load('能力点', () => loadAbilityLibrary(this.app)) ?? this.abilityLibrary
    this.capability =
      (await loadAsync('能力画像', () => loadCapability(this.app))) ??
      this.capability

    if (
      !this.data.activeProjectId ||
      !this.projects.some((p) => p.id === this.data.activeProjectId)
    ) {
      this.data.activeProjectId = this.projects[0]?.id ?? null
    }
    const sessions = this.visibleSessions()
    if (
      !this.data.activeSessionId ||
      !sessions.some((s) => s.id === this.data.activeSessionId)
    ) {
      // 优先选本项目的课次；本项目没有课次时才退到全局课次。
      this.data.activeSessionId =
        sessions.find((s) => s.project_id)?.id ?? sessions[0]?.id ?? null
    }
  }

  getActiveProject(): FoProject | null {
    return (
      this.projects.find((p) => p.id === this.data.activeProjectId) ??
      this.projects[0] ??
      null
    )
  }

  visibleSessions(): FoSession[] {
    // 全局笔记（没有 project_id）在每个项目下都可见 —— 与「全局感觉」同理。
    return sessionsForProject(this.sessions, this.getActiveProject()?.id ?? null)
  }

  getActiveSession(): FoSession | null {
    return (
      this.visibleSessions().find(
        (s) => s.id === this.data.activeSessionId,
      ) ??
      this.visibleSessions()[0] ??
      null
    )
  }

  visibleFeelings(): FoFeeling[] {
    return feelingsForProject(
      this.feelings,
      this.getActiveProject()?.id ?? null,
    )
  }

  async openRoom(room: Room) {
    // 「周期工具」那一组（本地书架 / 笔记本 / 锦囊 / 词典抽屉）要激活码 ——
    // 未激活时入口不显示，这里也不让进。
    if (!licenseAllowsRoom(room)) {
      licenseGate('openTools')
      return
    }
    // Legacy / deep-link: standalone 潜水日志 → 训练复盘 · 潜水日志 tab
    if (room === 'logs') {
      this.data.room = 'review'
      this.reviewTab = 'dives'
      this.reviewFocusPath = null
      await this.saveSettings()
      await this.ensureMainOpen()
      this.rerenderOs()
      return
    }
    this.data.room = room
    if (room !== 'review') {
      this.reviewFocusPath = null
      this.diveLogFocusPath = null
      this.reviewTab = 'reviews'
    }
    await this.saveSettings()
    await this.ensureMainOpen()
    this.rerenderOs()
  }

  openReviewWriter(path: string | null) {
    this.data.room = 'review'
    this.reviewTab = 'reviews'
    this.diveLogFocusPath = null
    this.reviewFocusPath = path
    this.rerenderOs()
  }

  /** Open 训练复盘 → 潜水日志 tab (list or clear detail). */
  openDiveLogs() {
    this.data.room = 'review'
    this.reviewTab = 'dives'
    this.reviewFocusPath = null
    this.diveLogFocusPath = null
    void this.saveSettings()
    this.rerenderOs()
  }

  openDiveLogDetail(path: string | null) {
    this.data.room = 'review'
    this.reviewTab = 'dives'
    this.reviewFocusPath = null
    this.diveLogFocusPath = path
    void this.saveSettings()
    this.rerenderOs()
  }

  /**
   * Open 地图选点 against an existing dive (or a Capiz test pin).
   * Used for live Obsidian verification / DevTools.
   */
  openDiveLocationMapTest(divePath?: string | null) {
    const dive =
      (divePath && this.diveLogs.find((d) => d.path === divePath)) ||
      this.diveLogs[0] ||
      ({
        id: 'test-dive',
        source: 'fit',
        sourceFile: 'test.fit',
        title: '地图选点测试 · Capiz',
        datetime: '2024-06-01T04:00:00.000Z',
        date: '2024-06-01',
        durationSec: 60,
        maxDepthM: 20,
        avgDepthM: 10,
        site: 'Capiz',
        lat: 11.58,
        lon: 122.93,
        mode: null,
        device: null,
        sampleRateHz: null,
        avgSpeedMps: null,
        maxSpeedMps: null,
        avgTempC: null,
        minTempC: null,
        maxTempC: null,
        surfaceIntervalSec: null,
        weather: null,
        samples: [],
        path: '',
        projectId: null,
        sessionId: null,
        importedAt: new Date().toISOString(),
      } satisfies FoDiveLog)
    new DiveLocationMapModal(this, dive, (next) => {
      const idx = this.diveLogs.findIndex((x) => x.path === next.path)
      if (idx >= 0) this.diveLogs[idx] = next
      else if (next.path) this.diveLogs.unshift(next)
      if (next.path) this.diveLogFocusPath = next.path
      this.rerenderOs()
    }).open()
  }

  setReviewTab(tab: 'reviews' | 'dives') {
    this.data.room = 'review'
    this.reviewTab = tab
    if (tab === 'reviews') this.diveLogFocusPath = null
    if (tab === 'dives') this.reviewFocusPath = null
    void this.saveSettings()
    this.rerenderOs()
  }

  private async ensureMainOpen() {
    const { workspace } = this.app
    if (workspace.getLeavesOfType(VIEW_TYPE_FO_MAIN).length === 0) {
      const leaf = workspace.getLeaf('tab')
      await leaf.setViewState({ type: VIEW_TYPE_FO_MAIN, active: true })
      void workspace.revealLeaf(leaf)
    } else {
      void workspace.revealLeaf(workspace.getLeavesOfType(VIEW_TYPE_FO_MAIN)[0])
    }
  }

  rerenderOs() {
    for (const leaf of this.app.workspace.getLeavesOfType(
      VIEW_TYPE_FO_SIDEBAR,
    )) {
      const view = leaf.view
      if (view instanceof FreedivingSidebarView) view.rerender()
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FO_MAIN)) {
      const view = leaf.view
      if (view instanceof FreedivingMainView) view.rerender()
    }
  }
}
