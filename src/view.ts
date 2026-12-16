import {
  ItemView,
  MarkdownRenderer,
  Menu,
  Notice,
  WorkspaceLeaf,
  requestUrl,
  setIcon,
} from 'obsidian'
import {
  Chart,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
  type ChartConfiguration,
} from 'chart.js'
import { foChartTokens } from './chartTokens'
import { destroyChartsIn } from './chartLifecycle'
import { planetStageSvg } from './planetRadar'
import type FreedivingOsPlugin from './main'
import { getFoLocale, roomLabel, syncLocaleFromObsidian, t } from './i18n'
import { confirmFo, promptFo } from './dialogs'
import { onAsync } from './async'
import { parseSvg } from './svg'
import { BookshelfImportModal } from './bookshelfImport'
import {
  DiveLocationMapModal,
  DiveLogDeleteModal,
  DiveLogLinkModal,
  FeelingHatchModal,
  LessonCardModal,
  NewSessionModal,
  ProjectModal,
  SwitchProjectModal,
} from './modals'
import {
  createFeelingNote,
  FEELING_COLUMNS,
  feelingColumnLabel,
  lastReadBookshelfNote,
  loadBookshelfNotes,
  moveFeelingNote,
  seedBookshelf,
  sessionLogSection,
  sessionPlanSection,
  setsBodySection,
  setsYamlBlock,
  updateSessionMeta,
} from './notes'
import {
  PLAN_FIELD_KEYS,
  PLAN_FIELD_META,
  TRAINING_PLAN_FIELDS,
  assignSetTypes,
  defaultPlan,
  inferTrainingType,
  isWaterTraining,
  planSafetyNote,
  resolveSetType,
  trainingTypeLabel,
} from './trainingTypes'
import { ensureShelfCover } from './bookshelfCover'
import { createFoDeskPaper, type FoPaperHandle } from './paper'
import { FOLDERS, newId } from './paths'
import {
  columnsFor,
  composeBoardCards,
  visibleCards,
  type LoadLevel,
} from './boardRoom'
import {
  activeDictEntries,
  activeDictMenus,
  activeDictNodes,
  buildConceptDrawerFacets,
  ensureDictCatalog,
  findWikiNodeByKnowledgeId,
  findWikiNodeBySlug,
  hasConceptSubcatTaxonomy,
  hydrateDictEntry,
  menuEntryCount,
  needsFullWikiBody,
  nodeGroupId,
  nodesForDictFacet,
  searchDictViaMcp,
  syncDictKeywordTree,
  wikiLeafIconKind,
  wikiNodeIdForSlug,
  type WikiNode,
  type WikiRef,
} from './dictMcp'
import {
  DICT_CATEGORIES,
  DICT_ENTRIES,
  JINNANG_TIPS,
  drawJinnang,
  filterEntries,
} from './resourcesRoom'
import {
  drawSuiboQa,
  ensureSuiboQa,
  hydrateSuiboAnswer,
  syncSuiboQaFromKb,
  type SuiboQaItem,
} from './suiboQa'
import {
  createNotebookNote,
  deleteNotebookNote,
  filterNotebookNotes,
  filterShelfItemsByQuery,
  indexShelfReadingNotes,
  listNotebookShelfItems,
  loadNotebookCategories,
  loadShelfExcerpts,
  listNotebookNotes,
  saveNotebookCategories,
  saveNotebookNote,
  syncShelfAnnotationsToNotebook,
  updateShelfAnnotationThought,
  type NotebookCategory,
  type NotebookNote,
} from './notebookRoom'
import { PLANET_BLURB, planetStatsFromVault } from './planetRoom'
import {
  kindLabel,
  type AbilityPoint,
} from './abilityPoints'
import {
  abilityGraphSvg,
  buildAbilityGraph,
  coOccurrenceEdges,
  mergeEdgeDefs,
  SEED_ABILITY_EDGES,
} from './abilityGraph'
import { bindAbilityGraphInteraction } from './abilityGraphInteractive'
import {
  bindFeelingPoolField,
  type FeelingPoolFieldHandle,
} from './feelingPoolField'
import {
  averageLevel,
  partitionAbilities,
  PORTRAIT_FIELDS,
  progressForAbilities,
  resolveAbilityLibrary,
  type AbilityProgress,
  type PortraitFieldKey,
} from './abilityPortrait'
import {
  defaultDualGoals,
  inferTrack,
  partitionByTrack,
  type NervousTrack,
} from './nervousTrack'
import {
  deriveSampleRateHz,
  diveLogsForSession,
  enrichDiveWeather,
  formatDuration,
  parseDiveFile,
  saveDiveLocationAndWeather,
  suggestSessionForDive,
  updateDiveLocation,
  writeDiveLogNotes,
  type DiveSample,
  type FoDiveLog,
} from './diveLog'
import { weatherCodeLabel } from './openMeteo'
import {
  computeReviewStats,
  createOrOpenReview,
  localDateKey,
  parseReviewSections,
  reviewStatRows,
  reviewStreakDays,
  writeReviewSections,
  type ReviewPeriod,
} from './reviews'
import {
  ROOM_DEFS,
  roomInNav,
  TRAINING_TYPES,
  type FoFeeling,
  type FoProject,
  type FoSession,
  type Room,
  type SidebarTab,
  type TrainingType,
} from './types'
import { licenseAllowsRoom } from './license'
import { isUnauthorizedError } from './authErrors'

Chart.register(
  LineController,
  LineElement,
  PointElement,
  LinearScale,
  Filler,
  Tooltip,
  Legend,
)

/** Native Obsidian left-sidebar leaf. */
export const VIEW_TYPE_FO_SIDEBAR = 'freediving-os-sidebar'
/** Main / center pane leaf. */
export const VIEW_TYPE_FO_MAIN = 'freediving-os-main'

/** @deprecated use VIEW_TYPE_FO_MAIN */
export const VIEW_TYPE_FO = VIEW_TYPE_FO_MAIN

const ROOM_ICONS: Record<Room, string> = {
  home: 'home',
  desk: 'clipboard-list',
  cabin: 'focus',
  pool: 'droplets',
  review: 'notebook',
  logs: 'waves',
  board: 'columns-3',
  bookshelf: 'book-open',
  notebook: 'notebook-pen',
  resources: 'library',
  dict: 'book',
  planet: 'orbit',
  ability: 'user',
}

/**
 * 项目周期的当前进度 —— 未开始 / 第 N 周 / 已结束。
 *
 * 只在界面上显示，不写进笔记正文：写进去的「第 3 周」下周就过期了，
 * 笔记里留「持续 + 起止」这类设定值就够。
 */
function projectPeriodProgress(
  project: FoProject,
  today = localDateKey(),
): string | null {
  const start = project.start_date
  const end = project.end_date
  if (!start && !end) return null
  if (start && today < start) return t('training.notStarted')
  if (end && today > end) return t('training.ended')
  const weeks = project.period_weeks
  if (!start || weeks == null) return null
  const days = Math.floor(
    (Date.parse(today) - Date.parse(start)) / 86400000,
  )
  if (!Number.isFinite(days)) return null
  const week = Math.min(weeks, Math.max(1, Math.floor(days / 7) + 1))
  return t('training.weekOf', { n: week, total: weeks })
}

/** 项目周期的一行摘要 —— 持续周数 + 起止日期（设定值） */
function projectPeriodText(project: FoProject): string {
  const bits: string[] = []
  if (project.period_weeks != null)
    bits.push(t('training.weeksShort', { n: project.period_weeks }))
  if (project.start_date || project.end_date) {
    bits.push(`${project.start_date ?? '—'} → ${project.end_date ?? '—'}`)
  }
  return bits.join(' · ')
}

/** 复盘自动统计的每一行 —— 与复盘笔记共用 reviews.ts 里的同一套口径 */

/** 计划输入框的值 —— 空串算没填 */
function readPlanValue(
  inp: HTMLInputElement | undefined,
  kind: 'text' | 'number',
): string | number | undefined {
  if (!inp) return undefined
  const raw = inp.value.trim()
  if (!raw) return undefined
  if (kind === 'number') {
    const n = Number(raw)
    return Number.isFinite(n) ? n : undefined
  }
  return raw
}

/** 计划输入框的数值 —— 没填或填错都当空 */
function readPlanNumber(inp: HTMLInputElement | undefined): number | undefined {
  const v = readPlanValue(inp, 'number')
  return typeof v === 'number' ? v : undefined
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined
}

/** 把读数夹在区间里 —— 超出就取边界，没填就不写 */
function clampValue(
  value: number | undefined,
  min: number,
  max: number
): number | undefined {
  if (value == null || !Number.isFinite(value)) return undefined
  return Math.min(max, Math.max(min, Math.round(value)))
}

function themeRoot(el: HTMLElement, plugin: FreedivingOsPlugin) {
  el.addClass('fo-os-root')
  if (plugin.themeController.effectiveTheme() === 'night') el.addClass('fo-theme-night')
  else el.removeClass('fo-theme-night')
  if (plugin.data.themeDensity === 'compact') el.addClass('fo-density-compact')
  else el.removeClass('fo-density-compact')
  if (plugin.themeController.paperLines()) el.addClass('fo-paper-lines')
  else el.removeClass('fo-paper-lines')
  if (!plugin.themeController.motionEffects()) el.addClass('fo-motion-off')
  else el.removeClass('fo-motion-off')
  const desk = plugin.themeController.activeDesk()
  if (desk) el.setAttribute('data-fo-desk', desk)
  else el.removeAttribute('data-fo-desk')
}

/* ---------- Left sidebar (Workspace left leaf) — 一息 binder chrome ---------- */

export class FreedivingSidebarView extends ItemView {
  plugin: FreedivingOsPlugin

  constructor(leaf: WorkspaceLeaf, plugin: FreedivingOsPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  getViewType() {
    return VIEW_TYPE_FO_SIDEBAR
  }

  getDisplayText() {
    return t('brand')
  }

  getIcon() {
    return 'home'
  }

  async onOpen() {
    this.render()
  }

  async onClose() {
    destroyChartsIn(this.contentEl)
    this.contentEl.empty()
  }

  rerender() {
    this.render()
  }

  private render() {
    syncLocaleFromObsidian()
    const root = this.contentEl
    destroyChartsIn(root)
    root.empty()
    themeRoot(root, this.plugin)
    root.addClass('fo-native-sidebar')

    const side = root.createDiv({ cls: 'fo-sidebar' })
    const d = this.plugin.data

    /* No Obsidian-style nav-header strip (folder/search/bookmarks/collapse)
       — hidden via CSS on .nav-header when 一息 theme is active; FO chrome
       starts at brand + primary tabs. */

    /* Brand — 一息 shows product name as hero */
    const brand = side.createDiv({ cls: 'fo-brand-block' })
    brand.createDiv({ cls: 'fo-brand-mark', text: t('brand') })

    /* Primary tabs: Overview / Current */
    const tabs = side.createDiv({ cls: 'fo-side-tabs' })
    for (const tab of [
      { id: 'overview' as const, label: t('tabs.overview') },
      { id: 'current' as const, label: t('tabs.current') },
    ]) {
      const btn = tabs.createEl('button', {
        cls: 'fo-side-tab' + (d.sidebarTab === tab.id ? ' is-active' : ''),
        text: tab.label,
        attr: { type: 'button' },
      })
      btn.addEventListener('click', () => void this.setTab(tab.id))
    }

    const body = side.createDiv({ cls: 'fo-side-body' })
    if (d.sidebarTab === 'overview') this.renderOverview(body)
    else this.renderCurrent(body)

    /* Footer actions only — no username / settings gear (prefs) */
    if (d.sidebarTab === 'overview') {
      const foot = side.createDiv({ cls: 'fo-side-foot' })
      const actions = foot.createDiv({ cls: 'fo-foot-actions' })
      actions
        .createEl('button', {
          cls: 'fo-foot-action',
          text: t('footer.newProject'),
          attr: { type: 'button' },
        })
        .addEventListener('click', () => new ProjectModal(this.plugin).open())
      // Dive-log .fit/.uddf upload lives only under 训练复盘 · 潜水日志 — no sidebar import.
    }
  }

  private async setTab(id: SidebarTab) {
    this.plugin.data.sidebarTab = id
    await this.plugin.saveSettings()
    this.render()
  }

  private async newSession() {
    const project = this.plugin.getActiveProject()
    if (!project) {
      new Notice(t('project.pickFirst'))
      return
    }
    // 新建课次要先定训练类型 —— 陆地 / 泳池 / 深度是三种不同的训练，
    // 类型定了，训练台上的计划细节表单才知道该问哪些问题。
    new NewSessionModal(this.plugin).open()
  }

  private renderOverview(body: HTMLElement) {
    // 当前项目卡只留在「当前项目」页。总览从房间导航开始。
    body.createEl('h3', { cls: 'fo-nav-heading', text: t('sections.daily') })
    const daily = body.createDiv({ cls: 'fo-room-nav' })
    for (const room of ROOM_DEFS.filter(
      (r) => r.section === 'daily' && roomInNav(r, 'overview'),
    )) {
      this.roomButton(daily, room.id, roomLabel(room.id), room.hint)
    }
    // 「周期工具」这一组要激活码 —— 未激活时整组不出现（连标题也不摆）。
    const toolsRooms = ROOM_DEFS.filter(
      (r) => r.section === 'tools' && roomInNav(r, 'overview'),
    ).filter((r) => licenseAllowsRoom(r.id))
    if (toolsRooms.length) {
      body.createEl('h3', {
        cls: 'fo-nav-heading',
        text: t('sections.tools'),
        attr: { 'data-fo-overview-tools-heading': '1' },
      })
      const tools = body.createDiv({
        cls: 'fo-room-nav',
        attr: { 'data-fo-overview-tools': '1' },
      })
      for (const room of toolsRooms) {
        this.roomButton(tools, room.id, roomLabel(room.id), room.hint)
      }
    }
  }

  /** 项目标题旁的铅笔 —— 打开项目编辑（名称 / 类型 / 起步流程 / 周期） */
  private mountProjectEdit(titleRow: HTMLElement, project: FoProject) {
    const edit = titleRow.createSpan({
      cls: 'fo-project-edit',
      attr: {
        role: 'button',
        tabindex: '0',
        'aria-label': t('training.edit'),
        'data-fo-project-edit': '1',
      },
    })
    setIcon(edit, 'pencil')
    const open = (ev: Event) => {
      ev.preventDefault()
      ev.stopPropagation()
      new ProjectModal(this.plugin, { project }).open()
    }
    edit.addEventListener('click', open)
    edit.addEventListener('keydown', (ev) => {
      const k = ev.key
      if (k === 'Enter' || k === ' ') open(ev)
    })
  }

  private renderCurrent(body: HTMLElement) {
    const project = this.plugin.getActiveProject()
    if (!project) {
      body.createDiv({ cls: 'fo-empty', text: t('project.pickFirst') })
      return
    }

    /* Project header — cover + title + Switch */
    const header = body.createDiv({ cls: 'fo-current-header' })
    header.createDiv({
      cls: 'fo-project-cover',
      text: project.project_type.replace('AIDA', 'A').slice(0, 3),
    })
    const profile = header.createDiv({ cls: 'fo-project-profile' })
    const titleRow = profile.createDiv({ cls: 'fo-project-title-row' })
    titleRow.createDiv({ cls: 'fo-project-title', text: project.title })
    this.mountProjectEdit(titleRow, project)
    const sessions = this.plugin.visibleSessions()
    profile.createDiv({
      cls: 'fo-project-meta',
      text: sessions.length
        ? t('project.sessionsMeta', {
            n: sessions.length,
            type: project.start_flow,
          })
        : t('project.noSessions'),
    })
    const period = projectPeriodText(project)
    if (period) {
      profile.createDiv({ cls: 'fo-project-period', text: period })
    }
    // 进度单独一行 —— 周期那行在侧栏宽度下会被省略号截掉。
    const progress = projectPeriodProgress(project)
    if (progress) {
      profile.createDiv({ cls: 'fo-project-progress', text: progress })
    }
    const switchBtn = header.createEl('button', {
      cls: 'fo-project-switch',
      text: t('project.switch'),
      attr: { type: 'button' },
    })
    const chev = switchBtn.createSpan({ cls: 'fo-project-switch-chev' })
    setIcon(chev, 'chevron-down')
    switchBtn.addEventListener('click', () =>
      new SwitchProjectModal(this.plugin).open(),
    )

    /* Current-project rooms: 训练复盘 lives here (not 总览); cabin/desk too */
    body.createEl('h3', {
      cls: 'fo-nav-heading',
      text: t('sections.currentRooms'),
    })
    const currentNav = body.createDiv({ cls: 'fo-room-nav' })
    for (const room of ROOM_DEFS.filter(
      (r) => r.section === 'daily' && roomInNav(r, 'current') && r.id !== 'home',
    )) {
      this.roomButton(currentNav, room.id, roomLabel(room.id), room.hint)
    }

    /* Tool grid — icon + label */
    const tools = body.createDiv({ cls: 'fo-tool-grid' })
    const toolMap: {
      key: 'desk' | 'cards' | 'feel' | 'ability' | 'cabin' | 'board' | 'review'
      room: Room
      icon: string
      openCards?: boolean
    }[] = [
      { key: 'desk', room: 'desk', icon: 'clipboard-list' },
      { key: 'cards', room: 'desk', icon: 'layers', openCards: true },
      { key: 'cabin', room: 'cabin', icon: 'focus' },
      { key: 'review', room: 'review', icon: 'notebook' },
      { key: 'feel', room: 'pool', icon: 'droplets' },
      { key: 'ability', room: 'ability', icon: 'user' },
    ]
    for (const tool of toolMap) {
      const btn = tools.createEl('button', {
        cls: 'fo-tool',
        attr: { type: 'button' },
      })
      const ic = btn.createSpan({ cls: 'fo-tool-icon' })
      setIcon(ic, tool.icon)
      btn.createSpan({ text: t(`tools.${tool.key}`) })
      btn.addEventListener('click', () => {
        if (tool.openCards) new LessonCardModal(this.plugin).open()
        else void this.plugin.openRoom(tool.room)
      })
    }

    /* Quick actions — +New session / New template */
    const quick = body.createDiv({ cls: 'fo-tree-actions' })
    quick
      .createEl('button', {
        cls: 'fo-tree-action',
        text: t('current.newSession'),
        attr: { type: 'button' },
      })
      .addEventListener('click', () => void this.newSession())
    const vol = quick.createEl('button', {
      cls: 'fo-tree-action',
      attr: { type: 'button', title: t('current.newTemplateTitle') },
    })
    const volIc = vol.createSpan()
    setIcon(volIc, 'folder-plus')
    vol.createSpan({ text: t('current.newTemplate') })
    vol.addEventListener('click', () =>
      new LessonCardModal(this.plugin, { create: true }).open(),
    )

    /* Content tree */
    const tree = body.createDiv({ cls: 'fo-tree' })
    const group = tree.createEl('details', { cls: 'fo-tree-group' })
    group.open = true
    const summary = group.createEl('summary', { cls: 'fo-tree-group-head' })
    summary.createSpan({ text: '10-项目' })
    const projRow = group.createEl('button', {
      cls: 'fo-tree-item is-active fo-tree-item--project',
      attr: { type: 'button' },
    })
    projRow.createSpan({ cls: 'fo-tree-title', text: project.title })
    projRow.createSpan({
      cls: 'fo-tree-meta',
      text: t('current.sessionsShort', { n: sessions.length }),
    })

    if (!sessions.length) {
      group.createDiv({
        cls: 'fo-empty fo-empty--nested',
        text: t('current.noSessions'),
      })
    }
    for (const s of sessions) {
      const row = group.createEl('button', {
        cls:
          'fo-tree-item fo-tree-item--session' +
          (s.id === this.plugin.data.activeSessionId ? ' is-active' : ''),
        attr: { type: 'button' },
      })
      const ic = row.createSpan({ cls: 'fo-tree-icon' })
      setIcon(ic, 'file-text')
      row.createSpan({ cls: 'fo-tree-title', text: s.title })
      row.createSpan({ cls: 'fo-tree-meta', text: s.date })
      row.addEventListener('click', onAsync(async () => {
        this.plugin.data.activeSessionId = s.id
        await this.plugin.saveSettings()
        void this.plugin.openRoom('desk')
      }))
    }
  }

  private roomButton(
    parent: HTMLElement,
    id: Room,
    label: string,
    _hint: string,
  ) {
    /* 一息 overview: icon + label only (no subtitle hint) */
    const btn = parent.createEl('button', {
      cls:
        'fo-room-btn' + (this.plugin.data.room === id ? ' is-active' : ''),
      attr: { type: 'button', title: label, 'data-fo-room': id },
    })
    const ic = btn.createSpan({ cls: 'fo-room-icon' })
    setIcon(ic, ROOM_ICONS[id] || 'circle')
    const text = btn.createDiv({ cls: 'fo-room-text' })
    text.createSpan({ cls: 'fo-room-label', text: label })
    btn.addEventListener('click', () => void this.plugin.openRoom(id))
  }
}

/* ---------- Main pane ---------- */

type PageStat = { value: string; label: string }

type PageShell = {
  page: HTMLElement
  header: HTMLElement
  copy: HTMLElement
  meta: HTMLElement | null
  actions: HTMLElement | null
  toolbar: HTMLElement | null
  body: HTMLElement
}

type PageSection = {
  section: HTMLElement
  heading: HTMLElement
  actions: HTMLElement | null
  body: HTMLElement
}

/**
 * Numbered body section (一息 FB424 / FB429 section-heading rhythm).
 * Warm FO paper — no product copy from the writing product.
 */
function openSection(
  parent: HTMLElement,
  opts: {
    no: string
    title: string
    id?: string
    withActions?: boolean
    note?: string
  },
): PageSection {
  const section = parent.createEl('section', {
    cls: 'fo-page-section',
    attr: opts.id ? { 'aria-labelledby': opts.id } : undefined,
  })
  const heading = section.createDiv({ cls: 'fo-page-section-heading' })
  const left = heading.createDiv({ cls: 'fo-page-section-left' })
  left.createSpan({ cls: 'fo-page-section-no', text: opts.no })
  left.createEl('h2', {
    text: opts.title,
    attr: opts.id ? { id: opts.id } : undefined,
  })
  if (opts.note) {
    left.createSpan({ cls: 'fo-page-section-note', text: opts.note })
  }
  const actions = opts.withActions
    ? heading.createDiv({ cls: 'fo-page-section-actions' })
    : null
  const body = section.createDiv({ cls: 'fo-page-section-body' })
  return { section, heading, actions, body }
}

/** SVG dive profile: X=time (s), Y=depth (m, surface at top). */
function mountDiveProfileChart(parent: HTMLElement, samples: DiveSample[]) {
  const sorted = [...samples].sort((a, b) => a.timeSec - b.timeSec)
  if (!sorted.length) return

  const wrap = parent.createDiv({
    cls: 'fo-dive-profile fo-dive-profile-chartjs',
    attr: {
      'data-fo-profile-engine': 'chartjs',
      'data-fo-chart': '1',
      role: 'img',
      'aria-label': `${t('diveLogs.profileChart')}: ${t('diveLogs.axisTime')} × ${t('diveLogs.axisDepth')}`,
    },
  })
  const canvas = wrap.createEl('canvas', { cls: 'fo-dive-profile-canvas' })
  const existing = Chart.getChart(canvas)
  if (existing) existing.destroy()

  // Native cadence: every persisted sample is a vertex (no Chart.js sparsify).
  const n = sorted.length
  const pointR = n > 400 ? 1.2 : n > 150 ? 1.6 : n > 60 ? 2 : n > 30 ? 2.5 : 3
  const rate =
    deriveSampleRateHz(sorted) ??
    (() => {
      const last = sorted[sorted.length - 1]?.timeSec
      return last && last > 0 ? Number((n / last).toFixed(2)) : null
    })()
  wrap.setAttr('data-fo-sample-count', String(n))
  if (rate != null) wrap.setAttr('data-fo-sample-rate-hz', String(rate))

  // 颜色从页面上的计算样式取 —— canvas 不认 CSS 变量，深色主题要跟着换。
  const FO_CHART = foChartTokens(parent)

  const cfg: ChartConfiguration<'line'> = {
    type: 'line',
    data: {
      datasets: [
        {
          label: t('diveLogs.axisDepth'),
          data: sorted.map((s) => ({ x: s.timeSec, y: s.depthM })),
          borderColor: FO_CHART.accent,
          backgroundColor: FO_CHART.area,
          fill: 'origin',
          // Straight segments between native samples (sample-rate accurate).
          tension: 0,
          pointRadius: pointR,
          pointHoverRadius: Math.max(pointR + 2, 4),
          pointBackgroundColor: FO_CHART.accent,
          pointBorderColor: FO_CHART.paper,
          pointBorderWidth: 1,
          borderWidth: n > 200 ? 1.5 : 2,
          spanGaps: false,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'nearest', intersect: false, axis: 'x' },
      plugins: {
        legend: { display: false },
        tooltip: {
          enabled: true,
          backgroundColor: FO_CHART.paper,
          titleColor: FO_CHART.ink,
          bodyColor: FO_CHART.ink,
          borderColor: FO_CHART.ink,
          borderWidth: 1,
          displayColors: false,
          padding: 10,
          titleFont: { weight: 650, size: 12 },
          bodyFont: { size: 12 },
          callbacks: {
            title(items) {
              const x = items[0]?.parsed?.x
              if (x == null || Number.isNaN(x)) return t('diveLogs.profileChart')
              return `${t('diveLogs.axisTime')}: ${Math.round(x)}`
            },
            label(item) {
              const y = item.parsed.y
              if (y == null || Number.isNaN(y)) return ''
              const depth = y >= 10 ? y.toFixed(1) : y.toFixed(2)
              return `${t('diveLogs.axisDepth')}: ${depth}`
            },
            afterBody(items) {
              const idx = items[0]?.dataIndex
              if (idx == null) return []
              const s = sorted[idx]
              if (!s) return []
              const lines: string[] = []
              if (s.tempC != null) lines.push(`°C: ${s.tempC.toFixed(1)}`)
              if (s.speedMps != null) lines.push(`m/s: ${s.speedMps.toFixed(2)}`)
              if (s.sampleDtSec != null)
                lines.push(`Δt: ${s.sampleDtSec.toFixed(1)}s`)
              return lines
            },
          },
        },
      },
      scales: {
        x: {
          type: 'linear',
          title: {
            display: true,
            text: t('diveLogs.axisTime'),
            color: FO_CHART.muted,
            font: { size: 11, weight: 650 },
          },
          ticks: {
            color: FO_CHART.muted,
            font: { size: 11 },
            maxTicksLimit: 10,
          },
          grid: { color: FO_CHART.grid, tickColor: FO_CHART.border },
          border: { color: FO_CHART.border },
        },
        y: {
          type: 'linear',
          reverse: true,
          min: 0,
          title: {
            display: true,
            text: t('diveLogs.axisDepth'),
            color: FO_CHART.muted,
            font: { size: 11, weight: 650 },
          },
          ticks: {
            color: FO_CHART.muted,
            font: { size: 11 },
          },
          grid: { color: FO_CHART.grid, tickColor: FO_CHART.border },
          border: { color: FO_CHART.border },
        },
      },
      layout: { padding: { top: 8, right: 10, bottom: 4, left: 4 } },
    },
  }

  const chart = new Chart(canvas, cfg)
  ;(wrap as HTMLElement & { __foChart?: Chart }).__foChart = chart
}


/**
 * 一息 ink-v12 main-pane chrome: masthead (eyebrow/title/lede) + optional
 * stats/actions + optional toolbar + body. Warm FO tokens stay in CSS.
 */
function openPage(
  main: HTMLElement,
  opts: {
    room: Room
    eyebrow: string
    title: string
    lede?: string
    stats?: PageStat[]
    withActions?: boolean
    withToolbar?: boolean
  },
): PageShell {
  const page = main.createDiv({
    cls: 'fo-page',
    attr: { 'data-fo-room': opts.room },
  })
  const header = page.createEl('header', { cls: 'fo-page-header' })
  /* 一息 title-group: large serif h1 + mono edition rail (eyebrow/lede) */
  const copy = header.createDiv({ cls: 'fo-page-header-copy fo-page-title-group' })
  const titles = copy.createDiv({ cls: 'fo-page-titles' })
  titles.createEl('h1', { cls: 'fo-page-title', text: opts.title })
  const edition = copy.createDiv({ cls: 'fo-page-edition' })
  edition.createDiv({ cls: 'fo-eyebrow fo-page-edition-kicker', text: opts.eyebrow })
  if (opts.lede) {
    edition.createEl('p', { cls: 'fo-lede fo-page-lede', text: opts.lede })
  }

  let meta: HTMLElement | null = null
  if (opts.stats?.length) {
    meta = header.createDiv({ cls: 'fo-page-header-meta' })
    for (const s of opts.stats) {
      const cell = meta.createDiv({ cls: 'fo-page-stat' })
      cell.createEl('strong', { cls: 'fo-page-stat-val', text: s.value })
      cell.createEl('small', { cls: 'fo-page-stat-lbl', text: s.label })
    }
  }

  const actions = opts.withActions
    ? header.createDiv({ cls: 'fo-page-actions' })
    : null
  const toolbar = opts.withToolbar
    ? page.createDiv({ cls: 'fo-page-toolbar' })
    : null
  const body = page.createDiv({ cls: 'fo-page-body' })
  return { page, header, copy, meta, actions, toolbar, body }
}

function guessImageMime(url: string): string {
  const u = url.toLowerCase()
  if (u.includes('.svg')) return 'image/svg+xml'
  if (u.includes('.jpg') || u.includes('.jpeg')) return 'image/jpeg'
  if (u.includes('.gif')) return 'image/gif'
  if (u.includes('.webp')) return 'image/webp'
  return 'image/png'
}

/** Flatten multiline markdown images: `![alt\n…](\nurl)` → single-line. */
function normalizeCatalogueMarkdownImages(body: string): string {
  return body.replace(
    /!\[([\s\S]*?)\]\s*\(\s*([\s\S]*?)\s*\)/g,
    (_full, alt: string, inner: string) => {
      const cleanAlt = String(alt || '')
        .replace(/\s+/g, ' ')
        .trim()
      let rest = String(inner || '').trim()
      let title = ''
      const titled = rest.match(/^([\s\S]*?)\s+("([^"]*)"|'([^']*)')\s*$/)
      if (titled) {
        rest = titled[1].trim()
        title = titled[3] || titled[4] || ''
      }
      const url = rest
        .replace(/^</, '')
        .replace(/>$/, '')
        .replace(/\s+/g, '')
      if (!/^https?:\/\//i.test(url) && !/^data:image\//i.test(url)) {
        return _full
      }
      return title
        ? `![${cleanAlt}](${url} "${title}")`
        : `![${cleanAlt}](${url})`
    },
  )
}

/**
 * Prep DiveBuddy wiki markdown for Obsidian MarkdownRenderer:
 * normalize images; rewrite `[[slug|label]]` → `[label](fo-wiki://slug)` so we
 * don't create vault wikilinks and can restyle as green catalogue links.
 */
/**
 * DiveBuddy `ask` appends `session_id:` under 文献依据. The id stays in the
 * vault cache; the rendered answer does not show that line.
 */
function hideSessionIdLine(text: string): string {
  return text
    .replace(/^[ \t>*_-]*\**\s*session_id\s*\**\s*[:：]\s*.*$/gim, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function prepareCatalogueMarkdown(body: string): string {
  let s = normalizeCatalogueMarkdownImages(body.replace(/\r\n/g, '\n'))
  s = s.replace(
    /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g,
    (_m, slug: string, label?: string) => {
      const clean = String(slug || '').trim()
      const lab = (label || clean.split('/').pop() || clean).trim()
      return `[${lab}](fo-wiki://${encodeURIComponent(clean)})`
    },
  )
  return s
}

export class FreedivingMainView extends ItemView {
  plugin: FreedivingOsPlugin
  private paper: FoPaperHandle | null = null
  private poolField: FeelingPoolFieldHandle | null = null
  /** 原地重绘保险丝：连续重绘计数 + 复位定时器（见 refreshResourcesInPlace）。 */
  private refreshBurst = 0
  private refreshBurstTimer: number | null = null
  /** 保险丝实际熔断过几次 —— 回归测试可读。 */
  refreshFuseTrips = 0

  constructor(leaf: WorkspaceLeaf, plugin: FreedivingOsPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  getViewType() {
    return VIEW_TYPE_FO_MAIN
  }

  getDisplayText() {
    return t('brandFull')
  }

  getIcon() {
    return 'home'
  }

  async onOpen() {
    this.render()
  }

  async onClose() {
    this.poolField?.destroy()
    this.poolField = null
    this.paper?.destroy()
    this.paper = null
    destroyChartsIn(this.contentEl)
    this.contentEl.empty()
  }

  rerender() {
    this.render()
  }

  /**
   * Re-paint 锦囊 in place: keep room, keep leaf, restore scroll.
   * Full `render()` empties the pane and would jump to top.
   */
  private refreshResourcesInPlace() {
    // 保险丝：用户操作触发的重绘之间一定有宏任务间隔（点击是宏任务），
    // 而状态判定出错造成的死循环是纯微任务链 —— 定时器永远轮不到执行。
    // 所以「短时间内连续重绘超过 12 次」几乎只可能是死循环，到顶就停：
    // 宁可不刷新，也不能把 Obsidian 拖到整页不响应。
    this.refreshBurst += 1
    if (this.refreshBurst > 12) {
      this.refreshBurst = 0
      this.refreshFuseTrips += 1
      console.warn('[freediving-os] 原地重绘连续触发过多，已熔断以免拖死界面')
      return
    }
    if (this.refreshBurstTimer !== null) window.clearTimeout(this.refreshBurstTimer)
    this.refreshBurstTimer = window.setTimeout(() => {
      this.refreshBurst = 0
      this.refreshBurstTimer = null
    }, 400)

    const main = this.contentEl.querySelector<HTMLElement>('.fo-main')
    const leafScroll = this.contentEl.closest<HTMLElement>('.view-content')
    const mainTop = main?.scrollTop ?? 0
    const leafTop = leafScroll?.scrollTop ?? 0
    const active = this.contentEl.ownerDocument.activeElement as HTMLElement | null
    const restoreSearch =
      active?.matches?.('input[type="search"]') &&
      this.contentEl.contains(active)
        ? {
            value: (active as HTMLInputElement).value,
            selStart: (active as HTMLInputElement).selectionStart,
            selEnd: (active as HTMLInputElement).selectionEnd,
          }
        : null
    this.render()
    const restore = () => {
      const main2 = this.contentEl.querySelector<HTMLElement>('.fo-main')
      const leaf2 = this.contentEl.closest<HTMLElement>('.view-content')
      if (main2) main2.scrollTop = mainTop
      if (leaf2) leaf2.scrollTop = leafTop
      if (restoreSearch) {
        const input = this.contentEl.querySelector<HTMLInputElement>(
          '.fo-rl-search-form input[type="search"], .fo-rl-catalogue-filter input[type="search"]',
        )
        if (input) {
          input.focus({ preventScroll: true })
          try {
            input.setSelectionRange(
              restoreSearch.selStart ?? input.value.length,
              restoreSearch.selEnd ?? input.value.length,
            )
          } catch {
            /* ignore */
          }
        }
      }
    }
    window.requestAnimationFrame(() => {
      restore()
      window.requestAnimationFrame(restore)
    })
  }

  private mountPaper(root: HTMLElement) {
    this.paper?.destroy()
    this.paper = null
    if (!this.plugin.themeController.paperLines()) return
    this.paper = createFoDeskPaper(root, root, () => {
      const session = this.plugin.getActiveSession()
      const project = this.plugin.getActiveProject()
      return [
        project?.title,
        session?.title,
        t('brand'),
        'CO₂',
        '表潜',
      ].filter(Boolean) as string[]
    })
    this.paper.setEnabled(this.plugin.themeController.motionEffects())
  }

  private render() {
    const root = this.contentEl
    this.poolField?.destroy()
    this.poolField = null
    this.paper?.destroy()
    this.paper = null
    destroyChartsIn(root)
    root.empty()
    themeRoot(root, this.plugin)
    root.addClass('fo-native-main')

    const main = root.createDiv({ cls: 'fo-main' })
    let room = this.plugin.data.room
    // 停在「周期工具」那一组、而授权已经没了（宽限过了 / 被拒）—— 落回总看板。
    if (!licenseAllowsRoom(room)) {
      room = 'home'
      this.plugin.data.room = 'home'
      void this.plugin.saveSettings()
    }
    switch (room) {
      case 'home':
        this.renderHome(main)
        break
      case 'desk':
        this.renderDesk(main)
        break
      case 'cabin':
        this.renderCabin(main)
        break
      case 'pool':
        this.renderPool(main)
        break
      case 'review':
        void this.renderReview(main)
        break
      case 'logs':
        // Legacy room id — dive logs live under 训练复盘
        this.plugin.reviewTab = 'dives'
        void this.renderReview(main)
        break
      case 'board':
        this.renderBoard(main)
        break
      case 'bookshelf':
        void this.renderBookshelf(main)
        break
      case 'notebook':
        void this.renderNotebook(main)
        break
      case 'resources':
        this.renderResources(main)
        break
      case 'dict':
        this.renderDict(main)
        break
      case 'planet':
        this.renderPlanet(main)
        break
      case 'ability':
        this.renderAbilityPortrait(main)
        break
    }
    this.mountPaper(root)
  }

  /**
   * 总览页的「本地书架 + 锦囊」那一块。
   *
   * 单独拎出来是因为它整个要激活码 —— 未激活时调用方直接不渲染，
   * 连这一节的标题（02）都不摆。
   */
  private renderLibraryStrip(body: HTMLElement) {
    const shelfNotes = loadBookshelfNotes(this.app)
    const librarySec = openSection(body, {
      no: '02',
      title: t('overview.libraryTitle'),
      id: 'fo-home-library',
    })
    const library = librarySec.body
    library.addClass('fo-overview-library')
    library.setAttr('data-fo-overview-library', '1')
    library.createEl('p', { cls: 'fo-lede', text: t('overview.libraryLede') })
    const libGrid = library.createDiv({ cls: 'fo-overview-library-grid' })

    const shelfCard = libGrid.createDiv({
      cls: 'fo-capability-card fo-overview-lib-card',
      attr: {
        role: 'button',
        tabindex: '0',
        'data-fo-overview-shelf': '1',
      },
    })
    shelfCard.createEl('h3', { text: t('overview.shelfCardTitle') })
    shelfCard.createEl('p', { text: t('overview.shelfCardLede') })
    shelfCard.createEl('p', {
      cls: 'fo-muted',
      text: t('overview.shelfCardMeta', {
        n: shelfNotes.length,
        folder: FOLDERS.bookshelf,
      }),
    })
    const openShelf = () => void this.plugin.openRoom('bookshelf')
    shelfCard.addEventListener('click', openShelf)
    shelfCard.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        openShelf()
      }
    })
    shelfCard
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: t('overview.shelfOpen'),
        attr: { type: 'button', 'data-fo-overview-shelf-btn': '1' },
      })
      .addEventListener('click', (e) => {
        e.stopPropagation()
        openShelf()
      })

    const resCard = libGrid.createDiv({
      cls: 'fo-capability-card fo-overview-lib-card',
      attr: {
        role: 'button',
        tabindex: '0',
        'data-fo-overview-resources': '1',
      },
    })
    resCard.createEl('h3', { text: t('overview.resourcesCardTitle') })
    resCard.createEl('p', { text: t('overview.resourcesCardLede') })
    resCard.createEl('p', {
      cls: 'fo-muted',
      text: t('overview.resourcesCardMeta'),
    })
    const openRes = () => void this.plugin.openRoom('resources')
    resCard.addEventListener('click', openRes)
    resCard.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        openRes()
      }
    })
    resCard
      .createEl('button', {
        cls: 'fo-btn fo-btn-primary',
        text: t('overview.resourcesOpen'),
        attr: { type: 'button', 'data-fo-overview-resources-btn': '1' },
      })
      .addEventListener('click', (e) => {
        e.stopPropagation()
        openRes()
      })
  }

  private renderHome(main: HTMLElement) {
    const project = this.plugin.getActiveProject()
    const session = this.plugin.getActiveSession()
    const sessions = this.plugin.visibleSessions()
    const cap = this.plugin.capability
    const { body, toolbar } = openPage(main, {
      room: 'home',
      eyebrow: roomLabel('home'),
      title: '训练空间地图',
      lede: project
        ? `当前项目「${project.title}」· ${project.project_type}`
        : '先创建或切换训练项目，再布置课卡。',
      stats: [
        { value: String(sessions.length), label: '课次' },
        { value: `${cap.completeness}%`, label: '能力' },
        {
          value: project ? project.project_type.replace('AIDA', 'A') : '—',
          label: '类型',
        },
      ],
      withToolbar: true,
    })

    /* Shortcut strip — 总览: no desk / cabin / review */
    if (toolbar) {
      const strip = ROOM_DEFS.filter(
        (r) =>
          roomInNav(r, 'overview') &&
          r.id !== 'home' &&
          (r.section === 'daily' || r.section === 'tools') &&
          licenseAllowsRoom(r.id),
      ).map((r) => ({
        label: roomLabel(r.id),
        room: r.id,
        icon: ROOM_ICONS[r.id],
      }))
      for (const item of strip) {
        const btn = toolbar.createEl('button', {
          cls: 'fo-page-tool',
          attr: { type: 'button', 'data-fo-home-tool': item.room },
        })
        const ic = btn.createSpan({ cls: 'fo-page-tool-icon' })
        setIcon(ic, item.icon)
        btn.createSpan({ text: item.label })
        btn.addEventListener('click', () => void this.plugin.openRoom(item.room))
      }
    }

    /* 训练周期 — aggregate ALL projects */
    const cyclesSec = openSection(body, {
      no: '01',
      title: t('overview.cyclesTitle'),
      id: 'fo-home-cycles',
    })
    const cycles = cyclesSec.body
    cycles.addClass('fo-overview-cycles')
    cycles.setAttr('data-fo-overview-cycles', '1')
    cycles.createEl('p', { cls: 'fo-lede', text: t('overview.cyclesLede') })
    const projects = this.plugin.projects.filter((p) => p.status !== 'archived')
    if (!projects.length) {
      cycles.createDiv({ cls: 'fo-empty', text: t('overview.cyclesEmpty') })
    } else {
      const list = cycles.createDiv({ cls: 'fo-overview-cycle-list' })
      for (const p of projects) {
        const sess = this.plugin.sessions.filter((s) => s.project_id === p.id)
        const dates = sess.map((s) => s.date).filter(Boolean).sort()
        const row = list.createDiv({
          cls:
            'fo-overview-cycle-row' +
            (p.id === project?.id ? ' is-active' : ''),
          attr: { 'data-fo-cycle-project': p.id },
        })
        row.createDiv({
          cls: 'fo-overview-cycle-thumb',
          text: p.project_type.replace('AIDA', 'A').slice(0, 3),
        })
        const copy = row.createDiv({ cls: 'fo-overview-cycle-copy' })
        copy.createDiv({ cls: 'fo-overview-cycle-title', text: p.title })
        copy.createDiv({
          cls: 'fo-overview-cycle-meta',
          text: [
            p.project_type,
            t('overview.cycleSessions', { n: sess.length }),
            dates.length
              ? t('overview.cycleSpan', {
                  from: dates[0],
                  to: dates[dates.length - 1],
                })
              : t('project.noSessions'),
          ].join(' · '),
        })
        const open = row.createEl('button', {
          cls: 'fo-btn fo-btn-ghost',
          text: t('overview.cycleOpen'),
          attr: { type: 'button' },
        })
        open.addEventListener('click', onAsync(async () => {
          this.plugin.data.activeProjectId = p.id
          this.plugin.data.activeSessionId = sess[0]?.id ?? null
          this.plugin.data.sidebarTab = 'current'
          await this.plugin.saveSettings()
          void this.plugin.openRoom('desk')
        }))
      }
    }

    /* 本地书架 + 锦囊 — overview library strip（要激活码） */
    const libraryAllowed =
      licenseAllowsRoom('bookshelf') || licenseAllowsRoom('resources')
    if (libraryAllowed) {
      this.renderLibraryStrip(body)
    }

    /* 深度仪 + 能力画像 — overview gauges (also under sidebar 周期工具) */
    const gaugesSec = openSection(body, {
      no: libraryAllowed ? '03' : '02',
      title: t('overview.gaugesTitle'),
      id: 'fo-home-gauges',
    })
    const gauges = gaugesSec.body
    gauges.addClass('fo-overview-library')
    gauges.addClass('fo-overview-gauges')
    gauges.setAttr('data-fo-overview-gauges', '1')
    gauges.createEl('p', { cls: 'fo-lede', text: t('overview.gaugesLede') })
    const gaugeGrid = gauges.createDiv({ cls: 'fo-overview-library-grid' })

    const depthCard = gaugeGrid.createDiv({
      cls: 'fo-capability-card fo-overview-lib-card',
      attr: {
        role: 'button',
        tabindex: '0',
        'data-fo-overview-depth': '1',
      },
    })
    depthCard.createEl('h3', { text: t('overview.depthCardTitle') })
    depthCard.createEl('p', { text: t('overview.depthCardLede') })
    depthCard.createEl('p', {
      cls: 'fo-muted',
      text: t('overview.depthCardMeta'),
    })
    const openDepth = () => void this.plugin.openRoom('planet')
    depthCard.addEventListener('click', openDepth)
    depthCard.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        openDepth()
      }
    })
    depthCard
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: t('overview.depthOpen'),
        attr: { type: 'button', 'data-fo-overview-depth-btn': '1' },
      })
      .addEventListener('click', (e) => {
        e.stopPropagation()
        openDepth()
      })

    const abilityCard = gaugeGrid.createDiv({
      cls: 'fo-capability-card fo-overview-lib-card',
      attr: {
        role: 'button',
        tabindex: '0',
        'data-fo-overview-ability': '1',
      },
    })
    abilityCard.createEl('h3', { text: t('overview.abilityCardTitle') })
    abilityCard.createEl('p', { text: t('overview.abilityCardLede') })
    abilityCard.createEl('p', {
      cls: 'fo-muted',
      text: t('overview.abilityCardMeta'),
    })
    const openAbilityCard = () => void this.plugin.openRoom('ability')
    abilityCard.addEventListener('click', openAbilityCard)
    abilityCard.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        openAbilityCard()
      }
    })
    abilityCard
      .createEl('button', {
        cls: 'fo-btn fo-btn-primary',
        text: t('overview.abilityOpen'),
        attr: { type: 'button', 'data-fo-overview-ability-btn': '1' },
      })
      .addEventListener('click', (e) => {
        e.stopPropagation()
        openAbilityCard()
      })

    /* Overview nav tile strip removed (0.5.55) — sidebar + section cards. */

    const hero = body.createDiv({ cls: 'fo-page-hero' })
    const cta = hero.createDiv({ cls: 'fo-home-cta' })
    if (session?.sets?.length) {
      const set = session.sets[session.current_set_index] ?? session.sets[0]
      cta.createDiv({ cls: 'fo-eyebrow', text: '下一组' })
      cta.createEl('strong', { text: set.title })
      cta.createEl('p', { text: set.target || set.detail })
      cta
        .createEl('button', { cls: 'fo-btn fo-btn-primary', text: '进入专注舱' })
        .addEventListener('click', () => void this.plugin.openRoom('cabin'))
    } else {
      cta.createEl('p', { text: '尚无组次 · 套用课卡模版生成今日课卡' })
      cta
        .createEl('button', {
          cls: 'fo-btn fo-btn-primary',
          text: '打开课卡模版',
        })
        .addEventListener('click', () =>
          new LessonCardModal(this.plugin).open(),
        )
    }

    const box = hero.createDiv({
      cls: 'fo-capability-card',
      attr: {
        role: 'button',
        tabindex: '0',
        'data-fo-ability-entry': 'home',
      },
    })
    box.createEl('h3', { text: t('ability.eyebrow') })
    box.createEl('p', {
      text: cap.target_behavior
        ? `${t('ability.fieldTarget')}：${cap.target_behavior}`
        : t('ability.fromHome'),
    })
    box.createEl('p', {
      cls: 'fo-muted',
      text: `${t('ability.completeness')} ${cap.completeness}% · ${cap.path}`,
    })
    const openAbility = () => void this.plugin.openRoom('ability')
    box.addEventListener('click', openAbility)
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        openAbility()
      }
    })
  }

  private renderDesk(main: HTMLElement) {
    const session = this.plugin.getActiveSession()
    const project = this.plugin.getActiveProject()
    const setCount = session?.sets?.length ?? 0
    const { body, actions, toolbar } = openPage(main, {
      room: 'desk',
      eyebrow: roomLabel('desk'),
      title: session?.title ?? '空白课次',
      lede: project
        ? `${project.title} · ${project.project_type}`
        : '在左侧「当前项目」树中新建或选择课次。',
      stats: [
        { value: String(setCount), label: '组次' },
        {
          value: session ? String(session.current_set_index + 1) : '—',
          label: '当前',
        },
        {
          value: session?.protocol?.slice(0, 8) || '—',
          label: '协议',
        },
        {
          value: session ? trainingTypeLabel(inferTrainingType(session)) : '—',
          label: t('training.type'),
        },
      ],
      withActions: true,
      withToolbar: true,
    })

    if (actions) {
      actions
        .createEl('button', { cls: 'fo-btn fo-btn-ghost', text: '课卡模版' })
        .addEventListener('click', () =>
          new LessonCardModal(this.plugin).open(),
        )
      actions
        .createEl('button', { cls: 'fo-btn fo-btn-primary', text: '打开笔记' })
        .addEventListener('click', onAsync(async () => {
          if (!session) return
          const file = this.app.vault.getAbstractFileByPath(session.path)
          if (file && 'extension' in file) {
            await this.app.workspace.getLeaf(false).openFile(file as never)
          }
        }))
    }

    if (toolbar) {
      const tools: { label: string; icon: string; go: () => void }[] = [
        {
          label: '课卡模版',
          icon: 'layers',
          go: () => new LessonCardModal(this.plugin).open(),
        },
        {
          label: roomLabel('cabin'),
          icon: 'focus',
          go: () => void this.plugin.openRoom('cabin'),
        },
        {
          label: roomLabel('pool'),
          icon: 'droplets',
          go: () => void this.plugin.openRoom('pool'),
        },
        {
          label: roomLabel('board'),
          icon: 'columns-3',
          go: () => void this.plugin.openRoom('board'),
        },
        {
          label: roomLabel('ability'),
          icon: 'user',
          go: () => void this.plugin.openRoom('ability'),
        },
      ]
      for (const tool of tools) {
        const btn = toolbar.createEl('button', {
          cls: 'fo-page-tool',
          attr: { type: 'button' },
        })
        const ic = btn.createSpan({ cls: 'fo-page-tool-icon' })
        setIcon(ic, tool.icon)
        btn.createSpan({ text: tool.label })
        btn.addEventListener('click', tool.go)
      }
    }

    if (!session) {
      body.createDiv({
        cls: 'fo-empty',
        text: '在左侧「当前项目」树中新建或选择课次。',
      })
      return
    }

    if (
      session.protocol.startsWith('custom') ||
      session.sets.some(
        (s) => s.card_kind === 'skill' || s.card_kind === 'assess',
      )
    ) {
      body.createDiv({
        cls: 'fo-badge',
        text: '自定义课卡 · 技巧点 / 考核点',
      })
    }

    if (session.scene_goal) {
      body.createDiv({ cls: 'fo-scene', text: `场景：${session.scene_goal}` })
    }

    this.mountSessionPlan(body, session)
    this.mountDualDayPlan(body, session)
    this.mountDualDayLog(body, session)
    this.mountLinkedDiveLogs(body, session)

    const parts = partitionByTrack(session.sets, (s) =>
      inferTrack({
        track: s.track,
        card_kind: s.card_kind,
        ability_point_id: s.ability_point_id,
        modality: s.modality,
        title: s.title,
      }),
    )
    const dual = body.createDiv({
      cls: 'fo-dual-set-cols',
      attr: { 'data-fo-dual-log': '1' },
    })
    for (const side of [
      { key: 'motor' as const, items: parts.motor, title: t('dual.motorShort') },
      { key: 'ans' as const, items: parts.ans, title: t('dual.ansShort') },
    ]) {
      const col = dual.createDiv({
        cls: `fo-dual-set-col fo-track--${side.key}`,
      })
      col.createDiv({
        cls: 'fo-dual-col-title',
        text: `${side.title} · ${side.key === 'motor' ? t('dual.motor') : t('dual.ans')}`,
      })
      if (!side.items.length) {
        col.createDiv({ cls: 'fo-empty', text: '—' })
      }
      for (const set of side.items) {
        const i = session.sets.indexOf(set)
        const card = col.createDiv({
          cls:
            'fo-set-card' +
            (i === session.current_set_index ? ' is-current' : '') +
            (set.card_kind === 'skill'
              ? ' fo-set-card--skill'
              : set.card_kind === 'assess'
                ? ' fo-set-card--assess'
                : ''),
        })
        const top = card.createDiv({ cls: 'fo-set-top' })
        top.createSpan({ cls: 'fo-set-idx', text: set.index })
        this.mountTrackPill(top, side.key)
        if (set.card_kind === 'skill' || set.card_kind === 'assess') {
          top.createSpan({
            cls: `fo-pill fo-pill--${set.card_kind}`,
            text: kindLabel(set.card_kind),
          })
        } else {
          top.createSpan({ cls: 'fo-mod', text: set.modality })
        }
        top.createSpan({
          cls: 'fo-loc',
          text: set.location === 'land' ? '陆地' : '水中',
        })
        if (set.training_type) {
          top.createSpan({
            cls: 'fo-type-pill',
            text: trainingTypeLabel(resolveSetType(session, set)),
          })
        }
        card.createDiv({ cls: 'fo-set-title', text: set.title })
        card.createDiv({ cls: 'fo-set-detail', text: set.detail })
        card.createDiv({ cls: 'fo-set-target', text: set.target })
        card.createDiv({ cls: 'fo-set-safety', text: `安全 · ${set.safety}` })
        card.addEventListener('click', onAsync(async () => {
          this.plugin.data.activeSessionId = session.id
          ;(session).current_set_index = i
          await this.plugin.saveSettings()
          this.render()
        }))
      }
    }
  }

  private mountTrackPill(parent: HTMLElement, track: NervousTrack) {
    parent.createSpan({
      cls: `fo-track-pill ${track === 'motor' ? 'fo-track--motor' : 'fo-track--ans'}`,
      text:
        track === 'motor' ? t('dual.motorShort') : t('dual.ansShort'),
      attr: { 'data-fo-track': track },
    })
  }

  private mountDualDayPlan(body: HTMLElement, session: FoSession) {
    const locale = getFoLocale()
    const defaults = defaultDualGoals(locale)
    const motor = session.motor_goal || defaults.motor
    const ans = session.ans_goal || defaults.ans
    const panel = body.createDiv({
      cls: 'fo-dual-panel',
      attr: { 'data-fo-dual-plan': '1' },
    })
    panel.createDiv({ cls: 'fo-dual-panel-title', text: t('dual.dayGoals') })
    const row = panel.createDiv({ cls: 'fo-dual-goal-row' })
    const m = row.createDiv({ cls: 'fo-dual-goal fo-track--motor' })
    m.createDiv({ cls: 'fo-dual-goal-label', text: t('dual.motorGoal') })
    m.createDiv({ cls: 'fo-dual-goal-val', text: motor })
    const a = row.createDiv({ cls: 'fo-dual-goal fo-track--ans' })
    a.createDiv({ cls: 'fo-dual-goal-label', text: t('dual.ansGoal') })
    a.createDiv({ cls: 'fo-dual-goal-val', text: ans })
  }

  /**
   * 训练台 · 训练类型与计划细节。
   *
   * 陆地 / 泳池 / 深度是三种不同的训练：场地、计时方式、组次单位、安全门
   * 都不一样，所以每种类型只问自己该问的问题 —— 字段由
   * `TRAINING_PLAN_FIELDS` 决定，不在界面里写死。
   */
  private mountSessionPlan(body: HTMLElement, session: FoSession) {
    const type = inferTrainingType(session)
    const panel = body.createDiv({
      cls: 'fo-dual-panel fo-plan-panel',
      attr: { 'data-fo-session-plan': '1' },
    })
    panel.createDiv({ cls: 'fo-dual-panel-title', text: t('training.plan') })

    const typeRow = panel.createDiv({ cls: 'fo-type-row' })
    for (const tt of TRAINING_TYPES) {
      const btn = typeRow.createEl('button', {
        cls: 'fo-type-btn' + (tt === type ? ' is-active' : ''),
        text: trainingTypeLabel(tt),
        attr: { type: 'button', 'data-fo-training-type': tt },
      })
      btn.addEventListener('click', () =>
        void this.switchTrainingType(session, tt),
      )
    }
    panel.createDiv({ cls: 'fo-plan-hint', text: t('training.typeHint') })

    const grid = panel.createDiv({ cls: 'fo-plan-grid' })
    const inputs: Record<string, HTMLInputElement> = {}
    for (const key of TRAINING_PLAN_FIELDS[type]) {
      const meta = PLAN_FIELD_META[key]
      const wrap = grid.createDiv({ cls: 'fo-field' })
      wrap.createDiv({ cls: 'fo-field-label', text: t(meta.labelKey) })
      const inp = wrap.createEl('input', {
        cls: 'fo-field-input',
        attr: {
          type: meta.kind === 'number' ? 'number' : 'text',
          'data-fo-plan-field': key,
        },
      })
      const cur = session[key as keyof FoSession]
      inp.value =
        typeof cur === 'string' || typeof cur === 'number' ? String(cur) : ''
      inputs[key] = inp
    }
    // 深度类型另设上限 —— 目标深度不能越过它。
    if (type === 'deep') {
      const wrap = grid.createDiv({ cls: 'fo-field' })
      wrap.createDiv({ cls: 'fo-field-label', text: t('training.maxDepth') })
      const inp = wrap.createEl('input', {
        cls: 'fo-field-input',
        attr: { type: 'number', 'data-fo-plan-field': 'max_depth' },
      })
      inp.value = session.max_depth == null ? '' : String(session.max_depth)
      inputs.max_depth = inp
    }

    const noteEl = panel.createDiv({ cls: 'fo-plan-note' })
    const refreshNote = () => {
      const note = planSafetyNote(type, {
        plan_target_depth_m: readPlanNumber(inputs.plan_target_depth_m),
        max_depth: readPlanNumber(inputs.max_depth),
      })
      noteEl.setText(note ?? '')
      noteEl.toggleClass('is-on', !!note)
    }
    for (const inp of Object.values(inputs)) {
      inp.addEventListener('input', refreshNote)
    }
    refreshNote()

    const save = panel.createEl('button', {
      cls: 'fo-btn fo-btn-primary',
      text: t('training.planSave'),
      attr: { type: 'button', 'data-fo-plan-save': '1' },
    })
    save.addEventListener('click', () =>
      void this.saveSessionPlan(session, type, inputs),
    )
  }

  /** 换训练类型 —— 旧类型的计划细节清掉，新类型的空位补默认值 */
  private async switchTrainingType(session: FoSession, type: TrainingType) {
    const patch: Record<string, string | number | null | string[]> = {
      training_type: type,
    }
    const keep = new Set<string>(TRAINING_PLAN_FIELDS[type])
    for (const key of PLAN_FIELD_KEYS) {
      if (!keep.has(key)) patch[key] = null
    }
    const merged: Record<string, unknown> = { ...session, training_type: type }
    for (const [key, value] of Object.entries(defaultPlan(type))) {
      if (merged[key] == null) {
        patch[key] = value
        merged[key] = value
      }
    }
    // 组次类型跟着课次类型走 —— 深度课次里的水中组就是深度训练。
    const newSets = assignSetTypes(session.sets, type)
    const sections: { heading: string; content: string[] }[] = [
      { heading: '## 训练计划', content: sessionPlanSection(merged) },
    ]
    if (newSets.length) {
      patch.sets = setsYamlBlock(newSets)
      sections.push({ heading: '## 组次卡', content: setsBodySection(newSets) })
    }
    const ok = await updateSessionMeta(this.app, session, patch, sections)
    if (!ok) {
      new Notice(t('training.saveFailed'))
      return
    }
    await this.plugin.refreshFromVault()
    new Notice(t('training.planSaved'))
    this.plugin.rerenderOs()
  }

  /** 保存训练计划 —— 写回 frontmatter 与正文「训练计划」一节 */
  private async saveSessionPlan(
    session: FoSession,
    type: TrainingType,
    inputs: Record<string, HTMLInputElement>,
  ) {
    const patch: Record<string, string | number | null> = {
      training_type: type,
    }
    for (const key of TRAINING_PLAN_FIELDS[type]) {
      const meta = PLAN_FIELD_META[key]
      const value = readPlanValue(inputs[key], meta.kind)
      patch[key] = value == null ? null : value
    }
    if (type === 'deep') {
      const target = readPlanNumber(inputs.plan_target_depth_m)
      const ceiling = readPlanNumber(inputs.max_depth)
      if (target != null && ceiling == null) {
        // 有目标深度就必须有上限 —— 目标深度不能没有天花板。
        new Notice(t('training.depthNeedsCeiling'))
        return
      }
      if (target != null && ceiling != null && target > ceiling) {
        new Notice(t('training.depthOverCeiling', { target, ceiling }))
        return
      }
      // 上限那格留空 = 没改，不许顺手把已有的天花板抹掉。
      patch.max_depth = ceiling ?? session.max_depth ?? null
    }
    const merged = {
      training_type: type,
      sets: session.sets,
      plan_venue: asString(patch.plan_venue),
      plan_rounds: asNumber(patch.plan_rounds),
      plan_work_sec: asNumber(patch.plan_work_sec),
      plan_rest_sec: asNumber(patch.plan_rest_sec),
      plan_pool_depth_m: asNumber(patch.plan_pool_depth_m),
      plan_laps: asNumber(patch.plan_laps),
      plan_target_depth_m: asNumber(patch.plan_target_depth_m),
      plan_dives: asNumber(patch.plan_dives),
      max_depth: type === 'deep' ? asNumber(patch.max_depth) : session.max_depth,
    }
    const ok = await updateSessionMeta(this.app, session, patch, [
      { heading: '## 训练计划', content: sessionPlanSection(merged) },
    ])
    if (!ok) {
      new Notice(t('training.saveFailed'))
      return
    }
    await this.plugin.refreshFromVault()
    new Notice(t('training.planSaved'))
    this.plugin.rerenderOs()
  }

  private mountDualDayLog(body: HTMLElement, session: FoSession) {
    const rpe = session.rpe ?? 5
    const calm = session.calm ?? 3
    const panel = body.createDiv({
      cls: 'fo-dual-panel fo-dual-log',
      attr: { 'data-fo-dual-daylog': '1' },
    })
    panel.createDiv({ cls: 'fo-dual-panel-title', text: t('training.logTitle') })
    const row = panel.createDiv({ cls: 'fo-dual-log-row' })

    const left = row.createDiv({ cls: 'fo-dual-log-col fo-track--motor' })
    left.createDiv({ cls: 'fo-dual-goal-label', text: t('dual.motor') })
    const rpeField = left.createDiv({ cls: 'fo-field' })
    rpeField.createDiv({ cls: 'fo-field-label', text: t('dual.rpe') })
    const rpeInput = rpeField.createEl('input', {
      cls: 'fo-field-input fo-metric-input',
      attr: {
        type: 'number',
        min: '1',
        max: '10',
        step: '1',
        'data-fo-rpe': String(rpe),
      },
    })
    rpeInput.value = String(rpe)
    const motorField = left.createDiv({ cls: 'fo-field' })
    motorField.createDiv({ cls: 'fo-field-label', text: t('dual.motorNote') })
    const motorArea = motorField.createEl('textarea', {
      cls: 'fo-field-input fo-log-area',
      attr: { rows: '3', 'data-fo-motor-note': '1' },
    })
    motorArea.value = session.motor_note ?? ''

    const right = row.createDiv({ cls: 'fo-dual-log-col fo-track--ans' })
    right.createDiv({ cls: 'fo-dual-goal-label', text: t('dual.ans') })
    const calmField = right.createDiv({ cls: 'fo-field' })
    calmField.createDiv({ cls: 'fo-field-label', text: t('dual.calm') })
    const calmInput = calmField.createEl('input', {
      cls: 'fo-field-input fo-metric-input',
      attr: {
        type: 'number',
        min: '1',
        max: '5',
        step: '1',
        'data-fo-calm': String(calm),
      },
    })
    calmInput.value = String(calm)
    const ansField = right.createDiv({ cls: 'fo-field' })
    ansField.createDiv({ cls: 'fo-field-label', text: t('dual.ansNote') })
    const ansArea = ansField.createEl('textarea', {
      cls: 'fo-field-input fo-log-area',
      attr: { rows: '3', 'data-fo-ans-note': '1' },
    })
    ansArea.value = session.ans_note ?? ''

    const foot = panel.createDiv({ cls: 'fo-log-foot' })
    const doneLabel = foot.createEl('label', {
      cls: 'fo-log-done',
      attr: { 'data-fo-log-done': '1' },
    })
    const doneBox = doneLabel.createEl('input', {
      attr: { type: 'checkbox' },
    })
    doneBox.checked = session.status === 'done'
    doneLabel.createSpan({ text: t('training.done') })
    const save = foot.createEl('button', {
      cls: 'fo-btn fo-btn-primary',
      text: t('training.logSave'),
      attr: { type: 'button', 'data-fo-log-save': '1' },
    })
    save.addEventListener('click', () =>
      void this.saveSessionLog(session, {
        rpe: readPlanNumber(rpeInput),
        calm: readPlanNumber(calmInput),
        motor_note: motorArea.value.trim(),
        ans_note: ansArea.value.trim(),
        done: doneBox.checked,
      }),
    )
  }

  /** 保存训练日志 —— 写回 frontmatter 与正文「训练日志」一节 */
  private async saveSessionLog(
    session: FoSession,
    log: {
      rpe: number | undefined
      calm: number | undefined
      motor_note: string
      ans_note: string
      done: boolean
    },
  ) {
    // RPE 1–10 · 冷静度 1–5 —— 夹在范围内再写，
    // 不然复盘统计会被一个手滑的 99 拉偏。
    const rpe = clampValue(log.rpe, 1, 10)
    const calm = clampValue(log.calm, 1, 5)
    const patch: Record<string, string | number | null> = {
      rpe: rpe ?? null,
      calm: calm ?? null,
      motor_note: log.motor_note ? log.motor_note : null,
      ans_note: log.ans_note ? log.ans_note : null,
      status: log.done ? 'done' : 'active',
    }
    const merged = {
      rpe,
      calm,
      motor_note: log.motor_note,
      ans_note: log.ans_note,
    }
    const ok = await updateSessionMeta(this.app, session, patch, [
      { heading: '## 训练日志', content: sessionLogSection(merged) },
    ])
    if (!ok) {
      new Notice(t('training.saveFailed'))
      return
    }
    await this.plugin.refreshFromVault()
    new Notice(t('training.logSaved'))
    this.plugin.rerenderOs()
  }

  /** Desk: dive computer logs linked to this session / plan day. */
  private mountLinkedDiveLogs(body: HTMLElement, session: FoSession) {
    const linked = diveLogsForSession(this.plugin.diveLogs, session.id)
    const panel = body.createDiv({
      cls: 'fo-dual-panel fo-dive-linked-panel',
      attr: { 'data-fo-linked-dives': '1' },
    })
    panel.createDiv({
      cls: 'fo-dual-panel-title',
      text: t('diveLogs.linkedDives'),
    })
    if (!linked.length) {
      panel.createDiv({
        cls: 'fo-empty',
        text: t('diveLogs.noLink'),
      })
      return
    }
    const list = panel.createDiv({ cls: 'fo-dive-linked-list' })
    for (const d of linked) {
      const row = list.createEl('button', {
        cls: 'fo-dive-linked-row',
        attr: { type: 'button' },
      })
      row.createSpan({
        cls: 'fo-dive-row-src',
        text: d.source.toUpperCase(),
      })
      row.createSpan({
        text: `${d.title} · ${d.maxDepthM.toFixed(1)}m · ${formatDuration(d.durationSec)}`,
      })
      row.addEventListener('click', () => {
        this.plugin.reviewTab = 'dives'
        this.plugin.openDiveLogDetail(d.path)
      })
    }
  }

  /** 训练复盘 dual summary — 动作更稳? vs 状态更省? */
  private mountDualReviewSummary(parent: HTMLElement) {
    const sessions = this.plugin.visibleSessions()
    const feelings = this.plugin.visibleFeelings()
    const sets = sessions.flatMap((s) => s.sets)
    const parts = partitionByTrack(sets, (s) =>
      inferTrack({
        track: s.track,
        card_kind: s.card_kind,
        ability_point_id: s.ability_point_id,
        modality: s.modality,
        title: s.title,
      }),
    )
    const ansFeel = feelings.filter((f) => (f.track || 'ans') === 'ans').length
    const motorFeel = feelings.filter((f) => f.track === 'motor').length
    const avgRpe =
      sessions.reduce((a, s) => a + (s.rpe ?? 0), 0) /
        Math.max(1, sessions.filter((s) => s.rpe != null).length) || 5
    const avgCalm =
      sessions.reduce((a, s) => a + (s.calm ?? 0), 0) /
        Math.max(1, sessions.filter((s) => s.calm != null).length) || 3
    const together = avgCalm >= 3 && parts.motor.length > 0

    const panel = parent.createDiv({
      cls: 'fo-dual-panel fo-dual-review',
      attr: { 'data-fo-dual-review': '1' },
    })
    panel.createDiv({ cls: 'fo-dual-panel-title', text: t('review.dualTitle') })
    panel.createEl('p', { cls: 'fo-lede', text: t('review.dualLede') })
    const row = panel.createDiv({ cls: 'fo-dual-review-row' })
    const m = row.createDiv({ cls: 'fo-dual-review-col fo-track--motor' })
    m.createDiv({ cls: 'fo-dual-goal-label', text: t('review.dualMotorQ') })
    m.createDiv({
      cls: 'fo-dual-metric',
      text: String(parts.motor.length),
    })
    m.createDiv({
      cls: 'fo-dual-goal-val',
      text: `${t('dual.motor')} · RPE ~${avgRpe.toFixed(0)} · ${motorFeel} ${t('dual.motorShort')}`,
    })
    const a = row.createDiv({ cls: 'fo-dual-review-col fo-track--ans' })
    a.createDiv({ cls: 'fo-dual-goal-label', text: t('review.dualAnsQ') })
    a.createDiv({
      cls: 'fo-dual-metric',
      text: String(parts.ans.length + ansFeel),
    })
    a.createDiv({
      cls: 'fo-dual-goal-val',
      text: `${t('dual.ans')} · ${t('dual.calm')} ~${avgCalm.toFixed(0)} · ${ansFeel} 水灵`,
    })
    panel.createDiv({
      cls: 'fo-dual-verdict' + (together ? ' is-together' : ' is-tradeoff'),
      text: together ? t('review.dualTogether') : t('review.dualTradeoff'),
    })
  }

  private renderCabin(main: HTMLElement) {
    const session = this.plugin.getActiveSession()
    const set =
      session?.sets[session.current_set_index] ?? session?.sets[0] ?? null
    const { body, actions } = openPage(main, {
      room: 'cabin',
      eyebrow: roomLabel('cabin'),
      title: set?.title ?? '空舱',
      lede: !this.plugin.data.immersiveCabinEnabled
        ? '专注舱已在设置 → 日志中关闭。'
        : set
          ? set.detail
          : '先在训练台选择组次。',
      stats: set
        ? [
            {
              value: set.location === 'land' ? '陆地' : '水中',
              label: '场地',
            },
            {
              value: trainingTypeLabel(resolveSetType(session, set)),
              label: t('training.type'),
            },
            { value: set.modality || '—', label: '模态' },
            {
              value:
                session?.max_depth != null ? `≤${session.max_depth}m` : '—',
              label: '深度',
            },
          ]
        : undefined,
      withActions: true,
    })

    if (actions) {
      actions
        .createEl('button', {
          cls: 'fo-btn fo-btn-ghost',
          text: roomLabel('desk'),
        })
        .addEventListener('click', () => void this.plugin.openRoom('desk'))
    }

    if (!this.plugin.data.immersiveCabinEnabled || !set) return

    // 水中训练不挂陆地静止闭气计时器 —— 泳池与深度各自按课卡执行。
    const setType = resolveSetType(session, set)
    const showTimer =
      !isWaterTraining(setType) &&
      (set.location === 'land' || set.modality === 'STA')
    if (showTimer) {
      const timer = body.createDiv({ cls: 'fo-timer' })
      timer.createDiv({ cls: 'fo-timer-face', text: '03:00' })
      timer.createDiv({
        cls: 'fo-muted',
        text: '陆地 / STA 倒计时（示意）',
      })
    } else {
      body.createDiv({
        cls: 'fo-water-exec',
        text: '对照课卡执行 · 水中组不挂计时器',
      })
    }
    const pins = body.createDiv({ cls: 'fo-cabin-pins' })
    pins.createEl('h3', { text: '要点' })
    pins.createEl('p', {
      text: this.plugin.capability.target_behavior || '完善能力画像目标行为',
    })
    if (session?.max_depth != null) {
      pins.createEl('p', { text: `课次深度上限 ≤${session.max_depth}m` })
    }
    pins.createEl('p', { text: `安全门：${set.safety}` })
    pins
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: t('ability.fromHome'),
        attr: { type: 'button', 'data-fo-ability-entry': 'cabin' },
      })
      .addEventListener('click', () => void this.plugin.openRoom('ability'))
  }

  private renderPool(main: HTMLElement) {
    const feelings = this.plugin.visibleFeelings()
    const inbox = feelings.filter((f) => f.status === '记下').length
    const hatched = feelings.filter((f) => f.hatched).length
    const { body } = openPage(main, {
      room: 'pool',
      eyebrow: t('pool.eyebrow'),
      title: t('pool.title'),
      lede: `${t('pool.lede')} · ${t('dual.poolDefault')}`,
      stats: [
        { value: String(inbox), label: t('pool.legendInbox') },
        { value: String(hatched), label: t('pool.legendUsed') },
        { value: String(feelings.length), label: '碎片' },
      ],
    })

    /* Capture bar — inspiration-pool style: input + category + 记录 */
    const capture = body.createDiv({
      cls: 'fo-pool-capture',
      attr: { 'data-fo-pool-capture': '1' },
    })
    const input = capture.createEl('input', {
      cls: 'fo-pool-capture-input',
      attr: {
        type: 'text',
        placeholder: t('pool.capturePlaceholder'),
        'aria-label': t('pool.capturePlaceholder'),
        maxlength: '12000',
        autocomplete: 'off',
      },
    })
    const knownCats = [
      t('pool.categoryPlaceholder'),
      t('dual.ansShort'),
      t('dual.motorShort'),
      ...[
        ...new Set(
          feelings
            .map((f) => (f.category || '').trim())
            .filter((c) => c && c !== '未分类' && c !== 'Uncategorized'),
        ),
      ].slice(0, 8),
    ]
    const typeListId = `fo-pool-cats-${Date.now()}`
    const datalist = capture.createEl('datalist', { attr: { id: typeListId } })
    for (const c of knownCats) {
      datalist.createEl('option', { attr: { value: c } })
    }
    const category = capture.createEl('input', {
      cls: 'fo-pool-capture-type',
      attr: {
        type: 'text',
        list: typeListId,
        placeholder: t('pool.categoryPlaceholder'),
        'aria-label': t('pool.categoryLabel'),
        maxlength: '24',
        autocomplete: 'off',
      },
    })
    const submit = async () => {
      const text = input.value.trim()
      if (!text) return
      const cat = category.value.trim()
      const track =
        cat === t('dual.motorShort') || /动作|motor|skill/i.test(cat)
          ? 'motor'
          : 'ans'
      await createFeelingNote(this.app, {
        text,
        project_id: this.plugin.getActiveProject()?.id ?? null,
        track,
        category: cat || t('pool.categoryPlaceholder'),
      })
      await this.plugin.refreshFromVault()
      input.value = ''
      new Notice(t('pool.recorded'))
      this.render()
    }
    const recordBtn = capture.createEl('button', {
      cls: 'fo-pool-capture-button',
      text: t('pool.record'),
      attr: { type: 'button', 'data-fo-pool-record': '1' },
    })
    recordBtn.addEventListener('click', () => void submit())
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault()
        void submit()
      }
    })

    /* Particle / floating-status canvas */
    const field = body.createDiv({
      cls: 'fo-pool-field',
      attr: {
        'data-fo-pool-field': '1',
        title: t('pool.fieldHint'),
      },
    })
    this.poolField?.destroy()
    this.poolField = bindFeelingPoolField(field, feelings, {
      motion: this.plugin.themeController.motionEffects(),
    })

    const board = body.createDiv({
      cls: 'fo-pool-columns',
      attr: { 'data-fo-feeling-board': '1' },
    })
    for (const col of FEELING_COLUMNS) {
      const section = board.createDiv({
        cls: 'fo-pool-col',
        attr: { 'aria-label': feelingColumnLabel(col) },
      })
      section.createEl('h3', { text: feelingColumnLabel(col) })
      const colFeelings = feelings.filter((f) => f.status === col)
      if (!colFeelings.length) {
        section.createDiv({ cls: 'fo-pool-empty', text: '—' })
      }
      for (const f of colFeelings) this.feelingCard(section, f)
    }

    const foot = body.createDiv({ cls: 'fo-pool-footnote' })
    foot.createDiv({
      cls: 'fo-pool-footnote-box',
      text: t('pool.footnote'),
    })
  }

  private feelingCard(parent: HTMLElement, f: FoFeeling) {
    const track: NervousTrack = f.track === 'motor' ? 'motor' : 'ans'
    const card = parent.createDiv({
      cls: 'fo-feeling-card' + (f.hatched ? ' is-hatched' : ''),
    })
    if (f.hatched) {
      card
        .createDiv({
          cls: 'fo-shui-ling',
          attr: { 'aria-hidden': 'true' },
        })
        .replaceChildren(
          parseSvg(
            '<svg viewBox="0 0 32 32"><ellipse cx="16" cy="18" rx="9" ry="10" fill="none" stroke="#154371" stroke-width="1.2"/><path d="M16 6c2.5 3 4 6.5 4 9.5S18.2 22 16 22s-4-3.5-4-6.5S13.5 9 16 6z" fill="#7a2e16" opacity="0.85"/><circle cx="13.5" cy="16" r="1.1" fill="#eae6c3"/><circle cx="18.5" cy="16" r="1.1" fill="#eae6c3"/></svg>',
          ),
        )
    }
    this.mountTrackPill(card, track)
    card.createEl('p', { cls: 'fo-feeling-card-text', text: f.text })
    if (f.category) {
      card.createDiv({
        cls: 'fo-feeling-card-cat',
        text: f.category,
      })
    }
    if (f.session_id || f.is_global) {
      card.createDiv({
        cls: 'fo-feeling-card-meta',
        text: f.is_global
          ? `全局感觉 · ${track === 'motor' ? t('dual.motorShort') : t('dual.ansShort')}`
          : `课次 ${f.session_id?.slice(0, 12) ?? ''}`,
      })
    }
    const moves = card.createDiv({ cls: 'fo-feeling-moves' })
    for (const s of FEELING_COLUMNS.filter((x) => x !== f.status)) {
      const btn = moves.createEl('button', {
        cls: 'fo-feeling-move' + (s === '用上' ? ' is-hatch' : ''),
        text: s === '用上' ? '用上 · 破壳' : s,
        attr: {
          type: 'button',
          'data-fo-feeling-move': s === '用上' ? 'hatch' : s,
        },
      })
      btn.addEventListener('click', () => {
        if (s === '用上') {
          new FeelingHatchModal(this.plugin, f).open()
          return
        }
        void (async () => {
          const ok = await moveFeelingNote(this.app, f, s)
          if (!ok) {
            new Notice('移动失败')
            return
          }
          await this.plugin.refreshFromVault()
          this.render()
        })()
      })
    }
  }

  /** Tabs: 复盘 | 潜水日志 (dive logs nest under 训练复盘). */
  private mountReviewTabs(parent: HTMLElement) {
    const tabs = parent.createDiv({
      cls: 'fo-page-tabs fo-review-tabs',
      attr: { role: 'tablist', 'aria-label': roomLabel('review') },
    })
    const mk = (id: 'reviews' | 'dives', label: string) => {
      const active = this.plugin.reviewTab === id
      const btn = tabs.createEl('button', {
        cls:
          'fo-page-tab fo-review-tab' + (active ? ' is-active' : ''),
        text: label,
        attr: {
          type: 'button',
          role: 'tab',
          'aria-selected': String(active),
          'data-fo-review-tab': id,
        },
      })
      btn.addEventListener('click', () => this.plugin.setReviewTab(id))
    }
    mk('reviews', t('review.tabReviews'))
    mk('dives', t('review.tabDiveLogs'))
  }

  /** Hub + writer — port of 旧版写作产品的 日记复盘 → 训练复盘 (+ dive logs tab). */
  private async renderReview(main: HTMLElement) {
    // Dive logs nested under 训练复盘
    if (this.plugin.reviewTab === 'dives' || this.plugin.diveLogFocusPath) {
      this.plugin.reviewTab = 'dives'
      await this.renderDiveLogs(main)
      return
    }

    const focus = this.plugin.reviewFocusPath
    if (focus) {
      await this.renderReviewWriter(main, focus)
      return
    }

    const today = localDateKey()
    const project = this.plugin.getActiveProject()
    // 复盘是项目里的东西 —— 项目视图只列当前项目的复盘。
    // 不挂项目的老复盘只在没有项目时出现：它的统计是跨项目算的，
    // 放进某个项目里看就串台了（也不会让同一天冒出两行）。
    const reviews = project
      ? this.plugin.reviews.filter((r) => r.projectId === project.id)
      : this.plugin.reviews
    const streak = reviewStreakDays(reviews)
    const todayDaily = reviews.find(
      (r) => r.period === 'daily' && r.date === today,
    )

    const { body } = openPage(main, {
      room: 'review',
      eyebrow: roomLabel('review'),
      title: t('review.title'),
      lede: project
        ? `${t('review.lede')} · ${project.title}`
        : t('review.lede'),
      stats: [
        { value: String(reviews.length), label: t('review.archive') },
        { value: String(streak), label: t('review.streakDays') },
        {
          value: String(
            reviews.filter((r) => r.date.slice(0, 7) === today.slice(0, 7))
              .length,
          ),
          label: today.slice(0, 7),
        },
      ],
    })

    this.mountReviewTabs(body)
    this.mountDualReviewSummary(body)

    const hub = openSection(body, {
      no: '01',
      title: t('review.title'),
      id: 'fo-review-hub',
      note: t('review.compose'),
    })
    const grid = hub.body.createDiv({ cls: 'fo-review-grid' })
    const left = grid.createDiv({ cls: 'fo-review-left' })
    const right = grid.createDiv({ cls: 'fo-review-right' })

    /* 落笔 — daily / weekly / monthly */
    const compose = left.createDiv({ cls: 'fo-review-panel' })
    compose.createDiv({ cls: 'fo-review-panel-title', text: t('review.compose') })
    const quick = compose.createDiv({ cls: 'fo-review-quick' })
    const periods: { period: ReviewPeriod; label: string }[] = [
      { period: 'daily', label: t('review.periodDaily') },
      { period: 'weekly', label: t('review.periodWeekly') },
      { period: 'monthly', label: t('review.periodMonthly') },
    ]
    for (const p of periods) {
      const btn = quick.createEl('button', {
        cls: 'fo-review-quick-btn',
        attr: { type: 'button' },
      })
      const ic = btn.createSpan({ cls: 'fo-review-quick-icon' })
      setIcon(ic, p.period === 'daily' ? 'calendar' : p.period === 'weekly' ? 'calendar-range' : 'calendar-days')
      btn.createSpan({ text: p.label })
      btn.addEventListener('click', () => void this.openReviewPeriod(p.period))
    }

    /* Archive list */
    const archive = left.createDiv({ cls: 'fo-review-panel' })
    archive.createDiv({
      cls: 'fo-review-panel-title',
      text: t('review.archive'),
    })
    const list = archive.createDiv({ cls: 'fo-review-list' })
    if (!reviews.length) {
      list.createDiv({ cls: 'fo-empty', text: t('review.empty') })
    }
    for (const r of reviews.slice(0, 24)) {
      const row = list.createEl('button', {
        cls: 'fo-review-row',
        attr: { type: 'button' },
      })
      row.createSpan({
        cls: 'fo-review-row-period',
        text:
          r.period === 'weekly'
            ? t('review.periodWeekly')
            : r.period === 'monthly'
              ? t('review.periodMonthly')
              : t('review.periodDaily'),
      })
      row.createSpan({ cls: 'fo-review-row-title', text: r.title })
      // 新复盘（0.5.131 起）写的是「课次 · 完成 · 日志」；
      // 老复盘没记后两项，那两格显示老口径的「课组 · 感觉」——
      // 不用 0 冒充「一次都没完成」。
      const meta: string[] = [`${t('review.shortSessions')} ${r.sessionsDone}`]
      if (r.sessionsCompleted != null) {
        meta.push(`${t('review.shortCompleted')} ${r.sessionsCompleted}`)
        meta.push(`${t('review.shortLogs')} ${r.logsFilled ?? 0}`)
      } else {
        meta.push(`${t('review.shortSets')} ${r.setsDone}`)
        meta.push(`${t('review.shortFeelings')} ${r.feelingsLogged}`)
      }
      row.createSpan({
        cls: 'fo-review-row-meta',
        text: meta.join(' · '),
      })
      row.addEventListener('click', () => {
        this.plugin.openReviewWriter(r.path)
      })
    }

    /* 复盘节奏 */
    const streakPanel = right.createDiv({ cls: 'fo-review-panel' })
    streakPanel.createDiv({
      cls: 'fo-review-panel-title',
      text: t('review.streak'),
    })
    const streakBox = streakPanel.createDiv({ cls: 'fo-review-streak' })
    streakBox.createEl('strong', { text: String(streak) })
    streakBox.createSpan({ text: t('review.streakDays') })
    const cta = streakPanel.createEl('button', {
      cls: 'fo-btn fo-btn-primary fo-review-wide',
      text: todayDaily ? t('review.streakCtaContinue') : t('review.streakCtaNew'),
      attr: { type: 'button' },
    })
    cta.addEventListener('click', () => void this.openReviewPeriod('daily'))

    const todayPanel = right.createDiv({ cls: 'fo-review-panel' })
    todayPanel.createDiv({
      cls: 'fo-review-panel-title',
      text: today,
    })
    const stats = computeReviewStats(
      'daily',
      today,
      this.plugin.sessions,
      this.plugin.feelings,
      project?.id ?? null,
    )
    for (const row of reviewStatRows(stats)) {
      todayPanel.createDiv({
        cls: 'fo-review-today-stat',
        text: row,
      })
    }
  }

  private async openReviewPeriod(period: ReviewPeriod) {
    try {
      const project = this.plugin.getActiveProject()
      const result = await createOrOpenReview(this.app, {
        period,
        projectId: project?.id ?? null,
        // 复盘笔记按项目分目录 —— 同一天两个项目不共用一个文件。
        projectName: project?.folder?.split('/').pop() ?? null,
        sessions: this.plugin.sessions,
        feelings: this.plugin.feelings,
      })
      if (!result) return
      await this.plugin.refreshFromVault()
      if (!result.existing) {
        const msg =
          period === 'weekly'
            ? t('review.createdWeek')
            : period === 'monthly'
              ? t('review.createdMonth')
              : t('review.createdToday')
        new Notice(msg)
      }
      this.plugin.openReviewWriter(result.review.path)
    } catch (e) {
      new Notice((e as Error)?.message || t('review.title'))
    }
  }

  private async renderReviewWriter(main: HTMLElement, path: string) {
    // Keep review tab selected while writing
    const file = this.app.vault.getAbstractFileByPath(path)
    if (!file || !('extension' in file)) {
      this.plugin.openReviewWriter(null)
      return
    }
    const review = this.plugin.reviews.find((r) => r.path === path) || {
      id: path,
      period: 'daily' as ReviewPeriod,
      periodKey: localDateKey(),
      date: localDateKey(),
      title: path.split('/').pop()?.replace(/\.md$/, '') || t('review.title'),
      projectId: null,
      sessionsDone: 0,
      sessionsCompleted: null,
      logsFilled: null,
      setsDone: 0,
      feelingsLogged: 0,
      path,
      createdAt: new Date().toISOString(),
    }
    const raw = await this.app.vault.read(file as import('obsidian').TFile)
    const sections = parseReviewSections(raw)
    const period = review.period
    // 统计按**复盘自己绑的项目**算，不是按当前切着的项目 ——
    // 打开别的项目的复盘时，数字不该串到当前项目上。
    const stats = computeReviewStats(
      period,
      review.date,
      this.plugin.sessions,
      this.plugin.feelings,
      review.projectId,
    )

    const { body, actions } = openPage(main, {
      room: 'review',
      eyebrow: roomLabel('review'),
      title: review.title,
      lede: t('review.kicker'),
      stats: [
        { value: String(stats.sessionsDone), label: t('review.statSessions').replace('：', '').replace(': ', '') },
        { value: String(stats.sessionsCompleted), label: t('review.statCompleted').replace('：', '').replace(': ', '') },
        { value: String(stats.logsFilled), label: t('review.statLogs').replace('：', '').replace(': ', '') },
      ],
      withActions: true,
    })

    this.mountReviewTabs(body)

    if (actions) {
      actions
        .createEl('button', {
          cls: 'fo-btn fo-btn-ghost',
          text: t('review.back'),
        })
        .addEventListener('click', () => this.plugin.openReviewWriter(null))
      actions
        .createEl('button', {
          cls: 'fo-btn fo-btn-ghost',
          text: t('review.openNote'),
        })
        .addEventListener('click', () => {
          void this.app.workspace.openLinkText(path, '', false)
        })
    }

    const statsBox = body.createDiv({ cls: 'fo-review-auto' })
    statsBox.createDiv({
      cls: 'fo-review-panel-title',
      text:
        period === 'weekly'
          ? t('review.statsWeekly')
          : period === 'monthly'
            ? t('review.statsMonthly')
            : t('review.statsDaily'),
    })
    const autoList = statsBox.createEl('ul', { cls: 'fo-review-auto-list' })
    for (const row of reviewStatRows(stats)) {
      autoList.createEl('li', { text: row })
    }

    /* 训练日志摘录 —— 复盘时直接看到当时记了什么 */
    const logPanel = body.createDiv({ cls: 'fo-review-logs' })
    logPanel.createDiv({
      cls: 'fo-review-panel-title',
      text: t('review.logSection'),
    })
    if (!stats.logExcerpts.length) {
      logPanel.createDiv({ cls: 'fo-empty', text: t('review.logEmpty') })
    } else {
      for (const e of stats.logExcerpts) {
        const row = logPanel.createDiv({
          cls: 'fo-review-log-row' + (e.done ? ' is-done' : ''),
        })
        const head = row.createDiv({ cls: 'fo-review-log-head' })
        head.createSpan({ cls: 'fo-review-log-title', text: e.title })
        const chips = head.createSpan({ cls: 'fo-review-log-chips' })
        chips.createSpan({ cls: 'fo-type-pill', text: e.typeLabel })
        if (e.rpe != null) {
          chips.createSpan({ cls: 'fo-review-log-chip', text: `RPE ${e.rpe}` })
        }
        if (e.calm != null) {
          chips.createSpan({
            cls: 'fo-review-log-chip',
            text: `${t('review.logCalm')} ${e.calm}`,
          })
        }
        chips.createSpan({
          cls: 'fo-review-log-chip',
          text: e.done ? t('review.logDone') : t('review.logPending'),
        })
        if (e.motorNote) {
          const n = row.createDiv({
            cls: 'fo-review-log-note fo-track--motor',
          })
          n.createSpan({ cls: 'fo-review-log-note-label', text: t('review.logMotor') })
          n.createSpan({ cls: 'fo-review-log-note-text', text: e.motorNote })
        }
        if (e.ansNote) {
          const n = row.createDiv({
            cls: 'fo-review-log-note fo-track--ans',
          })
          n.createSpan({ cls: 'fo-review-log-note-label', text: t('review.logAns') })
          n.createSpan({ cls: 'fo-review-log-note-text', text: e.ansNote })
        }
      }
    }

    const fields = body.createDiv({ cls: 'fo-review-fields' })
    const makeField = (
      key: keyof typeof sections,
      label: string,
      hint: string,
    ) => {
      const wrap = fields.createDiv({ cls: 'fo-review-field' })
      wrap.createEl('label', { text: label })
      const ta = wrap.createEl('textarea', {
        cls: 'fo-review-textarea',
        attr: { rows: '4', placeholder: hint },
      })
      ta.value = sections[key]
      return ta
    }

    const progressedLabel =
      period === 'weekly'
        ? t('review.progressedWeekly')
        : period === 'monthly'
          ? t('review.progressedMonthly')
          : t('review.progressedDaily')
    const nextLabel =
      period === 'weekly'
        ? t('review.nextWeekly')
        : period === 'monthly'
          ? t('review.nextMonthly')
          : t('review.nextDaily')

    const taProgressed = makeField(
      'progressed',
      progressedLabel,
      t('review.hintProgressed'),
    )
    const taKeep = makeField('keep', t('review.keep'), t('review.hintKeep'))
    const taStop = makeField('stop', t('review.stop'), t('review.hintStop'))
    const taImprove = makeField(
      'improve',
      t('review.improve'),
      t('review.hintImprove'),
    )
    const taNext = makeField('nextFocus', nextLabel, t('review.hintNext'))

    const foot = body.createDiv({ cls: 'fo-review-writer-foot' })
    foot
      .createEl('button', {
        cls: 'fo-btn fo-btn-primary',
        text: t('review.done'),
        attr: { type: 'button' },
      })
      .addEventListener('click', onAsync(async () => {
        await writeReviewSections(
          this.app,
          file as import('obsidian').TFile,
          period,
          stats,
          {
            progressed: taProgressed.value,
            keep: taKeep.value,
            stop: taStop.value,
            improve: taImprove.value,
            nextFocus: taNext.value,
          },
        )
        await this.plugin.refreshFromVault()
        new Notice(t('review.saved'))
        this.plugin.openReviewWriter(null)
      }))
  }

  private async renderDiveLogs(main: HTMLElement) {
    const focus = this.plugin.diveLogFocusPath
    const project = this.plugin.getActiveProject()
    // 潜水日志列表也在项目内 —— 只列当前项目的，
    // 没挂项目的那几条算全局，在哪个项目下都算数。
    const logs = this.plugin.diveLogs.filter(
      (d) => !project || !d.projectId || d.projectId === project.id,
    )
    if (focus) {
      // 明确点开的那一条照常打开 —— 列表过滤管的是「浏览」，不是「打开」。
      const dive = this.plugin.diveLogs.find((d) => d.path === focus)
      if (dive) {
        this.renderDiveLogDetail(main, dive)
        return
      }
      this.plugin.diveLogFocusPath = null
    }

    const { body, actions } = openPage(main, {
      room: 'review',
      eyebrow: t('diveLogs.underReview'),
      title: t('diveLogs.title'),
      lede: t('diveLogs.lede'),
      stats: [
        { value: String(logs.length), label: t('diveLogs.list') },
        {
          value: logs[0]?.maxDepthM
            ? `${logs[0].maxDepthM.toFixed(1)}m`
            : '—',
          label: t('diveLogs.depth'),
        },
      ],
      withActions: true,
    })

    this.mountReviewTabs(body)

    if (actions) {
      const importBtn = actions.createEl('button', {
        cls: 'fo-btn fo-btn-primary',
        text: t('diveLogs.import'),
        attr: {
          type: 'button',
          'data-fo-dive-import': '1',
          title: t('diveLogs.importHint'),
        },
      })
      importBtn.addEventListener('click', () =>
        void this.pickAndImportDiveLogs(importBtn),
      )
    }

    const list = body.createDiv({ cls: 'fo-dive-list' })
    if (!logs.length) {
      list.createDiv({ cls: 'fo-empty', text: t('diveLogs.empty') })
      return
    }
    for (const d of logs) {
      const row = list.createDiv({
        cls: 'fo-dive-row',
        attr: { role: 'button', tabindex: '0' },
      })
      row.createSpan({
        cls: 'fo-dive-row-src',
        text: d.source.toUpperCase(),
      })
      const mainBtn = row.createEl('button', {
        cls: 'fo-dive-row-main',
        attr: { type: 'button' },
      })
      mainBtn.createDiv({ cls: 'fo-dive-row-title', text: d.title })
      const linkedSess = this.linkedSessionFor(d)
      mainBtn.createDiv({
        cls: 'fo-dive-row-meta',
        text: [
          d.datetime || d.date,
          `${d.maxDepthM.toFixed(1)} m`,
          formatDuration(d.durationSec),
          d.sampleRateHz != null ? `${d.sampleRateHz} Hz` : null,
          d.avgTempC != null ? `${d.avgTempC.toFixed(0)}°C` : null,
          d.avgSpeedMps != null ? `${d.avgSpeedMps.toFixed(1)} m/s` : null,
          d.site,
          linkedSess
            ? `${t('diveLogs.linkedSession')}: ${linkedSess.title}`
            : t('diveLogs.noLink'),
        ]
          .filter(Boolean)
          .join(' · '),
      })
      mainBtn.addEventListener('click', () =>
        this.plugin.openDiveLogDetail(d.path),
      )
      const del = row.createEl('button', {
        cls: 'fo-btn fo-btn-ghost fo-dive-row-delete',
        text: t('diveLogs.delete'),
        attr: {
          type: 'button',
          title: t('diveLogs.delete'),
          'aria-label': t('diveLogs.delete'),
          'data-fo-dive-delete': '1',
        },
      })
      del.addEventListener('click', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
        new DiveLogDeleteModal(this.plugin, d).open()
      })
    }
  }

  private renderDiveLogDetail(main: HTMLElement, dive: FoDiveLog) {
    const { body, actions } = openPage(main, {
      room: 'review',
      eyebrow: t('diveLogs.underReview'),
      title: dive.title,
      lede: `${dive.source.toUpperCase()} · ${dive.sourceFile}`,
      stats: [
        {
          value: `${dive.maxDepthM.toFixed(1)}m`,
          label: t('diveLogs.depth'),
        },
        {
          value: formatDuration(dive.durationSec),
          label: t('diveLogs.duration'),
        },
      ],
      withActions: true,
    })

    this.mountReviewTabs(body)

    if (actions) {
      actions
        .createEl('button', {
          cls: 'fo-btn fo-btn-ghost',
          text: t('diveLogs.back'),
        })
        .addEventListener('click', () => this.plugin.openDiveLogDetail(null))
      actions
        .createEl('button', {
          cls: 'fo-btn fo-btn-ghost',
          text: t('diveLogs.linkBtn'),
          attr: { type: 'button', 'data-fo-dive-link': '1' },
        })
        .addEventListener('click', () => {
          new DiveLogLinkModal(this.plugin, dive).open()
        })
      actions
        .createEl('button', {
          cls: 'fo-btn fo-btn-ghost',
          text: t('diveLogs.openNote'),
        })
        .addEventListener('click', () => {
          void this.app.workspace.openLinkText(dive.path, '', false)
        })
      actions
        .createEl('button', {
          cls: 'fo-btn fo-btn-danger',
          text: t('diveLogs.delete'),
          attr: { type: 'button', 'data-fo-dive-delete': '1' },
        })
        .addEventListener('click', () => {
          new DiveLogDeleteModal(this.plugin, dive).open()
        })
    }

    this.mountDivePlanLink(body, dive)
    this.mountDiveWeather(body, dive)

    const grid = body.createDiv({ cls: 'fo-dive-detail' })
    const add = (label: string, value: string) => {
      const row = grid.createDiv({ cls: 'fo-dive-detail-row' })
      row.createSpan({ cls: 'fo-dive-detail-lbl', text: label })
      row.createSpan({ cls: 'fo-dive-detail-val', text: value })
    }
    add(t('diveLogs.datetime'), dive.datetime || dive.date || '—')
    add(t('diveLogs.depth'), `${dive.maxDepthM.toFixed(2)} m`)
    add(
      t('diveLogs.avgDepth'),
      dive.avgDepthM != null ? `${dive.avgDepthM.toFixed(2)} m` : '—',
    )
    add(
      t('diveLogs.duration'),
      `${formatDuration(dive.durationSec)} (${Math.round(dive.durationSec)} s)`,
    )
    add(
      t('diveLogs.sampleRate'),
      dive.sampleRateHz != null ? `${dive.sampleRateHz} Hz` : '—',
    )
    add(
      t('diveLogs.avgSpeed'),
      dive.avgSpeedMps != null ? `${dive.avgSpeedMps.toFixed(2)} m/s` : '—',
    )
    add(
      t('diveLogs.maxSpeed'),
      dive.maxSpeedMps != null ? `${dive.maxSpeedMps.toFixed(2)} m/s` : '—',
    )
    add(
      t('diveLogs.avgTemp'),
      dive.avgTempC != null ? `${dive.avgTempC.toFixed(1)} °C` : '—',
    )
    add(
      t('diveLogs.tempRange'),
      dive.minTempC != null && dive.maxTempC != null
        ? `${dive.minTempC.toFixed(1)}–${dive.maxTempC.toFixed(1)} °C`
        : '—',
    )
    add(
      t('diveLogs.surfaceInterval'),
      dive.surfaceIntervalSec != null
        ? `${formatDuration(dive.surfaceIntervalSec)} (${Math.round(dive.surfaceIntervalSec)} s)`
        : '—',
    )
    add(t('diveLogs.site'), dive.site || '—')
    add(t('diveLogs.mode'), dive.mode || '—')
    add(t('diveLogs.device'), dive.device || '—')
    add(t('diveLogs.source'), `${dive.source.toUpperCase()} · ${dive.sourceFile}`)

    const samples = body.createDiv({ cls: 'fo-dive-samples' })
    samples.createDiv({
      cls: 'fo-review-panel-title',
      text: t('diveLogs.profileChart'),
    })
    if (!dive.samples.length) {
      samples.createDiv({ cls: 'fo-empty', text: t('diveLogs.noSamples') })
    } else {
      mountDiveProfileChart(samples, dive.samples)
      samples.createDiv({
        cls: 'fo-review-panel-title',
        text: `${t('diveLogs.samples')} · ${dive.samples.length}`,
      })
      const tableWrap = samples.createDiv({
        cls: 'fo-dive-sample-table-wrap',
      })
      const toggle = samples.createEl('button', {
        cls: 'fo-btn fo-btn-ghost fo-dive-table-toggle',
        text: t('diveLogs.hideTable'),
        attr: { type: 'button', 'aria-expanded': 'true' },
      })
      const table = tableWrap.createEl('table', { cls: 'fo-dive-sample-table' })
      const head = table.createEl('thead').createEl('tr')
      for (const h of [
        t('diveLogs.colTime'),
        t('diveLogs.colDepth'),
        t('diveLogs.colTemp'),
        t('diveLogs.colSpeed'),
        t('diveLogs.colAscent'),
        t('diveLogs.colHr'),
        t('diveLogs.colDt'),
      ]) {
        head.createEl('th', { text: h })
      }
      const tbody = table.createEl('tbody')
      const cell = (tr: HTMLTableRowElement, text: string) => {
        tr.createEl('td', { text })
      }
      for (const s of dive.samples) {
        const tr = tbody.createEl('tr')
        cell(tr, String(s.timeSec))
        cell(tr, s.depthM.toFixed(2))
        cell(tr, s.tempC != null ? s.tempC.toFixed(1) : '—')
        cell(tr, s.speedMps != null ? s.speedMps.toFixed(2) : '—')
        cell(tr, s.ascentRateMps != null ? s.ascentRateMps.toFixed(2) : '—')
        cell(tr, s.heartRateBpm != null ? String(s.heartRateBpm) : '—')
        cell(tr, s.sampleDtSec != null ? s.sampleDtSec.toFixed(1) : '—')
      }
      toggle.addEventListener('click', () => {
        const open = tableWrap.classList.toggle('is-collapsed') === false
        toggle.setText(open ? t('diveLogs.hideTable') : t('diveLogs.showTable'))
        toggle.setAttr('aria-expanded', open ? 'true' : 'false')
      })
    }
  }

  /** Dive detail: location input / map + Open-Meteo weather · sea. */
  private mountDiveWeather(body: HTMLElement, dive: FoDiveLog) {
    const panel = body.createDiv({
      cls: 'fo-dual-panel fo-dive-weather',
      attr: { 'data-fo-dive-weather': '1' },
    })
    const head = panel.createDiv({ cls: 'fo-dive-weather-head' })
    head.createDiv({
      cls: 'fo-dual-panel-title',
      text: t('diveLogs.weatherTitle'),
    })
    head.createEl('p', {
      cls: 'fo-lede fo-dive-weather-lede',
      text: t('diveLogs.weatherLede'),
    })

    /* Obvious location entry — 地点 */
    const locBox = panel.createDiv({
      cls: 'fo-dive-location',
      attr: { 'data-fo-dive-location': '1' },
    })
    locBox.createDiv({
      cls: 'fo-dive-location-title',
      text: t('diveLogs.locationTitle'),
    })
    locBox.createEl('p', {
      cls: 'fo-dive-location-hint',
      text: t('diveLogs.locationHint'),
    })
    const locRow = locBox.createDiv({ cls: 'fo-dive-location-row' })
    locRow.createEl('label', {
      cls: 'fo-dive-location-label',
      text: t('diveLogs.locationField'),
      attr: { for: 'fo-dive-location-input' },
    })
    const siteInput = locRow.createEl('input', {
      cls: 'fo-field-input fo-dive-location-input',
      attr: {
        id: 'fo-dive-location-input',
        type: 'text',
        name: 'dive-location',
        placeholder: t('diveLogs.locationPlaceholder'),
        'data-fo-dive-location-input': '1',
        value:
          dive.site ||
          (dive.lat != null && dive.lon != null
            ? `${dive.lat.toFixed(5)}, ${dive.lon.toFixed(5)}`
            : ''),
      },
    })
    const locActions = locBox.createDiv({ cls: 'fo-dive-location-actions' })
    const saveLocBtn = locActions.createEl('button', {
      cls: 'fo-btn fo-btn-primary',
      text: t('diveLogs.locationSaveFetch'),
      attr: { type: 'button', 'data-fo-dive-location-save': '1' },
    })
    const mapBtn = locActions.createEl('button', {
      cls: 'fo-btn fo-btn-ghost',
      text: t('diveLogs.locationMapBtn'),
      attr: { type: 'button', 'data-fo-dive-location-map': '1' },
    })

    const actions = panel.createDiv({ cls: 'fo-dive-weather-actions' })
    const btn = actions.createEl('button', {
      cls: 'fo-btn fo-btn-ghost',
      text: dive.weather
        ? t('diveLogs.weatherRefresh')
        : t('diveLogs.weatherFetch'),
      attr: { type: 'button', 'data-fo-dive-weather-fetch': '1' },
    })
    const status = panel.createDiv({
      cls: 'fo-dive-weather-status',
      attr: { 'data-fo-dive-weather-status': '1' },
    })

    const applyDive = (next: FoDiveLog) => {
      const idx = this.plugin.diveLogs.findIndex((x) => x.path === dive.path)
      if (idx >= 0) this.plugin.diveLogs[idx] = next
      else this.plugin.diveLogs.unshift(next)
      Object.assign(dive, next)
      siteInput.value =
        next.site ||
        (next.lat != null && next.lon != null
          ? `${next.lat.toFixed(5)}, ${next.lon.toFixed(5)}`
          : siteInput.value)
      paint(next)
      btn.setText(
        next.weather ? t('diveLogs.weatherRefresh') : t('diveLogs.weatherFetch'),
      )
    }

    const paint = (d: FoDiveLog) => {
      status.empty()
      const w = d.weather
      const coords =
        d.lat != null && d.lon != null
          ? `${d.lat.toFixed(4)}, ${d.lon.toFixed(4)}`
          : d.site || '—'
      const gpsNote =
        d.lat != null && d.lon != null
          ? t('diveLogs.locationGpsOn')
          : t('diveLogs.locationGpsOff')
      status.createDiv({
        cls: 'fo-dive-weather-coords',
        text: `${t('diveLogs.weatherCoords')}: ${coords} · ${gpsNote}`,
      })
      if (!w) {
        status.createDiv({
          cls: 'fo-empty',
          text: t('diveLogs.weatherEmpty'),
        })
        return
      }
      const grid = status.createDiv({ cls: 'fo-dive-weather-grid' })
      const cell = (label: string, value: string, kind = '') => {
        const c = grid.createDiv({
          cls: 'fo-dive-weather-cell' + (kind ? ` ${kind}` : ''),
        })
        c.createDiv({ cls: 'fo-dive-weather-lbl', text: label })
        c.createDiv({ cls: 'fo-dive-weather-val', text: value })
      }
      const lang = getFoLocale()
      cell(
        t('diveLogs.weatherTemp'),
        w.tempC != null ? `${w.tempC.toFixed(1)} °C` : '—',
        'is-temp',
      )
      cell(
        t('diveLogs.weatherWind'),
        w.windKmh != null ? `${w.windKmh.toFixed(1)} km/h` : '—',
        'is-wind',
      )
      cell(
        t('diveLogs.weatherCode'),
        w.weatherCode != null
          ? `${weatherCodeLabel(w.weatherCode, lang)} (${Math.round(w.weatherCode)})`
          : '—',
        'is-code',
      )
      cell(
        t('diveLogs.weatherWave'),
        w.waveHeightM != null ? `${w.waveHeightM.toFixed(2)} m` : '—',
        'is-wave',
      )
      cell(
        t('diveLogs.weatherWavePeriod'),
        w.wavePeriodS != null ? `${w.wavePeriodS.toFixed(1)} s` : '—',
      )
      cell(
        t('diveLogs.weatherWaveDir'),
        w.waveDirDeg != null ? `${Math.round(w.waveDirDeg)}°` : '—',
      )
      cell(
        t('diveLogs.weatherSeaTemp'),
        w.seaTempC != null ? `${w.seaTempC.toFixed(1)} °C` : '—',
        'is-sea',
      )
      status.createDiv({
        cls: 'fo-dive-weather-meta',
        text: `${t('diveLogs.weatherSource')}: Open-Meteo · ${w.fetchedAt || '—'}`,
      })
    }

    paint(dive)

    // Auto-fetch when GPS already present (FIT/UDDF) and weather missing
    if (dive.lat != null && dive.lon != null && !dive.weather) {
      void enrichDiveWeather(this.app, dive)
        .then((next) => {
          if (next) {
            applyDive(next)
          }
        })
        .catch(() => undefined)
    }

    saveLocBtn.addEventListener('click', () => {
      void (async () => {
        const text = siteInput.value.trim()
        if (!text) {
          new Notice(t('diveLogs.locationNeeded'))
          siteInput.focus()
          return
        }
        const prev = saveLocBtn.textContent
        saveLocBtn.setText(t('diveLogs.weatherFetching'))
        saveLocBtn.setAttr('disabled', 'true')
        try {
          const next = await saveDiveLocationAndWeather(this.app, dive, text)
          if (!next) {
            new Notice(t('diveLogs.locationFailed'))
            return
          }
          applyDive(next)
          new Notice(t('diveLogs.locationSaved'))
        } catch (e) {
          new Notice(
            t('diveLogs.locationFailed') +
              ': ' +
              ((e as Error)?.message || String(e)),
          )
        } finally {
          saveLocBtn.removeAttribute('disabled')
          saveLocBtn.setText(prev || t('diveLogs.locationSaveFetch'))
        }
      })()
    })

    mapBtn.addEventListener('click', () => {
      new DiveLocationMapModal(this.plugin, dive, (next) => {
        applyDive(next)
        // Keep focused dive path; UI already shows coords via applyDive
        if (next.path) this.plugin.diveLogFocusPath = next.path
      }).open()
    })

    btn.addEventListener('click', () => {
      void (async () => {
        const prev = btn.textContent
        btn.setText(t('diveLogs.weatherFetching'))
        btn.setAttr('disabled', 'true')
        let ok = false
        try {
          const typed = siteInput.value.trim()
          // Prefer in-memory / just-saved GPS from map confirm — do not
          // re-geocode a reverse-geocoded place label (that fails → toast).
          let next: FoDiveLog | null = null
          if (dive.lat != null && dive.lon != null) {
            if (typed && typed !== dive.site) {
              // User edited the field: persist label, keep coords
              const located = await updateDiveLocation(this.app, dive, {
                site: typed,
                lat: dive.lat,
                lon: dive.lon,
              })
              if (!located) return
              Object.assign(dive, located)
              next = (await enrichDiveWeather(this.app, located)) || located
            } else {
              next = await enrichDiveWeather(this.app, dive)
            }
          } else if (typed) {
            next = await saveDiveLocationAndWeather(this.app, dive, typed)
          } else {
            next = await enrichDiveWeather(this.app, dive)
          }
          if (!next) {
            new Notice(t('diveLogs.weatherFailed'))
            return
          }
          applyDive(next)
          ok = true
          new Notice(t('diveLogs.weatherFetched'))
        } catch (e) {
          new Notice(
            t('diveLogs.weatherFailed') +
              ': ' +
              ((e as Error)?.message || String(e)),
          )
        } finally {
          btn.removeAttribute('disabled')
          btn.setText(
            ok || dive.weather
              ? t('diveLogs.weatherRefresh')
              : prev || t('diveLogs.weatherFetch'),
          )
        }
      })()
    })
  }

  /**
   * 潜水日志关联的课次。
   *
   * 只认同一个项目（或不挂项目的）课次 —— 别把别的项目的课次摊在这个项目里。
   * 关联本身是按项目做的，所以正常情况下都能对上。
   */
  private linkedSessionFor(dive: FoDiveLog): FoSession | null {
    if (!dive.sessionId) return null
    const session = this.plugin.sessions.find((s) => s.id === dive.sessionId)
    if (!session) return null
    const project = this.plugin.getActiveProject()
    if (project && session.project_id && session.project_id !== project.id) {
      return null
    }
    return session
  }

  /** Dive detail: linked session + motor/ANS day goals from the plan. */
  private mountDivePlanLink(body: HTMLElement, dive: FoDiveLog) {
    const session = this.linkedSessionFor(dive)
    const project = dive.projectId
      ? this.plugin.projects.find((p) => p.id === dive.projectId)
      : session
        ? this.plugin.projects.find((p) => p.id === session.project_id)
        : null
    const panel = body.createDiv({
      cls: 'fo-dual-panel fo-dive-plan-link',
      attr: { 'data-fo-dive-plan-link': '1' },
    })
    panel.createDiv({
      cls: 'fo-dual-panel-title',
      text: t('diveLogs.planGoals'),
    })
    if (!session) {
      panel.createDiv({ cls: 'fo-empty', text: t('diveLogs.noLink') })
      panel
        .createEl('button', {
          cls: 'fo-btn fo-btn-primary',
          text: t('diveLogs.linkBtn'),
          attr: { type: 'button', 'data-fo-dive-link': '1' },
        })
        .addEventListener('click', () => {
          new DiveLogLinkModal(this.plugin, dive).open()
        })
      return
    }
    const meta = panel.createDiv({ cls: 'fo-dive-plan-meta' })
    meta.createDiv({
      text: `${t('diveLogs.linkedSession')}: ${session.date} · ${session.title}`,
    })
    if (project) {
      meta.createDiv({
        text: `${t('diveLogs.linkedProject')}: ${project.title}`,
      })
    }
    const goals = panel.createDiv({ cls: 'fo-dual-goal-row' })
    // 兜底文案与训练台同一份（defaultDualGoals）—— 别拿标题当目标值。
    const dualDefaults = defaultDualGoals(getFoLocale())
    const m = goals.createDiv({ cls: 'fo-dual-goal fo-track--motor' })
    m.createDiv({ cls: 'fo-dual-goal-label', text: t('diveLogs.motorGoal') })
    m.createDiv({
      cls: 'fo-dual-goal-val',
      text: session.motor_goal || dualDefaults.motor,
    })
    const a = goals.createDiv({ cls: 'fo-dual-goal fo-track--ans' })
    a.createDiv({ cls: 'fo-dual-goal-label', text: t('diveLogs.ansGoal') })
    a.createDiv({
      cls: 'fo-dual-goal-val',
      text: session.ans_goal || dualDefaults.ans,
    })
    panel
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: t('diveLogs.linkBtn'),
        attr: { type: 'button', 'data-fo-dive-link': '1' },
      })
      .addEventListener('click', () => {
        new DiveLogLinkModal(this.plugin, dive).open()
      })
  }

  private async pickAndImportDiveLogs(btn: HTMLButtonElement) {
    const input = createEl('input', {
      cls: 'fo-file-input-hidden',
      attr: { type: 'file', accept: '.fit,.uddf,.FIT,.UDDF', multiple: 'true' },
    })
    // 触屏上 display:none 的 file input 有时不弹文件选择器（iOS 尤其明显）——
    // 用一个"在 DOM 里但看不见"的 class（见 styles.css）代替 hidden，
    // 桌面端行为不变，手机端能正常调起系统文件选择器。
    activeDocument.body.appendChild(input)

    const files = await new Promise<FileList | null>((resolve) => {
      input.onchange = () => resolve(input.files)
      input.oncancel = () => resolve(null)
      input.click()
    })
    input.remove()
    if (!files?.length) return

    const prev = btn.textContent
    btn.setText(t('diveLogs.importing'))
    btn.setAttr('disabled', 'true')
    try {
      let total = 0
      let autoLinked = 0
      const warnings: string[] = []
      const projectId = this.plugin.getActiveProject()?.id ?? null
      const written: FoDiveLog[] = []
      for (const file of Array.from(files)) {
        const buf = await file.arrayBuffer()
        const text = file.name.toLowerCase().includes('uddf')
          ? await file.text()
          : undefined
        const parsed = await parseDiveFile(file.name, buf, text)
        warnings.push(...parsed.warnings)
        if (parsed.dives.length) {
          for (const d of parsed.dives) {
            const sessionId = suggestSessionForDive(
              d.date,
              this.plugin.sessions,
              projectId,
              this.plugin.getActiveSession()?.id ?? null,
            )
            const notes = await writeDiveLogNotes(
              this.app,
              [d],
              projectId,
              sessionId,
            )
            if (!notes) {
              // 未授权 —— 闸门已经提示过了，整批导入就此打住。
              return
            }
            written.push(...notes)
            if (sessionId) autoLinked += notes.length
            total += notes.length
          }
        }
      }
      await this.plugin.refreshFromVault()
      new Notice(
        autoLinked
          ? `${t('diveLogs.imported', { n: total })} · ${t('diveLogs.autoLinked')}`
          : t('diveLogs.imported', { n: total }),
      )
      if (warnings.length) {
        console.warn('dive import warnings', warnings)
      }
      const first = written[0]
      if (first && !first.sessionId) {
        const live =
          this.plugin.diveLogs.find((x) => x.path === first.path) || first
        new DiveLogLinkModal(this.plugin, live).open()
      }
      this.render()
    } catch (e) {
      new Notice(
        t('diveLogs.failed', {
          msg: (e as Error)?.message || String(e),
        }),
      )
    } finally {
      btn.setText(prev || t('diveLogs.import'))
      btn.removeAttribute('disabled')
    }
  }

  private renderBoard(main: HTMLElement) {
    const project = this.plugin.getActiveProject()
    const span = this.plugin.boardSpan
    const multi = this.plugin.data.sidebarTab !== 'current'
    const composed = composeBoardCards({
      seeds: this.plugin.boardCards,
      projects: this.plugin.projects
        .filter((p) => p.status !== 'archived')
        .map((p) => ({ id: p.id, title: p.title })),
      sessions: this.plugin.sessions.map((s) => ({
        id: s.id,
        title: s.title,
        date: s.date,
        project_id: s.project_id,
        status: s.status,
        motor_goal: s.motor_goal,
        ans_goal: s.ans_goal,
      })),
      span,
      scope: multi ? 'all' : 'active',
      activeProjectId: project?.id ?? null,
    })
    const shown = visibleCards(composed, span)
    const cols = columnsFor(span)
    const projectCount = new Set(
      shown.map((c) => c.projectId).filter(Boolean),
    ).size
    const { body, actions } = openPage(main, {
      room: 'board',
      eyebrow: multi
        ? `${roomLabel('board')} · ${t('overview.allProjectsBoard')}`
        : roomLabel('board'),
      title: '拖拽课次，连线看负荷',
      lede: `${multi ? t('overview.multiBoardLede') : t('overview.singleBoardLede')} · ${t('dual.boardHint')}`,
      stats: [
        {
          value: multi
            ? String(projectCount || this.plugin.projects.length)
            : project?.title?.slice(0, 10) || '—',
          label: multi ? t('overview.allProjectsBoard') : '项目',
        },
        { value: String(shown.length), label: '本面卡片' },
      ],
      withActions: true,
    })

    if (actions) {
      const tools = actions.createDiv({ cls: 'fo-board-tools' })
      const tog = tools.createDiv({
        cls: 'fo-density-toggle',
        attr: { role: 'group', 'aria-label': '时间跨度' },
      })
      for (const s of ['week', 'month'] as const) {
        const btn = tog.createEl('button', {
          text: s === 'week' ? '周' : '月',
          attr: {
            type: 'button',
            'aria-pressed': String(span === s),
            'data-fo-board-span': s,
          },
        })
        if (span === s) btn.addClass('is-active')
        btn.addEventListener('click', () => {
          this.plugin.boardSpan = s
          this.plugin.boardPickFrom = null
          this.render()
        })
      }
      const linkBtn = tools.createEl('button', {
        cls:
          'fo-btn fo-btn-ghost' +
          (this.plugin.boardLinkMode ? ' is-accent' : ''),
        text: this.plugin.boardLinkMode
          ? this.plugin.boardPickFrom
            ? '点选终点…'
            : '连线中 · 点起点'
          : '负荷连线',
        attr: {
          type: 'button',
          'aria-pressed': String(this.plugin.boardLinkMode),
          'data-fo-board-link': '1',
        },
      })
      linkBtn.addEventListener('click', () => {
        this.plugin.boardLinkMode = !this.plugin.boardLinkMode
        this.plugin.boardPickFrom = null
        this.render()
      })
    }

    const canvas = body.createDiv({
      cls: 'fo-board-canvas',
      attr: { 'data-fo-board-canvas': '1' },
    })
    // Static decorative load-link labels (SVG paths measured in demo; here show chip row)
    if (span === 'week') {
      const chips = canvas.createDiv({ cls: 'fo-board-link-chips' })
      for (const l of this.plugin.boardLinks.filter((x) =>
        ['l1', 'l2', 'l3'].includes(x.id),
      )) {
        chips.createSpan({ cls: 'fo-board-link-chip', text: l.label })
      }
    } else {
      const chips = canvas.createDiv({ cls: 'fo-board-link-chips' })
      for (const l of this.plugin.boardLinks.filter((x) =>
        ['l4', 'l5', 'l6'].includes(x.id),
      )) {
        chips.createSpan({ cls: 'fo-board-link-chip', text: l.label })
      }
    }

    const grid = canvas.createDiv({
      cls: `fo-board-columns fo-board-columns--${span}`,
      attr: { 'data-span': span },
    })
    const loadClass = (load: LoadLevel) =>
      load === '轻' ? 'load-light' : load === '中' ? 'load-mid' : 'load-heavy'

    for (const col of cols) {
      const section = grid.createDiv({
        cls: 'fo-board-col',
        attr: { 'aria-label': col.label, 'data-fo-board-col': col.id },
      })
      const head = section.createDiv({ cls: 'fo-board-col-head' })
      head.createSpan({ cls: 'en', text: col.en })
      head.createSpan({ cls: 'label', text: col.label })
      const colCards = shown.filter((c) => c.column === col.id)
      head.createSpan({ cls: 'count', text: String(colCards.length) })

      const bodyCol = section.createDiv({ cls: 'fo-board-col-body' })
      bodyCol.addEventListener('dragover', (ev) => {
        ev.preventDefault()
        section.addClass('is-drop')
      })
      bodyCol.addEventListener('dragleave', () => section.removeClass('is-drop'))
      bodyCol.addEventListener('drop', (ev) => {
        ev.preventDefault()
        section.removeClass('is-drop')
        const id = ev.dataTransfer?.getData('text/board-card')
        if (!id) return
        this.plugin.boardCards = this.plugin.boardCards.map((c) =>
          c.id === id ? { ...c, column: col.id } : c,
        )
        this.render()
      })

      if (!colCards.length) {
        bodyCol.createDiv({ cls: 'fo-board-empty', text: '拖入课次' })
      }
      for (const card of colCards) {
        const art = bodyCol.createDiv({
          cls:
            `fo-cycle-card ${loadClass(card.load)}` +
            (this.plugin.boardPickFrom === card.id ? ' is-picked' : '') +
            (this.plugin.boardLinkMode ? ' is-linkable' : ''),
          attr: {
            draggable: this.plugin.boardLinkMode ? 'false' : 'true',
            'data-card-id': card.id,
          },
        })
        const top = art.createDiv({ cls: 'fo-cycle-card-top' })
        top.createSpan({ cls: 'kind', text: card.kind })
        if (card.track === 'motor' || card.track === 'ans') {
          this.mountTrackPill(top, card.track)
        }
        top.createSpan({
          cls: `load-pill ${loadClass(card.load)}`,
          text: card.load,
        })
        if (card.projectTitle) {
          art.createDiv({
            cls: 'fo-cycle-card-project',
            text: card.projectTitle,
            attr: { 'data-fo-board-project': card.projectId || '' },
          })
        }
        art.createEl('h3', { text: card.title })
        art.createEl('p', { text: card.note })
        art.addEventListener('dragstart', (ev) => {
          ev.dataTransfer?.setData('text/board-card', card.id)
          if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move'
        })
        // 触屏没有 HTML5 拖放 —— 拖不动的功能在手机上也得有等价路径。
        // 按钮只在无 hover 的设备上出现（CSS 控制），桌面端继续用拖拽。
        const moveBtn = art.createEl('button', {
          cls: 'fo-cycle-card-move',
          text: '移动',
          attr: {
            type: 'button',
            'aria-label': `把「${card.title}」移动到其他列`,
          },
        })
        moveBtn.addEventListener('click', (ev) => {
          ev.stopPropagation()
          const menu = new Menu()
          for (const col of cols) {
            if (col.id === card.column) continue
            menu.addItem((item) =>
              item.setTitle(col.label).onClick(() => {
                this.plugin.boardCards = this.plugin.boardCards.map((c) =>
                  c.id === card.id ? { ...c, column: col.id } : c,
                )
                this.render()
              }),
            )
          }
          menu.showAtMouseEvent(ev)
        })
        art.addEventListener('click', () => {
          if (!this.plugin.boardLinkMode) return
          if (!this.plugin.boardPickFrom) {
            this.plugin.boardPickFrom = card.id
            this.render()
            return
          }
          if (this.plugin.boardPickFrom === card.id) {
            this.plugin.boardPickFrom = null
            this.render()
            return
          }
          this.plugin.boardLinks = [
            {
              id: `l-${Date.now()}`,
              from: this.plugin.boardPickFrom,
              to: card.id,
              label: '负荷连线',
            },
            ...this.plugin.boardLinks,
          ]
          this.plugin.boardPickFrom = null
          this.plugin.boardLinkMode = false
          new Notice('已连线 · 看负荷节奏')
          this.render()
        })
      }
    }

    body.createDiv({ cls: 'fo-pool-footnote' }).createDiv({
      cls: 'fo-pool-footnote-box',
      text: '白板是计划密度；训练台是执行留白。连线看负荷节奏，不是甘特装饰。',
    })
  }

  private async renderBookshelf(main: HTMLElement) {
    try {
      await seedBookshelf(this.app)
    } catch (e) {
      console.error('seedBookshelf', e)
    }
    let notes = loadBookshelfNotes(this.app)
    // Lazy cover extract for EPUB shelf notes (non-blocking batch)
    for (const note of notes) {
      if (
        note.sourceFormat === 'epub' &&
        note.sourceFile &&
        !note.coverFile
      ) {
        try {
          const cover = await ensureShelfCover(
            this.app,
            note.path,
            note.sourceFile,
            note.sourceFormat,
            note.title,
            note.coverFile,
          )
          if (cover) note.coverFile = cover
        } catch {
          /* ignore */
        }
      }
    }
    notes = loadBookshelfNotes(this.app)
    const last = lastReadBookshelfNote(notes)
    const readingCount = notes.filter(
      (n) => (n.progress ?? 0) > 0 || !!n.lastReadAt,
    ).length
    const { body, actions, toolbar } = openPage(main, {
      room: 'bookshelf',
      eyebrow: t('bookshelf.eyebrow'),
      title: t('bookshelf.title'),
      lede: t('bookshelf.lede', { folder: FOLDERS.bookshelf }),
      stats: [
        {
          value: String(notes.length),
          label: t('bookshelf.count', { n: notes.length }),
        },
        {
          value: String(readingCount),
          label: t('bookshelf.readingCount', { n: readingCount }),
        },
      ],
      withActions: true,
      withToolbar: true,
    })
    const openImport = () => {
      new BookshelfImportModal(this.app, () => {
        void this.plugin.openRoom('bookshelf')
      }).open()
    }
    if (actions) {
      if (last) {
        actions
          .createEl('button', {
            cls: 'fo-btn fo-btn-primary',
            text: t('bookshelf.continueReading'),
            attr: { type: 'button', 'data-fo-shelf-continue': '1' },
          })
          .addEventListener('click', () => {
            void this.plugin.openBookshelfReader(last.path)
          })
      }
      actions
        .createEl('button', {
          cls: 'fo-btn fo-btn-ghost',
          text: t('bookshelf.importBtn'),
          attr: { type: 'button', 'data-fo-shelf-import': '1' },
        })
        .addEventListener('click', openImport)
      actions
        .createEl('button', {
          cls: 'fo-btn fo-btn-ghost',
          text: roomLabel('resources'),
          attr: { type: 'button' },
        })
        .addEventListener('click', () => void this.plugin.openRoom('resources'))
    }

    if (toolbar) {
      const tools = toolbar.createDiv({
        cls: 'fo-bookshelf-tools',
        attr: { 'data-fo-bookshelf-tools': '1' },
      })
      tools.createEl('p', {
        cls: 'fo-bookshelf-tool-status',
        text: last
          ? t('bookshelf.statusLast', { title: last.title })
          : notes.length
            ? t('bookshelf.statusReady', { n: String(notes.length) })
            : t('bookshelf.statusIdle'),
      })
      const toolActions = tools.createDiv({ cls: 'fo-bookshelf-tool-actions' })
      if (last) {
        toolActions
          .createEl('button', {
            cls: 'fo-btn fo-btn-primary',
            text: t('bookshelf.continueReading'),
            attr: { type: 'button', 'data-fo-shelf-continue': '1' },
          })
          .addEventListener('click', () => {
            void this.plugin.openBookshelfReader(last.path)
          })
      }
      toolActions
        .createEl('button', {
          cls: 'fo-btn fo-btn-ghost',
          text: t('bookshelf.importBtn'),
          attr: { type: 'button', 'data-fo-shelf-import': '1' },
        })
        .addEventListener('click', openImport)
    }

    const shelf = body.createDiv({
      cls: 'fo-bookshelf',
      attr: { 'data-fo-bookshelf': '1' },
    })
    if (!notes.length) {
      shelf.createDiv({
        cls: 'fo-empty',
        text: t('bookshelf.empty', { folder: FOLDERS.bookshelf }),
      })
      return
    }
    const grid = shelf.createDiv({ cls: 'fo-bookshelf-cover-grid' })
    for (const note of notes) {
      const card = grid.createDiv({
        cls: 'fo-bookshelf-cover-card',
        attr: {
          role: 'button',
          tabindex: '0',
          'data-fo-bookshelf-path': note.path,
          ...(note.sourceFormat
            ? { 'data-fo-shelf-format': note.sourceFormat }
            : {}),
        },
      })
      const cover = card.createDiv({ cls: 'fo-bookshelf-cover' })
      if (note.coverFile) {
        const cf = this.app.vault.getAbstractFileByPath(note.coverFile)
        if (cf && 'extension' in cf) {
          cover.createEl('img', {
            attr: {
              src: this.app.vault.getResourcePath(cf as never),
              alt: note.title,
            },
          })
        } else {
          cover.createDiv({
            cls: 'fo-bookshelf-cover-fallback',
            text: note.title.slice(0, 1),
          })
        }
      } else {
        cover.createDiv({
          cls: 'fo-bookshelf-cover-fallback',
          text: note.title.slice(0, 1),
        })
      }
      if (note.sourceFormat) {
        cover.createDiv({
          cls: 'fo-bookshelf-format',
          text: note.sourceFormat.toUpperCase(),
        })
      }
      card.createEl('h3', { text: note.title })
      const metaBits: string[] = []
      if ((note.progress ?? 0) > 0 || note.lastReadAt) {
        metaBits.push(t('bookshelf.statusReading'))
        if (note.progress != null) metaBits.push(`${Math.round(note.progress)}%`)
      } else if (note.sourceFormat) {
        metaBits.push(
          t('bookshelf.sourceMeta', {
            format: note.sourceFormat.toUpperCase(),
          }),
        )
      }
      card.createEl('p', {
        cls: 'fo-muted',
        text: metaBits.join(' · ') || note.path,
      })
      const actionsRow = card.createDiv({ cls: 'fo-bookshelf-cover-actions' })
      const open = async () => {
        await this.plugin.openBookshelfReader(note.path)
      }
      card.addEventListener('click', () => void open())
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          void open()
        }
      })
      actionsRow
        .createEl('button', {
          cls: 'fo-btn fo-btn-primary',
          text: t('bookshelf.openNote'),
          attr: { type: 'button', 'data-fo-shelf-read': '1' },
        })
        .addEventListener('click', (e) => {
          e.stopPropagation()
          void open()
        })
    }
  }

  private async renderNotebook(main: HTMLElement) {
    main.empty()
    // Pull bookshelf reader 想法 into 66-笔记本 (idempotent)
    await syncShelfAnnotationsToNotebook(this.app)
    const categories = await loadNotebookCategories(this.app)
    const projects = this.plugin.projects
    const projectTitle = (id: string | null | undefined) => {
      if (!id) return ''
      return projects.find((p) => p.id === id)?.title || id.slice(0, 8)
    }
    const allNotes = await listNotebookNotes(this.app)
    const shelfItems = listNotebookShelfItems(this.app)
    const shelfReading = indexShelfReadingNotes(this.app)
    const catId = this.plugin.notebookCategory
    const q = this.plugin.notebookQuery
    const projFilter = this.plugin.notebookProjectFilter

    let notes = filterNotebookNotes(allNotes, {
      query: q,
      categoryId: '全部',
      projectId: projFilter,
    })
    if (catId !== '全部' && catId !== 'reading') {
      notes = notes.filter((n) => n.categoryId === catId)
    } else if (catId === 'reading') {
      notes = notes.filter((n) => n.categoryId === 'reading' || !!n.shelfPath)
    }

    const sort = this.plugin.notebookSort
    notes = [...notes].sort((a, b) => {
      if (sort === 'title') return a.title.localeCompare(b.title, 'zh')
      if (sort === 'created') return a.createdAt < b.createdAt ? 1 : -1
      return a.updatedAt < b.updatedAt ? 1 : -1
    })

    const showShelf = catId === '全部' || catId === 'reading'
    // Dedupe shelf paths (defensive)
    const shelfFiltered = showShelf
      ? (() => {
          const seen = new Set<string>()
          const rows: typeof shelfItems = []
          for (const b of filterShelfItemsByQuery(
            shelfItems,
            shelfReading,
            q,
          )) {
            if (seen.has(b.path)) continue
            seen.add(b.path)
            rows.push(b)
          }
          return rows
        })()
      : []

    type ListItem =
      | { kind: 'shelf'; key: string; book: (typeof shelfItems)[0] }
      | { kind: 'note'; key: string; note: NotebookNote }

    const items: ListItem[] = []
    // 一息 读书笔记 left list = books only; 想法 live under book detail.
    // Synced fo_ann_id vault notes stay indexed but are not left-list rows.
    if (showShelf) {
      for (const book of shelfFiltered) {
        items.push({ kind: 'shelf', key: `shelf:${book.path}`, book })
      }
    }
    for (const note of notes) {
      if (note.annId) continue // shown as excerpt under linked book
      if (
        showShelf &&
        note.shelfPath &&
        shelfFiltered.some((b) => b.path === note.shelfPath)
      ) {
        continue
      }
      if (catId === 'reading' && note.categoryId !== 'reading') continue
      items.push({ kind: 'note', key: `note:${note.id}`, note })
    }

    // Resolve selection — prefer annotated book in 读书笔记
    const selKind = this.plugin.notebookSelectedKind
    const selId = this.plugin.notebookSelectedId
    let activeItem = items.find((it) =>
      selKind === 'shelf'
        ? it.kind === 'shelf' && it.book.path === selId
        : it.kind === 'note' && it.note.id === selId,
    )
    if (!activeItem) {
      const preferred =
        (catId === 'reading'
          ? items.find(
              (it) =>
                it.kind === 'shelf' &&
                ((it.book.thoughtCount || 0) > 0 ||
                  (it.book.annotationCount || 0) > 0),
            )
          : null) || items[0]
      if (preferred) {
        activeItem = preferred
        this.plugin.notebookSelectedKind = preferred.kind
        this.plugin.notebookSelectedId =
          preferred.kind === 'shelf'
            ? preferred.book.path
            : preferred.note.id
      }
    }

    const catTitle = (id: string) =>
      categories.find((c) => c.id === id)?.title || id

    const countForCat = (id: string) => {
      if (id === '全部') {
        return (
          shelfItems.length +
          allNotes.filter((n) => !n.annId).length
        )
      }
      if (id === 'reading') {
        // 一息-style: book count (category tile number)
        return shelfItems.length
      }
      return allNotes.filter((n) => n.categoryId === id && !n.annId).length
    }

    // Full-bleed notebook shell (一息 layout — no giant page masthead)
    const page = main.createDiv({
      cls: 'fo-page fo-notebook-page',
      attr: { 'data-fo-room': 'notebook', 'data-fo-notebook': '1' },
    })
    const shell = page.createDiv({ cls: 'fo-notebook' })
    const index = shell.createDiv({ cls: 'fo-notebook-index' })
    const detail = shell.createDiv({ cls: 'fo-notebook-detail' })

    // ── Left masthead ──
    const mast = index.createDiv({ cls: 'fo-nb-mast' })
    const brand = mast.createDiv({ cls: 'fo-nb-brand' })
    brand.createEl('h1', { text: t('notebook.title') })
    mast
      .createEl('button', {
        cls: 'fo-nb-new',
        text: `＋ ${t('notebook.newNote')}`,
        attr: { type: 'button', 'data-fo-notebook-new': '1' },
      })
      .addEventListener('click', () => {
        void (async () => {
          const cat =
            this.plugin.notebookCategory === '全部' ||
            this.plugin.notebookCategory === 'reading'
              ? 'training'
              : this.plugin.notebookCategory
          const activeProj = this.plugin.getActiveProject()
          const note = await createNotebookNote(this.app, {
            categoryId: cat,
            projectId: activeProj?.id ?? null,
          })
          if (!note) return
          this.plugin.notebookSelectedKind = 'note'
          this.plugin.notebookSelectedId = note.id
          this.plugin.notebookCategory =
            cat === 'training' ? 'training' : this.plugin.notebookCategory
          new Notice(t('notebook.created'))
          void this.plugin.openRoom('notebook')
        })()
      })

    // Search + ⌘K
    const search = index.createEl('label', { cls: 'fo-nb-search' })
    const searchInput = search.createEl('input', {
      attr: {
        type: 'search',
        placeholder: t('notebook.searchPh'),
        'aria-label': t('notebook.searchAria'),
      },
    })
    ;(searchInput).value = q
    search.createEl('kbd', { text: t('notebook.searchKbd') })
    const applySearch = () => {
      this.plugin.notebookQuery = (searchInput).value
      void this.renderNotebook(main)
    }
    searchInput.addEventListener('change', applySearch)
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        applySearch()
      }
    })

    // All + category grid
    const allLine = index.createDiv({ cls: 'fo-nb-all-line' })
    const allBtn = allLine.createEl('button', {
      cls: 'fo-nb-all' + (catId === '全部' ? ' is-active' : ''),
      text: `${t('notebook.catAll')} ${countForCat('全部')}`,
      attr: { type: 'button' },
    })
    allBtn.addEventListener('click', () => {
      this.plugin.notebookCategory = '全部'
      this.plugin.notebookSelectedId = null
      void this.renderNotebook(main)
    })
    allLine
      .createEl('button', {
        cls: 'fo-nb-quiet',
        text: '＋',
        attr: {
          type: 'button',
          title: t('notebook.addCategory'),
          'aria-label': t('notebook.addCategory'),
        },
      })
      .addEventListener('click', () => {
        void (async () => {
          const name = await promptFo(
            this.app,
            t('notebook.addCategory'),
            t('notebook.catNamePh'),
          )
          if (!name) return
          const next: NotebookCategory[] = [
            ...categories,
            { id: newId('cat'), title: name.slice(0, 24) },
          ]
          await saveNotebookCategories(this.app, next)
          void this.plugin.openRoom('notebook')
        })()
      })

    const grid = index.createDiv({
      cls: 'fo-nb-cat-grid',
      attr: { 'aria-label': t('notebook.categoryLabel') },
    })
    const gridCats = categories.filter((c) =>
      ['reading', 'training', 'technique', 'safety', 'uncategorized'].includes(
        c.id,
      ),
    )
    for (const c of gridCats.slice(0, 4)) {
      const tile = grid.createEl('button', {
        cls:
          'fo-nb-cat-tile' +
          (catId === c.id ? ' is-active' : ''),
        attr: { type: 'button', 'data-fo-notebook-cat': c.id },
      })
      tile.createSpan({ cls: 'fo-nb-cat-title', text: c.title })
      tile.createSpan({
        cls: 'fo-nb-cat-count',
        text: String(countForCat(c.id)),
      })
      tile.addEventListener('click', () => {
        this.plugin.notebookCategory = c.id
        this.plugin.notebookSelectedId = null
        void this.renderNotebook(main)
      })
    }

    // Items meta + project filter
    const meta = index.createDiv({ cls: 'fo-nb-items-meta' })
    const shelfNoteTotal = showShelf
      ? shelfFiltered.reduce((n, b) => n + (b.annotationCount || 0), 0) +
        items.filter((i) => i.kind === 'note').length
      : items.filter((i) => i.kind === 'note').length
    meta.createSpan({
      text: t('notebook.itemsMeta', {
        books: String(shelfFiltered.length),
        notes: String(shelfNoteTotal),
      }),
      attr: {
        'data-fo-nb-list-meta': '1',
        'data-fo-nb-books': String(shelfFiltered.length),
        'data-fo-nb-notes': String(shelfNoteTotal),
      },
    })
    meta
      .createEl('button', {
        cls: 'fo-nb-quiet',
        text: t('notebook.addBook'),
        attr: { type: 'button' },
      })
      .addEventListener('click', () => void this.plugin.openRoom('bookshelf'))

    const projFilterRow = index.createDiv({ cls: 'fo-nb-project-filter' })
    projFilterRow.createSpan({ text: t('notebook.projectFilter') })
    const projSel = projFilterRow.createEl('select', {
      attr: {
        'aria-label': t('notebook.projectFilter'),
        'data-fo-notebook-project-filter': '1',
      },
    })
    projSel.createEl('option', {
      text: t('notebook.projectFilterAll'),
      attr: { value: '全部' },
    })
    projSel.createEl('option', {
      text: t('notebook.projectFilterNone'),
      attr: { value: 'none' },
    })
    for (const p of projects) {
      projSel.createEl('option', { text: p.title, attr: { value: p.id } })
    }
    projSel.value = projFilter
    projSel.addEventListener('change', () => {
      this.plugin.notebookProjectFilter = projSel.value
      this.plugin.notebookSelectedId = null
      void this.renderNotebook(main)
    })

    const list = index.createDiv({ cls: 'fo-nb-item-list' })
    if (!items.length) {
      list.createDiv({
        cls: 'fo-nb-empty',
        text:
          catId === 'reading'
            ? t('notebook.emptyShelf')
            : t('notebook.listEmpty'),
      })
      if (catId === 'reading') {
        list
          .createEl('button', {
            cls: 'fo-page-text-link',
            text: t('notebook.openShelf'),
            attr: { type: 'button' },
          })
          .addEventListener('click', () => void this.plugin.openRoom('bookshelf'))
      }
    }
    for (const it of items) {
      const isCurrent =
        activeItem &&
        ((it.kind === 'shelf' &&
          activeItem.kind === 'shelf' &&
          it.book.path === activeItem.book.path) ||
          (it.kind === 'note' &&
            activeItem.kind === 'note' &&
            it.note.id === activeItem.note.id))
      const row = list.createEl('button', {
        cls:
          'fo-nb-item' +
          (it.kind === 'shelf' ? ' is-book' : ' is-note') +
          (isCurrent ? ' is-current' : ''),
        attr: {
          type: 'button',
          'data-fo-nb-item': it.key,
        },
      })
      const copy = row.createDiv({ cls: 'fo-nb-item-copy' })
      if (it.kind === 'shelf') {
        row.setAttribute('data-fo-nb-shelf', it.book.path)
        copy.createEl('strong', {
          cls: 'fo-nb-item-title',
          text: it.book.title,
          attr: { title: it.book.title },
        })
        const thoughtN = it.book.thoughtCount || 0
        const annN = it.book.annotationCount || 0
        copy.createSpan({
          cls: 'fo-nb-item-sub',
          text:
            thoughtN > 0
              ? t('notebook.shelfThoughts', {
                  thoughts: String(thoughtN),
                  n: String(annN),
                })
              : t('notebook.records', { n: String(annN) }),
        })
      } else {
        copy.createEl('strong', {
          cls: 'fo-nb-item-title',
          text: it.note.title || t('notebook.kindScratch'),
          attr: { title: it.note.title || t('notebook.kindScratch') },
        })
        copy.createSpan({
          cls: 'fo-nb-item-sub',
          text: catTitle(it.note.categoryId),
        })
        if (it.note.projectId) {
          copy.createEl('small', {
            cls: 'fo-nb-item-project',
            text: t('notebook.projectLinked', {
              name: projectTitle(it.note.projectId),
            }),
            attr: { 'data-fo-nb-project': it.note.projectId },
          })
        } else {
          copy.createEl('small', {
            cls: 'fo-nb-item-meta',
            text: t('notebook.words', { n: String(it.note.wordCount) }),
          })
        }
      }
      row.createSpan({
        cls: 'fo-nb-item-go',
        text: '↗',
        attr: { 'aria-hidden': 'true' },
      })
      row.addEventListener('click', () => {
        this.plugin.notebookSelectedKind = it.kind
        this.plugin.notebookSelectedId =
          it.kind === 'shelf' ? it.book.path : it.note.id
        void this.renderNotebook(main)
      })
    }

    // ── Right detail ──
    if (!activeItem) {
      const empty = detail.createDiv({ cls: 'fo-nb-detail-empty' })
      empty.createEl('h2', { text: t('notebook.emptyTitle') })
      empty
        .createEl('button', {
          cls: 'fo-btn fo-btn-primary',
          text: t('notebook.emptyNew'),
          attr: { type: 'button' },
        })
        .addEventListener('click', () => {
          ;(
            index.querySelector<HTMLButtonElement>('[data-fo-notebook-new]')
          )?.click()
        })
      return
    }

    if (activeItem.kind === 'shelf') {
      const book = activeItem.book
      const excerpts = loadShelfExcerpts(this.app, book.path)
      const dq = this.plugin.notebookDetailQuery.trim().toLowerCase()
      const shown = dq
        ? excerpts.filter(
            (e) =>
              e.text.toLowerCase().includes(dq) ||
              e.thought.toLowerCase().includes(dq),
          )
        : excerpts

      const head = detail.createDiv({ cls: 'fo-nb-detail-head' })
      head.createDiv({
        cls: 'fo-nb-type',
        text: catTitle('reading'),
      })
      const headRow = head.createDiv({ cls: 'fo-nb-detail-title-row' })
      headRow.createEl('h2', { cls: 'fo-nb-serif-title', text: book.title })
      const acts = headRow.createDiv({ cls: 'fo-nb-detail-acts' })
      acts
        .createEl('button', {
          cls: 'fo-nb-link-strong',
          text: t('notebook.continueReading'),
          attr: { type: 'button' },
        })
        .addEventListener('click', () => {
          void this.plugin.openBookshelfReader(book.path)
        })
      acts
        .createEl('button', {
          cls: 'fo-nb-quiet',
          text: t('notebook.writeNote'),
          attr: { type: 'button' },
        })
        .addEventListener('click', () => {
          void (async () => {
            const note = await createNotebookNote(this.app, {
              categoryId: 'reading',
              title: `${book.title} · 笔记`,
              shelfPath: book.path,
              projectId: this.plugin.getActiveProject()?.id ?? null,
            })
            if (!note) return
            this.plugin.notebookSelectedKind = 'note'
            this.plugin.notebookSelectedId = note.id
            this.plugin.notebookCategory = 'reading'
            new Notice(t('notebook.created'))
            void this.plugin.openRoom('notebook')
          })()
        })
      head.createDiv({ cls: 'fo-nb-bookmark', attr: { 'aria-hidden': 'true' } })
      head.createDiv({
        cls: 'fo-nb-detail-sub',
        text: t('notebook.records', {
          n: String(excerpts.length),
        }),
      })

      const tools = detail.createDiv({ cls: 'fo-nb-detail-tools' })
      const inSearch = tools.createEl('input', {
        attr: {
          type: 'search',
          placeholder: t('notebook.searchInItem'),
        },
      })
      ;(inSearch).value = this.plugin.notebookDetailQuery
      inSearch.addEventListener('change', () => {
        this.plugin.notebookDetailQuery = (
          inSearch
        ).value
        void this.renderNotebook(main)
      })
      tools.createSpan({
        cls: 'fo-nb-muted',
        text: t('notebook.filterSort'),
      })

      const section = detail.createDiv({ cls: 'fo-nb-section' })
      const secHead = section.createDiv({ cls: 'fo-nb-section-head' })
      secHead.createSpan({
        text: `01 ${t('notebook.sectionLens')}`,
      })
      secHead.createSpan({
        cls: 'fo-nb-muted',
        text: t('notebook.listCount', { n: String(shown.length) }),
      })

      if (!shown.length) {
        section.createDiv({
          cls: 'fo-nb-empty',
          text: t('notebook.listEmpty'),
        })
      }
      shown.forEach((ex, i) => {
        const hasThought = !!ex.thought.trim() || ex.kind === 'note'
        const card = section.createDiv({
          cls:
            'fo-nb-excerpt-card' +
            (hasThought ? ' is-shelf-thought' : ''),
          attr: {
            'data-fo-nb-excerpt': ex.id,
            ...(hasThought ? { 'data-fo-nb-shelf-thought': '1' } : {}),
          },
        })
        const ch = card.createDiv({ cls: 'fo-nb-excerpt-head' })
        ch.createSpan({
          text: `${String(i + 1).padStart(2, '0')} · ${t('notebook.excerptKicker')}`,
        })
        ch.createSpan({
          cls: 'fo-nb-muted',
          text: ex.createdAt.slice(5, 10).replace('-', '/'),
        })
        const quote = card.createEl('blockquote', {
          cls: 'fo-nb-excerpt-quote',
        })
        quote.setText(ex.text)
        card.createDiv({
          cls: 'fo-nb-thought-label',
          text: t('notebook.thoughtLabel'),
        })
        const thoughtHost = card.createDiv({
          cls: 'fo-nb-thought-host',
          attr: { 'data-fo-nb-thought-host': ex.id },
        })
        const thoughtBody = thoughtHost.createDiv({
          cls: 'fo-nb-thought-body',
          text: ex.thought || '—',
          attr: hasThought
            ? { 'data-fo-nb-thought-text': '1' }
            : undefined,
        })
        const tagRow = card.createDiv({ cls: 'fo-nb-tags' })
        if (ex.chapter) {
          tagRow.createSpan({ cls: 'fo-nb-tag', text: ex.chapter })
        }
        const tagInput = tagRow.createEl('input', {
          cls: 'fo-nb-tag-input',
          attr: {
            type: 'text',
            placeholder: t('notebook.tagsPh'),
            maxlength: '40',
          },
        })
        void tagInput
        const foot = card.createDiv({ cls: 'fo-nb-excerpt-foot' })
        const editBtn = foot.createEl('button', {
          cls: 'fo-nb-edit-thought',
          text: t('notebook.editThought'),
          attr: {
            type: 'button',
            'data-fo-nb-edit-thought': ex.id,
          },
        })
        let editing = false
        let thoughtInput: HTMLTextAreaElement | null = null
        const exitEdit = (value: string) => {
          editing = false
          card.removeClass('is-editing-thought')
          thoughtHost.empty()
          const next = value.trim()
          const bodyEl = thoughtHost.createDiv({
            cls: 'fo-nb-thought-body',
            text: next || '—',
            attr: next ? { 'data-fo-nb-thought-text': '1' } : undefined,
          })
          void bodyEl
          editBtn.setText(t('notebook.editThought'))
          editBtn.removeClass('is-saving')
        }
        const enterEdit = () => {
          if (editing) return
          editing = true
          card.addClass('is-editing-thought')
          const current =
            thoughtHost.querySelector('.fo-nb-thought-body')?.textContent ||
            ex.thought ||
            ''
          const seed = current === '—' ? '' : current
          thoughtHost.empty()
          thoughtInput = thoughtHost.createEl('textarea', {
            cls: 'fo-nb-thought-input fo-nb-thought-inline',
            attr: {
              rows: '3',
              placeholder: t('notebook.thoughtPh'),
              'aria-label': t('notebook.thoughtLabel'),
              'data-fo-nb-thought-edit': ex.id,
            },
          })
          thoughtInput.value = seed
          editBtn.setText(t('notebook.saveThought'))
          window.setTimeout(() => {
            thoughtInput?.focus()
            const len = thoughtInput?.value.length || 0
            thoughtInput?.setSelectionRange(len, len)
          }, 0)
          thoughtInput.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              exitEdit(seed)
            }
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault()
              editBtn.click()
            }
          })
        }
        editBtn.addEventListener('click', () => {
          if (!editing) {
            enterEdit()
            return
          }
          const value = thoughtInput?.value ?? ''
          editBtn.addClass('is-saving')
          void (async () => {
            const ok = await updateShelfAnnotationThought(
              this.app,
              book.path,
              ex.id,
              value,
            )
            if (!ok) {
              new Notice(t('notebook.thoughtSaveFail'))
              editBtn.removeClass('is-saving')
              return
            }
            ex.thought = value.trim()
            exitEdit(value)
            new Notice(t('notebook.thoughtSaved'))
            // Soft refresh list meta without leaving the card
            void this.renderNotebook(main)
          })()
        })
        void thoughtBody
      })
      return
    }

    // Note detail (includes synced shelf 想法)
    const note = activeItem.note
    const head = detail.createDiv({
      cls: 'fo-nb-detail-head',
      attr: note.annId
        ? {
            'data-fo-nb-shelf-synced': '1',
            'data-fo-nb-shelf-note': note.annId,
          }
        : undefined,
    })
    head.createDiv({
      cls: 'fo-nb-type',
      text: note.annId
        ? `${catTitle('reading')} · ${t('notebook.shelfNoteBadge')}`
        : catTitle(note.categoryId),
    })
    const headRow = head.createDiv({ cls: 'fo-nb-detail-title-row' })
    const titleInput = headRow.createEl('textarea', {
      cls: 'fo-nb-serif-title fo-nb-title-input',
      attr: {
        rows: '1',
        placeholder: t('notebook.titlePh'),
        maxlength: '300',
      },
    })
    ;(titleInput).value = note.title
    const acts = headRow.createDiv({ cls: 'fo-nb-detail-acts' })
    if (note.shelfPath) {
      acts
        .createEl('button', {
          cls: 'fo-nb-link-strong',
          text: t('notebook.continueReading'),
          attr: { type: 'button' },
        })
        .addEventListener('click', () => {
          void this.plugin.openBookshelfReader(note.shelfPath!)
        })
    }
    acts
      .createEl('button', {
        cls: 'fo-nb-quiet',
        text: t('notebook.deleteNote'),
        attr: { type: 'button' },
      })
      .addEventListener('click', () => {
        void (async () => {
          const ok = await confirmFo(this.app, t('notebook.deleteConfirm'))
          if (!ok) return
          await deleteNotebookNote(this.app, note)
          this.plugin.notebookSelectedId = null
          new Notice(t('notebook.deleted'))
          void this.plugin.openRoom('notebook')
        })()
      })
    head.createDiv({ cls: 'fo-nb-bookmark', attr: { 'aria-hidden': 'true' } })

    // Project linker
    const projRow = detail.createDiv({
      cls: 'fo-nb-project-linker',
      attr: { 'data-fo-notebook-project-linker': '1' },
    })
    projRow.createEl('label', { text: t('notebook.projectPick') })
    const noteProj = projRow.createEl('select', {
      attr: { 'aria-label': t('notebook.projectLabel') },
    })
    noteProj.createEl('option', {
      text: t('notebook.projectNone'),
      attr: { value: '' },
    })
    for (const p of projects) {
      noteProj.createEl('option', {
        text: p.title,
        attr: {
          value: p.id,
          selected: p.id === note.projectId ? 'true' : null,
        },
      })
    }
    noteProj.value = note.projectId || ''
    if (note.projectId) {
      projRow.createSpan({
        cls: 'fo-nb-project-pill',
        text: t('notebook.projectLinked', {
          name: projectTitle(note.projectId),
        }),
      })
    }

    if (note.excerpt) {
      const quote = detail.createEl('blockquote', {
        cls: 'fo-nb-excerpt-quote',
      })
      quote.setText(note.excerpt)
    }

    detail.createDiv({
      cls: 'fo-nb-thought-label',
      text: t('notebook.thoughtLabel'),
    })
    const bodyInput = detail.createEl('textarea', {
      cls: 'fo-nb-thought-input',
      attr: {
        placeholder: t('notebook.thoughtPh'),
        'aria-label': t('notebook.thoughtLabel'),
      },
    })
    ;(bodyInput).value = note.body

    const tagsHost = detail.createDiv({ cls: 'fo-nb-tags' })
    const renderTags = () => {
      tagsHost.empty()
      for (const tag of note.tags) {
        const chip = tagsHost.createSpan({ cls: 'fo-nb-tag', text: tag })
        chip
          .createEl('button', {
            text: '×',
            cls: 'fo-nb-tag-x',
            attr: { type: 'button' },
          })
          .addEventListener('click', () => {
            note.tags = note.tags.filter((x) => x !== tag)
            void persist()
            renderTags()
          })
      }
      const tagInput = tagsHost.createEl('input', {
        attr: {
          type: 'text',
          placeholder: t('notebook.tagsPh'),
          maxlength: '40',
        },
      })
      tagInput.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return
        e.preventDefault()
        const v = tagInput.value.trim()
        if (!v || note.tags.includes(v)) return
        note.tags = [...note.tags, v].slice(0, 12)
        tagInput.value = ''
        void persist()
        renderTags()
      })
    }
    renderTags()

    const foot = detail.createDiv({ cls: 'fo-nb-detail-foot' })
    const wordEl = foot.createSpan({
      text: t('notebook.words', { n: String(note.wordCount) }),
    })
    foot
      .createEl('button', {
        cls: 'fo-nb-quiet',
        text: t('notebook.openFile'),
        attr: { type: 'button' },
      })
      .addEventListener('click', () => {
        const f = this.app.vault.getAbstractFileByPath(note.path)
        if (f)
          void this.app.workspace
            .getLeaf(false)
            .openFile(f as import('obsidian').TFile)
      })

    let saveTimer: number | null = null
    const persist = async () => {
      note.title =
        (titleInput).value.trim() ||
        t('notebook.kindScratch')
      note.body = (bodyInput).value
      note.projectId = noteProj.value || null
      const saved = await saveNotebookNote(this.app, note)
      Object.assign(note, saved)
      wordEl.setText(t('notebook.words', { n: String(note.wordCount) }))
      const row = list.querySelector(
        `[data-fo-nb-item="note:${CSS.escape(note.id)}"]`,
      )
      const titleEl = row?.querySelector('.fo-nb-item-title')
      if (titleEl) titleEl.textContent = note.title
      let projEl = row?.querySelector('.fo-nb-item-project') as HTMLElement | null
      if (note.projectId) {
        if (!projEl && row) {
          projEl = row.createSpan({ cls: 'fo-nb-item-project' })
        }
        if (projEl) {
          projEl.textContent = t('notebook.projectLinked', {
            name: projectTitle(note.projectId),
          })
          projEl.setAttribute('data-fo-nb-project', note.projectId)
        }
      } else if (projEl) {
        projEl.remove()
      }
      const pill = detail.querySelector('.fo-nb-project-pill')
      if (note.projectId) {
        if (pill) {
          pill.textContent = t('notebook.projectLinked', {
            name: projectTitle(note.projectId),
          })
        } else {
          projRow.createSpan({
            cls: 'fo-nb-project-pill',
            text: t('notebook.projectLinked', {
              name: projectTitle(note.projectId),
            }),
          })
        }
      } else {
        pill?.remove()
      }
    }
    const schedule = () => {
      if (saveTimer) window.clearTimeout(saveTimer)
      saveTimer = window.setTimeout(() => void persist(), 450)
    }
    titleInput.addEventListener('input', schedule)
    bodyInput.addEventListener('input', schedule)
    noteProj.addEventListener('change', () => void persist())
  }

  /**
   * Render 锦囊 answers with Obsidian
   * MarkdownRenderer, fo-wiki green links, remote images via requestUrl→blob.
   */
  private renderWikiCatalogue(main: HTMLElement) {
    void this.ensureResourcesDict()
    const nodes = this.plugin.dictCatalog.nodes
    const source = this.plugin.dictCatalog.source
    const filter = this.plugin.resourceCatalogueFilter.trim().toLowerCase()
    const filtered = filter
      ? nodes.filter((n) => {
          const hay =
            `${n.title} ${n.slug} ${(n.categoryPath || []).join(' ')} ${n.summary} ${n.body}`
              .toLowerCase()
          return hay.includes(filter)
        })
      : nodes

    type TreeL2 = { id: string; label: string; nodes: WikiNode[] }
    type TreeL1 = { id: string; label: string; subs: TreeL2[]; flat: WikiNode[] }
    const buildTree = (pool: WikiNode[]): TreeL1[] => {
      const l1Map = new Map<string, TreeL1>()
      for (const n of pool) {
        const g = nodeGroupId(n)
        let l1 = l1Map.get(g)
        if (!l1) {
          l1 = { id: g, label: g, subs: [], flat: [] }
          l1Map.set(g, l1)
        }
        const path = n.categoryPath || [g]
        if (path.length >= 2) {
          const subId = `${path[0]}::${path[1]}`
          let sub = l1.subs.find((s) => s.id === subId)
          if (!sub) {
            sub = { id: subId, label: path[1], nodes: [] }
            l1.subs.push(sub)
          }
          sub.nodes.push(n)
        } else {
          l1.flat.push(n)
        }
      }
      const tree = [...l1Map.values()].sort(
        (a, b) =>
          b.flat.length +
            b.subs.reduce((n, s) => n + s.nodes.length, 0) -
            (a.flat.length + a.subs.reduce((n, s) => n + s.nodes.length, 0)) ||
          a.label.localeCompare(b.label, 'zh'),
      )
      for (const l1 of tree) {
        l1.subs.sort(
          (a, b) =>
            b.nodes.length - a.nodes.length ||
            a.label.localeCompare(b.label, 'zh'),
        )
      }
      return tree
    }

    const fullTree = buildTree(nodes)
    const tree = buildTree(filtered)
    const l1Count = (l1: TreeL1) =>
      l1.flat.length + l1.subs.reduce((n, s) => n + s.nodes.length, 0)
    const totalCats = fullTree.reduce(
      (n, l1) => n + l1.subs.length + (l1.flat.length ? 1 : 0),
      0,
    )

    const sideId = this.plugin.resourceCatalogueSideId || 'all'
    if (sideId !== 'all' && !fullTree.some((l) => l.id === sideId)) {
      this.plugin.resourceCatalogueSideId = 'all'
    }
    const activeSide = this.plugin.resourceCatalogueSideId || 'all'
    this.plugin.resourceCatalogueTab = 'dict'
    const browseKey = this.plugin.resourceCatalogueBrowseKey
    const selectedId = this.plugin.resourceCatalogueNodeId
    const selected = selectedId
      ? nodes.find((n) => n.id === selectedId) || null
      : null

    const shell = main.createDiv({
      cls: 'fo-rl fo-rl-catalogue-page is-fo-mid',
      attr: {
        'data-fo-resources': '1',
        'data-fo-catalogue': '1',
        'data-fo-catalogue-tab': 'dict',
        'data-fo-dict-source': source,
      },
    })
    shell.createDiv({ cls: 'fo-rl-paper', attr: { 'aria-hidden': 'true' } })
    const panel = shell.createDiv({ cls: 'fo-rl-catalogue' })

    // ── Header: ← back · centered title ──
    const head = panel.createDiv({ cls: 'fo-rl-catalogue-head' })
    head
      .createEl('button', {
        cls: 'fo-rl-catalogue-back fo-page-text-link',
        text: t('resources.catalogueBack'),
        attr: { type: 'button' },
      })
      .addEventListener('click', () => {
        this.plugin.resourceCatalogueOpen = false
        this.plugin.resourceCatalogueNodeId = null
        this.plugin.resourceCatalogueBrowseKey = null
        this.refreshResourcesInPlace()
      })
    head.createEl('h1', { text: t('resources.catalogueTitle') })
    head.createDiv({ cls: 'fo-rl-catalogue-head-spacer', attr: { 'aria-hidden': 'true' } })

    // ── Count + tabs ──
    const band = panel.createDiv({ cls: 'fo-rl-catalogue-band' })
    band.createEl('p', {
      cls: 'fo-rl-catalogue-stamp',
      text: t('resources.catalogueStamp', { n: String(nodes.length) }),
    })
    // Dictionary-only tab (no 教练锦囊 / 我的)
    const tabs = band.createDiv({
      cls: 'fo-rl-catalogue-tabs',
      attr: { role: 'tablist' },
    })
    tabs.createEl('button', {
      cls: 'fo-rl-catalogue-tab is-active',
      text: `${t('resources.catalogueTabDict')} ${nodes.length.toLocaleString('zh-Hans')}`,
      attr: {
        type: 'button',
        role: 'tab',
        'aria-selected': 'true',
      },
    })

    const body = panel.createDiv({ cls: 'fo-rl-catalogue-body' })

    // ── Left: 目录索引 ──
    const side = body.createDiv({
      cls: 'fo-rl-catalogue-side',
      attr: { 'aria-label': t('resources.catalogueTreeAria') },
    })
    side.createEl('h2', { text: t('resources.catalogueIndexTitle') })
    const sideList = side.createDiv({ cls: 'fo-rl-catalogue-side-list' })
    const rowAll = sideList.createEl('button', {
      cls:
        'fo-rl-catalogue-side-row' +
        (activeSide === 'all' && browseKey !== '__all__' ? ' is-active' : ''),
      attr: { type: 'button', 'data-fo-cat-side': 'all' },
    })
    rowAll.createSpan({
      cls: 'fo-rl-catalogue-side-label',
      text: t('resources.catalogueAllCats'),
    })
    rowAll.addEventListener('click', () => {
      this.plugin.resourceCatalogueSideId = 'all'
      this.plugin.resourceCatalogueBrowseKey = null
      this.plugin.resourceCatalogueNodeId = null
      this.plugin.resourceCatalogueTab = 'dict'
      this.refreshResourcesInPlace()
    })
    const rowEntries = sideList.createEl('button', {
      cls:
        'fo-rl-catalogue-side-row' +
        (browseKey === '__all__' ? ' is-active' : ''),
      attr: { type: 'button', 'data-fo-cat-side': '__all__' },
    })
    rowEntries.createSpan({
      cls: 'fo-rl-catalogue-side-label',
      text: t('resources.catalogueAllEntries'),
    })
    rowEntries.createSpan({
      cls: 'fo-rl-catalogue-side-count',
      text: nodes.length.toLocaleString('zh-Hans'),
    })
    rowEntries.addEventListener('click', () => {
      this.plugin.resourceCatalogueSideId = 'all'
      this.plugin.resourceCatalogueBrowseKey = '__all__'
      this.plugin.resourceCatalogueNodeId = null
      this.plugin.resourceCatalogueTab = 'dict'
      this.refreshResourcesInPlace()
    })
    for (const l1 of fullTree) {
      const c = l1Count(l1)
      const row = sideList.createEl('button', {
        cls:
          'fo-rl-catalogue-side-row' +
          (activeSide === l1.id ? ' is-active' : ''),
        attr: { type: 'button', 'data-fo-cat-side': l1.id },
      })
      row.createSpan({ cls: 'fo-rl-catalogue-side-label', text: l1.label })
      row.createSpan({
        cls: 'fo-rl-catalogue-side-count',
        text: c.toLocaleString('zh-Hans'),
      })
      row.addEventListener('click', () => {
        this.plugin.resourceCatalogueSideId = l1.id
        this.plugin.resourceCatalogueBrowseKey = null
        this.plugin.resourceCatalogueNodeId = null
        this.plugin.resourceCatalogueTab = 'dict'
        this.refreshResourcesInPlace()
      })
    }
    const sideFoot = side.createDiv({ cls: 'fo-rl-catalogue-side-foot' })
    sideFoot
      .createEl('button', {
        cls: 'fo-rl-catalogue-tax-btn',
        text: t('resources.catalogueTaxonomy'),
        attr: { type: 'button' },
      })
      .addEventListener('click', () => {
        void (async () => {
          new Notice(t('resources.dictSyncing'))
          await ensureDictCatalog(this.plugin, { force: true })
          new Notice(
            this.plugin.dictCatalog.source === 'mcp' ||
              this.plugin.dictCatalog.source === 'cache'
              ? t('resources.dictSynced', {
                  n: String(this.plugin.dictCatalog.nodes.length),
                })
              : this.plugin.dictCatalog.errorKind === 'unauthorized'
              ? t('resources.dictSyncUnauthorized')
              : t('resources.dictSyncFail'),
          )
          this.refreshResourcesInPlace()
        })()
      })

    // ── Right pane ──
    const mainPane = body.createDiv({ cls: 'fo-rl-catalogue-main' })

    // Search row
    const searchRow = mainPane.createDiv({ cls: 'fo-rl-catalogue-search-row' })
    const filterWrap = searchRow.createDiv({ cls: 'fo-rl-catalogue-filter' })
    const filterInput = filterWrap.createEl('input', {
      attr: {
        type: 'search',
        placeholder: t('resources.catalogueFilterPh'),
        'aria-label': t('resources.catalogueFilterPh'),
      },
    })
    ;(filterInput).value =
      this.plugin.resourceCatalogueFilter
    const applyFilter = () => {
      this.plugin.resourceCatalogueFilter = (
        filterInput
      ).value
      this.refreshResourcesInPlace()
    }
    filterInput.addEventListener('change', applyFilter)
    filterInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        applyFilter()
      }
    })
    searchRow.createSpan({
      cls: 'fo-rl-catalogue-order',
      text: t('resources.catalogueOrder'),
    })

    const openBrowse = (key: string) => {
      this.plugin.resourceCatalogueBrowseKey = key
      this.plugin.resourceCatalogueNodeId = null
      if (key.includes('::')) {
        this.plugin.resourceCatalogueSideId = key.split('::')[0] || 'all'
      } else if (key !== '__all__') {
        this.plugin.resourceCatalogueSideId = key
      }
      this.refreshResourcesInPlace()
    }
    const openNode = (id: string) => {
      this.plugin.resourceCatalogueNodeId = id
      const n = this.plugin.dictCatalog.nodes.find((x) => x.id === id)
      if (n) {
        const g = nodeGroupId(n)
        this.plugin.resourceCatalogueSideId = g
        const path = n.categoryPath || [g]
        if (path.length >= 2) {
          this.plugin.resourceCatalogueBrowseKey = `${path[0]}::${path[1]}`
        } else {
          this.plugin.resourceCatalogueBrowseKey = g
        }
      }
      this.refreshResourcesInPlace()
      void this.hydrateCatalogueNode(id)
    }

    // Reader path (wiki link / entry click)
    if (selected) {
      const reader = mainPane.createDiv({ cls: 'fo-rl-catalogue-reader' })
      const rNav = reader.createDiv({ cls: 'fo-rl-catalogue-reader-nav' })
      rNav
        .createEl('button', {
          cls: 'fo-page-text-link',
          text: browseKey
            ? t('resources.catalogueBackEntries')
            : t('resources.catalogueBackIndex'),
          attr: { type: 'button' },
        })
        .addEventListener('click', () => {
          this.plugin.resourceCatalogueNodeId = null
          this.refreshResourcesInPlace()
        })
      this.renderCatalogueReaderContent(reader, selected)
      return
    }

    // Entry list for a browsed class
    if (browseKey) {
      let listNodes: WikiNode[] = []
      let listTitle = t('resources.catalogueAllEntries')
      if (browseKey === '__all__') {
        listNodes = filtered
      } else if (browseKey.includes('::')) {
        const [g, sub] = browseKey.split('::')
        listTitle = sub || browseKey
        listNodes = filtered.filter((n) => {
          const path = n.categoryPath || []
          return path[0] === g && path[1] === sub
        })
      } else {
        listTitle = browseKey
        const l1 = tree.find((x) => x.id === browseKey)
        listNodes = l1
          ? [...l1.flat, ...l1.subs.flatMap((s) => s.nodes)]
          : filtered.filter((n) => nodeGroupId(n) === browseKey)
      }
      listNodes = [...listNodes].sort((a, b) =>
        a.title.localeCompare(b.title, 'zh'),
      )

      const listHead = mainPane.createDiv({ cls: 'fo-rl-catalogue-list-head' })
      listHead
        .createEl('button', {
          cls: 'fo-page-text-link',
          text: t('resources.catalogueBackIndex'),
          attr: { type: 'button' },
        })
        .addEventListener('click', () => {
          this.plugin.resourceCatalogueBrowseKey = null
          this.refreshResourcesInPlace()
        })
      listHead.createEl('h2', { text: listTitle })
      listHead.createSpan({
        text: t('resources.catalogueEntriesOf', {
          n: String(listNodes.length),
        }),
      })

      const stack = mainPane.createDiv({ cls: 'fo-rl-catalogue-entry-stack' })
      if (!listNodes.length) {
        stack.createEl('p', {
          cls: 'fo-rl-empty',
          text: t('resources.catalogueEmpty'),
        })
      }
      for (const n of listNodes) {
        const row = stack.createEl('button', {
          cls: 'fo-rl-catalogue-entry-row',
          attr: { type: 'button', 'data-fo-wiki-node': n.id },
        })
        row.createSpan({
          cls: `fo-rl-catalogue-ico fo-rl-catalogue-ico-${wikiLeafIconKind(n)}`,
          attr: { 'aria-hidden': 'true' },
        })
        row.createSpan({ cls: 'fo-rl-catalogue-entry-title', text: n.title })
        if (n.slug) {
          row.createSpan({ cls: 'fo-rl-catalogue-entry-slug', text: n.slug })
        }
        row.createSpan({
          cls: 'fo-rl-catalogue-entry-go',
          text: '→',
          attr: { 'aria-hidden': 'true' },
        })
        row.addEventListener('click', () => openNode(n.id))
      }
      return
    }

    // Index: 分类索引 + multi-column category cards
    const visibleTree =
      activeSide === 'all' ? tree : tree.filter((l) => l.id === activeSide)
    const visCats = visibleTree.reduce(
      (n, l1) => n + l1.subs.length + (l1.flat.length ? 1 : 0),
      0,
    )
    const visCount = visibleTree.reduce((n, l1) => n + l1Count(l1), 0)

    const summary = mainPane.createDiv({ cls: 'fo-rl-catalogue-summary' })
    summary.createSpan({
      text: t('resources.catalogueClassIndex', {
        groups: String(visibleTree.length || fullTree.length),
        cats: String(activeSide === 'all' ? totalCats : visCats),
      }),
    })
    summary.createSpan({
      text: t('resources.catalogueEntriesOf', {
        n: String(filter ? visCount : activeSide === 'all' ? nodes.length : visCount),
      }),
    })

    if (!visibleTree.length) {
      mainPane.createEl('p', {
        cls: 'fo-rl-empty',
        text: t('resources.catalogueEmpty'),
      })
      return
    }

    const grid = mainPane.createDiv({ cls: 'fo-rl-catalogue-card-grid' })
    for (const l1 of visibleTree) {
      const card = grid.createDiv({
        cls: 'fo-rl-catalogue-cat-card',
        attr: { 'data-fo-cat-card': l1.id },
      })
      const cardHead = card.createDiv({ cls: 'fo-rl-catalogue-cat-card-head' })
      cardHead.createSpan({
        cls: 'fo-rl-catalogue-cat-card-title',
        text: l1.label,
      })
      const subCount = l1.subs.length + (l1.flat.length ? 1 : 0)
      cardHead.createSpan({
        cls: 'fo-rl-catalogue-cat-card-meta',
        text: t('resources.catalogueGroupMeta', {
          cats: String(subCount),
          n: String(l1Count(l1)),
        }),
      })

      const rows = card.createDiv({ cls: 'fo-rl-catalogue-cat-rows' })
      const addCatRow = (key: string, label: string, count: number) => {
        const row = rows.createEl('button', {
          cls: 'fo-rl-catalogue-cat-row',
          attr: { type: 'button', 'data-fo-cat-row': key },
        })
        row.createSpan({ cls: 'fo-rl-catalogue-cat-row-label', text: label })
        row.createSpan({
          cls: 'fo-rl-catalogue-cat-row-count',
          text: String(count),
        })
        row.createSpan({
          cls: 'fo-rl-catalogue-cat-row-go',
          text: '→',
          attr: { 'aria-hidden': 'true' },
        })
        row.addEventListener('click', () => openBrowse(key))
      }
      for (const sub of l1.subs) addCatRow(sub.id, sub.label, sub.nodes.length)
      if (l1.flat.length) {
        addCatRow(l1.id, t('resources.catalogueAllEntries'), l1.flat.length)
      }
      if (!l1.subs.length && !l1.flat.length) {
        rows.createEl('p', {
          cls: 'fo-rl-empty',
          text: t('resources.catalogueEmpty'),
        })
      }
    }
  }

  /** Right-pane wiki article (MarkdownRenderer + meta). */
  private renderCatalogueReaderContent(
    reader: HTMLElement,
    selected: WikiNode,
  ) {
    const path = (selected.categoryPath || [nodeGroupId(selected)]).join(' › ')
    const rHead = reader.createDiv({ cls: 'fo-rl-catalogue-reader-head' })
    rHead.createEl('h2', { text: selected.title })
    rHead.createEl('p', {
      text: `${t('resources.cataloguePath')} · ${path}`,
    })
    if (selected.slug) {
      rHead.createEl('code', { text: selected.slug })
    }
    const wantFull = needsFullWikiBody(selected)
    const article = reader.createDiv({
      cls:
        'fo-rl-catalogue-article' +
        (wantFull ? ' is-hydrating' : ' is-full-body'),
    })
    if (wantFull) {
      article.createEl('p', {
        cls: 'fo-rl-catalogue-hydrating',
        text: t('resources.catalogueHydrating'),
      })
      const preview = (selected.body || selected.summary || '')
        .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
        .replace(/\[\[([^\]]+)\]\]/g, '$1')
        .trim()
      if (preview) {
        article.createEl('p', {
          cls: 'fo-rl-catalogue-preview',
          text: preview,
        })
      }
      void this.hydrateCatalogueNode(selected.id)
      return
    }
    const bodyText =
      selected.body || selected.summary || t('resources.catalogueHydrating')
    const nodeId = selected.id
    void (async () => {
      await this.renderCatalogueMarkdown(article, bodyText, nodeId)
      if (this.plugin.resourceCatalogueNodeId !== nodeId) return
      this.appendCatalogueMeta(reader, selected)
    })()
  }

  private goToWikiRef(ref: WikiRef) {
    const nodes = this.plugin.dictCatalog.nodes
    let hit =
      (ref.knowledgeId && findWikiNodeByKnowledgeId(nodes, ref.knowledgeId)) ||
      findWikiNodeBySlug(nodes, ref.slug)
    if (!hit) {
      const id = wikiNodeIdForSlug(ref.slug)
      const stub: WikiNode = {
        id,
        menuId: ref.slug.split('/')[0] || 'wiki',
        slug: ref.slug,
        title: ref.title || ref.slug,
        summary: '',
        body: '',
        bodyFull: false,
        knowledgeId: ref.knowledgeId,
        updatedAt: new Date().toISOString(),
      }
      this.plugin.dictCatalog.nodes = [...nodes, stub]
      hit = stub
    }
    if (this.plugin.data.room !== 'dict') {
      if (!licenseAllowsRoom('dict')) return
      this.plugin.data.room = 'dict'
      void this.plugin.saveSettings()
    }
    this.plugin.resourceCatalogueOpen = true
    this.plugin.resourceCatalogueTab = 'dict'
    this.plugin.resourceCatalogueNodeId = hit.id
    const g = nodeGroupId(hit)
    this.plugin.resourceCatalogueSideId = g
    const path = hit.categoryPath || [g]
    this.plugin.resourceCatalogueBrowseKey =
      path.length >= 2 ? `${path[0]}::${path[1]}` : g
    this.refreshResourcesInPlace()
    void this.hydrateCatalogueNode(hit.id)
  }

  private appendCatalogueMeta(reader: HTMLElement, node: WikiNode) {
    const backlinks = node.linkedFrom || []
    const sources = node.sources || []
    if (!backlinks.length && !sources.length) return

    const foot = reader.createDiv({ cls: 'fo-rl-catalogue-meta' })
    if (backlinks.length) {
      const row = foot.createDiv({ cls: 'fo-rl-catalogue-meta-row' })
      row.createSpan({
        cls: 'fo-rl-catalogue-meta-label',
        text: t('resources.catalogueBacklinks'),
      })
      const list = row.createDiv({ cls: 'fo-rl-catalogue-meta-links' })
      for (const ref of backlinks) {
        const a = list.createEl('button', {
          cls: 'fo-wiki-link',
          text: ref.title || ref.slug,
          attr: { type: 'button', title: ref.slug },
        })
        a.addEventListener('click', () => this.goToWikiRef(ref))
      }
    }
    if (sources.length) {
      const row = foot.createDiv({ cls: 'fo-rl-catalogue-meta-row' })
      row.createSpan({
        cls: 'fo-rl-catalogue-meta-label',
        text: t('resources.catalogueSources'),
      })
      const list = row.createDiv({ cls: 'fo-rl-catalogue-meta-links is-stack' })
      for (const ref of sources) {
        const a = list.createEl('button', {
          cls: 'fo-wiki-link',
          text: ref.title || ref.slug,
          attr: { type: 'button', title: ref.knowledgeId || ref.slug },
        })
        a.addEventListener('click', () => this.goToWikiRef(ref))
      }
    }
  }

  private async hydrateCatalogueNode(nodeId: string) {
    const node = this.plugin.dictCatalog.nodes.find((n) => n.id === nodeId)
    if (!node) return
    const isWikiOrDoc =
      node.id.startsWith('mcp:wiki:') ||
      node.id.startsWith('mcp:doc:') ||
      !!node.slug
    // Always run hydrate for wiki/docs: local pages/<slug>.json first, MCP only if missing.
    if (!isWikiOrDoc && !needsFullWikiBody(node)) return
    const entry = {
      id: node.id,
      title: node.title,
      en: node.slug,
      category: nodeGroupId(node),
      tags: [] as string[],
      scene: nodeGroupId(node),
      body: node.body || node.summary,
    }
    const beforeBody = node.body || ''
    const beforeFull = !!node.bodyFull
    const next = await hydrateDictEntry(this.plugin, entry)
    const refreshed = this.plugin.dictCatalog.nodes.find((n) => n.id === nodeId)
    const bodyChanged =
      !!refreshed?.body &&
      (refreshed.body !== beforeBody || !!refreshed.bodyFull !== beforeFull)
    if (
      this.plugin.resourceCatalogueOpen &&
      this.plugin.resourceCatalogueNodeId === nodeId &&
      refreshed?.bodyFull &&
      next.body &&
      bodyChanged
    ) {
      this.refreshResourcesInPlace()
    }
  }

  /** Catalogue article — same pipeline as drawer cards. */
  private async renderCatalogueMarkdown(
    article: HTMLElement,
    bodyText: string,
    nodeId: string,
  ): Promise<void> {
    await this.renderDictMarkdown(article, bodyText, {
      stillValid: () => this.plugin.resourceCatalogueNodeId === nodeId,
    })
  }

  /** Post-process rendered MD: green wiki links + remote image blobs. */
  private async renderDictMarkdown(
    host: HTMLElement,
    bodyText: string,
    opts?: { stillValid?: () => boolean },
  ): Promise<void> {
    const md = prepareCatalogueMarkdown(bodyText)
    host.empty()
    host.addClass('markdown-rendered')
    host.addClass('fo-rl-md-body')
    host.setAttribute('data-fo-md-engine', 'obsidian-MarkdownRenderer')
    await MarkdownRenderer.render(
      this.app,
      md,
      host,
      `${FOLDERS.dictCache}/wiki-article.md`,
      this,
    )
    if (opts?.stillValid && !opts.stillValid()) return
    this.enhanceCatalogueMarkdownDom(host)
  }

  /** Post-process rendered MD: green wiki links + remote image blobs. */
  private enhanceCatalogueMarkdownDom(article: HTMLElement) {
    for (const a of [
      ...article.querySelectorAll('a'),
    ] as HTMLAnchorElement[]) {
      const href = a.getAttribute('href') || ''
      let slug = ''
      if (href.startsWith('fo-wiki://')) {
        slug = decodeURIComponent(href.slice('fo-wiki://'.length))
      } else if (href.startsWith('fo-wiki:')) {
        slug = decodeURIComponent(href.slice('fo-wiki:'.length))
      }
      if (!slug) continue
      const label = (a.textContent || slug.split('/').pop() || slug).trim()
      const btn = createEl('button')
      btn.type = 'button'
      btn.className = 'fo-wiki-link'
      btn.textContent = label
      btn.title = slug
      btn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        this.goToWikiRef({ slug, title: label, kind: 'wiki' })
      })
      a.replaceWith(btn)
    }

    for (const img of [
      ...article.querySelectorAll('img'),
    ] as HTMLImageElement[]) {
      const src =
        img.getAttribute('data-fo-wiki-src') ||
        img.getAttribute('src') ||
        ''
      if (!/^https?:\/\//i.test(src)) continue
      img.classList.add('fo-wiki-md-img', 'is-loading')
      img.setAttribute('data-fo-wiki-src', src)
      img.setAttribute('referrerpolicy', 'no-referrer')
      img.removeAttribute('src')
      void this.hydrateCatalogueRemoteImage(img, src)
    }
  }

  private async hydrateCatalogueRemoteImage(
    img: HTMLImageElement,
    url: string,
  ) {
    try {
      const res = await requestUrl({ url })
      const mime =
        (res.headers?.['content-type'] || res.headers?.['Content-Type'] || '')
          .split(';')[0]
          ?.trim() || guessImageMime(url)
      const blob = new Blob([res.arrayBuffer], { type: mime })
      const obj = URL.createObjectURL(blob)
      const prev = img.src
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve()
        img.onerror = () => reject(new Error('blob decode failed'))
        img.src = obj
      })
      img.classList.remove('is-loading', 'is-fallback')
      img.classList.add('is-loaded')
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev)
    } catch {
      img.src = url
      img.classList.remove('is-loading')
      img.classList.add('is-fallback')
      img.setAttribute('title', '图片加载失败（源站可能限制外链）')
    }
  }

  /**
   * 词典抽屉：分类抽屉、词卡、资料目录。锦囊是另一页。
   */
  private renderDict(main: HTMLElement) {
    void this.ensureResourcesDict()

    if (this.plugin.resourceCatalogueOpen) {
      this.renderWikiCatalogue(main)
      return
    }

    const q = this.plugin.resourceQuery
    const cat = this.plugin.resourceCategory
    const dictMenus = activeDictMenus(this.plugin)
    const dictAll = activeDictEntries(this.plugin)
    const wikiNodes = activeDictNodes(this.plugin, this.plugin.resourceDictGroup)
    const dictSource = this.plugin.dictCatalog.source
    const localResults = filterEntries(dictAll, q, cat)
    const remoteHits =
      q.trim() &&
      this.plugin.resourceMcpHits &&
      this.plugin.resourceMcpHitsQuery === q.trim()
        ? this.plugin.resourceMcpHits
        : null
    const results = (() => {
      if (!remoteHits?.length) return localResults
      const byId = new Map(localResults.map((e) => [e.id, e]))
      for (const e of remoteHits) {
        if (cat !== '全部' && e.category !== cat && e.scene !== cat) continue
        byId.set(e.id, e)
      }
      return [...byId.values()]
    })()
    if (q.trim() && (dictSource === 'mcp' || dictSource === 'cache')) {
      void this.refreshMcpDictSearch(q.trim())
    }
    const selected =
      results.find((e) => e.id === this.plugin.resourceSelectedId) ??
      results[0] ??
      dictAll[0] ??
      DICT_ENTRIES[0]
    this.plugin.resourceSelectedId = selected.id

    const shell = main.createDiv({
      cls: 'fo-rl',
      attr: {
        'data-fo-dict': '1',
        'data-fo-resources': '1',
        'data-fo-dict-source': dictSource,
      },
    })
    shell.createDiv({ cls: 'fo-rl-paper', attr: { 'aria-hidden': 'true' } })

    const { body } = openPage(shell, {
      room: 'dict',
      eyebrow: t('resources.dictEyebrow'),
      title: t('rooms.dict'),
      lede: t('resources.dictLede'),
      stats: [
        {
          value: String(dictAll.length),
          label: t('resources.statDict'),
        },
      ],
    })

    // ── 02 词典抽屉 = 一息 usage: tabs · 3-col category drawers · 抽取词卡 · 查看本类 ──
    // Taxonomy: concept category_path subcats (not wiki-type 概念/实体/文献摘要 roots).
    const DRAWER_PREVIEW = 16 // 一息-like 3 cols × rows
    const NATIVE_SLOTS = 8
    const dictGroup = this.plugin.resourceDictGroup
    const allWikiNodes = activeDictNodes(this.plugin, '全部')
    const useConceptCats =
      (dictSource === 'mcp' || dictSource === 'cache') &&
      (hasConceptSubcatTaxonomy(allWikiNodes) || dictMenus.length > 0)

    type DrawerFacet = {
      id: string
      label: string
      groupId: string
      count: number
      kind: 'cat'
    }
    const entryCountForMenu = (menuId: string) => {
      const menu = dictMenus.find((m) => m.id === menuId)
      if (menu) return menuEntryCount(menu, allWikiNodes)
      return nodesForDictFacet(allWikiNodes, menuId).length
    }

    const allFacets: DrawerFacet[] = (
      useConceptCats
        ? buildConceptDrawerFacets(allWikiNodes, dictMenus, '全部').map(
            (f) => ({ ...f, kind: 'cat' as const }),
          )
        : DICT_CATEGORIES.map((cat) => ({
            id: cat,
            label: cat,
            groupId: cat,
            count: dictAll.filter((e) => e.category === cat).length,
            kind: 'cat' as const,
          }))
    ).filter((f) => f.count > 0)

    const countInMenu = (menuId: string) => {
      if (menuId === '全部') {
        if (useConceptCats) {
          const summed = dictMenus.reduce(
            (n, m) => n + menuEntryCount(m, allWikiNodes),
            0,
          )
          // Prefer wiki directory total when cache is still catching up (uncapped)
          const dirConcept = this.plugin.dictCatalog.directoryTotals?.concept
          if (typeof dirConcept === 'number' && dirConcept > summed) {
            return dirConcept
          }
          return summed
        }
        return allFacets.reduce((n, f) => n + f.count, 0)
      }
      return entryCountForMenu(menuId)
    }

    // 全部 → L1 drawers; tab G → L2 under G (一息 group→category)
    const facets: DrawerFacet[] = useConceptCats
      ? buildConceptDrawerFacets(allWikiNodes, dictMenus, dictGroup).map(
          (f) => ({ ...f, kind: 'cat' as const }),
        )
      : dictGroup === '全部'
        ? allFacets
        : allFacets.filter((f) => f.groupId === dictGroup || f.id === dictGroup)

    const dictOpened = openSection(body, {
      no: '01',
      title: t('resources.sectionDict'),
      id: 'fo-rl-dict-title',
      withActions: true,
    })
    dictOpened.section.addClass('fo-rl-dict-section')
    dictOpened.section.addClass('fo-rl-drawers-section')
    const dictActs = dictOpened.actions!

    // Header links (一息: 今日荐词 ↗ · 资料目录 ↗)
    dictActs
      .createEl('button', {
        cls: 'fo-page-text-link fo-rl-text-link',
        text: `${t('resources.todayWord')} ↗`,
        attr: {
          type: 'button',
          'data-fo-dict-today': '1',
          title: t('resources.todayWord'),
        },
      })
      .addEventListener('click', () => {
        const pool = dictAll.length ? dictAll : DICT_ENTRIES
        const pick = pool[Math.floor(Math.random() * pool.length)]
        this.plugin.resourceSelectedId = pick.id
        this.plugin.resourceDictCardHidden = false
        this.refreshResourcesInPlace()
      })
    const syncTreeBtn = dictActs.createEl('button', {
      cls: 'fo-page-text-link fo-rl-text-link',
      text: this.plugin.dictTreeSyncPromise
        ? t('resources.dictTreeSyncing')
        : t('resources.dictTreeSync'),
      attr: {
        type: 'button',
        'data-fo-dict-sync-tree': '1',
        title: t('resources.dictTreeSyncHint'),
      },
    })
    syncTreeBtn.disabled = !!this.plugin.dictTreeSyncPromise
    syncTreeBtn.addEventListener('click', () => {
      if (this.plugin.dictTreeSyncPromise) return
      syncTreeBtn.disabled = true
      syncTreeBtn.textContent = t('resources.dictTreeSyncing')
      const job = syncDictKeywordTree(this.plugin, {
        onProgress: (p) => {
          if (!p.total) return
          syncTreeBtn.textContent = t('resources.dictTreeSyncProgress', {
            done: String(p.done),
            total: String(p.total),
          })
        },
      })
      this.plugin.dictTreeSyncPromise = job
      void job
        .then((cat) => {
          new Notice(
            t('resources.dictTreeSynced', { n: String(cat.nodes.length) }),
          )
        })
        .catch((e) => {
          const err = e instanceof Error ? e.message : String(e)
          new Notice(t('resources.dictTreeSyncFail', { err }))
        })
        .finally(() => {
          if (this.plugin.dictTreeSyncPromise === job) {
            this.plugin.dictTreeSyncPromise = null
          }
          if (this.plugin.data.room === 'dict') this.refreshResourcesInPlace()
        })
    })
    dictActs
      .createEl('button', {
        cls: 'fo-page-text-link fo-rl-text-link fo-rl-catalogue-link',
        text: `${t('resources.dictCatalogue')} ↗`,
        attr: {
          type: 'button',
          'data-fo-dict-catalogue': '1',
          title: t('resources.dictCatalogue'),
        },
      })
      .addEventListener('click', () => {
        void (async () => {
          if (
            !this.plugin.dictCatalog.nodes.length ||
            this.plugin.dictCatalog.source === 'static'
          ) {
            new Notice(t('resources.dictSyncing'))
            await ensureDictCatalog(this.plugin, { force: true })
          }
          this.plugin.resourceCatalogueOpen = true
          this.plugin.resourceCatalogueTab = 'dict'
          this.plugin.resourceCatalogueNodeId = null
          this.plugin.resourceCatalogueBrowseKey = null
          this.plugin.resourceCatalogueSideId = 'all'
          this.refreshResourcesInPlace()
        })()
      })

    const dictSec = dictOpened.body
    const groupIndex = dictSec.createDiv({
      cls: 'fo-rl-group-index',
      attr: {
        'aria-label': t('resources.catsAria'),
        'data-fo-dict-tabs': '1',
      },
    })
    const mkMenu = (menuId: string, label: string, showCount: boolean) => {
      const btn = groupIndex.createEl('button', {
        cls: 'fo-rl-group-tab',
        attr: {
          type: 'button',
          'aria-pressed': String(dictGroup === menuId),
          'data-fo-wiki-menu': menuId,
        },
      })
      btn.createSpan({ text: label })
      if (showCount) {
        btn.createEl('small', { text: String(countInMenu(menuId)) })
      }
      btn.addEventListener('click', () => {
        this.plugin.resourceDictGroup = menuId
        this.plugin.resourceCategory = menuId
        this.plugin.resourceDictCardHidden = true
        this.plugin.resourceDrawersExpanded = false
        this.plugin.resourceDictSearchPage = 1
        this.refreshResourcesInPlace()
      })
    }
    mkMenu('全部', t('resources.catAll'), false)
    if (useConceptCats) {
      for (const m of dictMenus) mkMenu(m.id, m.title, true)
    } else {
      for (const cat of DICT_CATEGORIES) mkMenu(cat, cat, true)
    }

    const drawerGrid = dictSec.createDiv({
      cls: 'fo-rl-drawer-grid',
      attr: {
        'aria-label': t('resources.catsAria'),
        'data-fo-drawer-grid': '1',
      },
    })
    const shown = this.plugin.resourceDrawersExpanded
      ? facets
      : facets.slice(0, DRAWER_PREVIEW)

    shown.forEach((facet, position) => {
      const drawer = drawerGrid.createEl('button', {
        cls: 'fo-rl-drawer',
        attr: {
          type: 'button',
          'data-fo-drawer': facet.id,
          'data-fo-drawer-group': facet.groupId,
          'aria-label': `${facet.label} · ${facet.count}`,
        },
      })
      drawer.createSpan({
        cls: 'fo-rl-drawer-index',
        text: String(position + 1).padStart(2, '0'),
      })
      drawer.createSpan({ cls: 'fo-rl-drawer-label', text: facet.label })
      drawer.createSpan({
        cls: 'fo-rl-drawer-count',
        text: String(facet.count),
      })
      drawer.createSpan({
        cls: 'fo-rl-drawer-handle',
        attr: { 'aria-hidden': 'true' },
      })
      const peek = drawer.createSpan({
        cls: 'fo-rl-drawer-peek',
        text: t('resources.drawerPeek'),
        attr: { 'aria-hidden': 'true' },
      })
      peek.createSpan({ text: ' ↗' })
      drawer.addEventListener('click', () => {
        // 一息用法: 抽取该类词条 → 词卡；§03 同步筛到本类便于浏览
        const poolNodes = nodesForDictFacet(
          allWikiNodes,
          facet.id,
          facet.groupId,
        )
        const pool =
          poolNodes.length > 0
            ? poolNodes.map(
                (n) =>
                  dictAll.find((e) => e.id === n.id) || {
                    id: n.id,
                    title: n.title,
                    en: n.slug,
                    category: facet.id,
                    tags: [],
                    scene: facet.groupId,
                    body: n.body || n.summary,
                  },
              )
            : dictAll.filter(
                (e) =>
                  e.category === facet.id ||
                  e.scene === facet.id ||
                  e.category === facet.label ||
                  e.category.startsWith(`${facet.id}::`),
              )
        if (!pool.length) {
          new Notice(t('resources.drawerEmpty'))
          return
        }
        const pick = pool[Math.floor(Math.random() * pool.length)]
        this.plugin.resourceQuery = ''
        this.plugin.resourceMcpHits = null
        this.plugin.resourceMcpHitsQuery = ''
        // Keep L1 tab when drawing an L2 drawer
        this.plugin.resourceDictGroup = facet.groupId || facet.id
        this.plugin.resourceCategory = facet.id
        this.plugin.resourceSelectedId = pick.id
        this.plugin.resourceDictCardHidden = false
        this.plugin.resourceDictSearchPage = 1
        void this.hydrateSelectedDict()
        this.refreshResourcesInPlace()
      })
    })

    // Native empty slots when viewing 全部 and few facets (一息)
    if (dictGroup === '全部') {
      const nativeN = Math.max(0, NATIVE_SLOTS - facets.length)
      for (let i = 0; i < nativeN; i++) {
        const native = drawerGrid.createSpan({
          cls: 'fo-rl-drawer is-native',
          attr: { 'aria-hidden': 'true', 'data-fo-drawer-native': '1' },
        })
        native.createSpan({ cls: 'fo-rl-drawer-label' })
        native.createSpan({ cls: 'fo-rl-drawer-handle' })
      }
    }

    const drawerMore = dictSec.createDiv({ cls: 'fo-rl-drawer-more' })
    if (!facets.length) {
      drawerMore.createDiv({
        cls: 'fo-rl-empty',
        text: t('resources.drawerNone'),
      })
    } else if (facets.length > DRAWER_PREVIEW) {
      const rest = facets.length - DRAWER_PREVIEW
      drawerMore
        .createEl('button', {
          cls: 'fo-page-text-link fo-rl-text-link',
          text: this.plugin.resourceDrawersExpanded
            ? t('resources.drawerCollapse')
            : t('resources.drawerExpand', { n: String(rest) }),
          attr: {
            type: 'button',
            'aria-expanded': String(this.plugin.resourceDrawersExpanded),
            'data-fo-drawer-more': '1',
          },
        })
        .addEventListener('click', () => {
          this.plugin.resourceDrawersExpanded =
            !this.plugin.resourceDrawersExpanded
          this.refreshResourcesInPlace()
        })
    }

    // Word / wiki detail card
    const showCard = !this.plugin.resourceDictCardHidden
    const cardNode =
      allWikiNodes.find((n) => n.id === this.plugin.resourceSelectedId) ||
      wikiNodes.find((n) => n.id === this.plugin.resourceSelectedId) ||
      null
    const cardEntry =
      dictAll.find((e) => e.id === this.plugin.resourceSelectedId) ??
      results.find((e) => e.id === this.plugin.resourceSelectedId) ??
      selected
    if (showCard && (cardNode || cardEntry)) {
      const title = cardNode?.title || cardEntry.title
      const body = cardNode?.body || cardEntry.body
      const menuLabel =
        dictMenus.find((m) => m.id === (cardNode?.menuId || cardEntry.scene))
          ?.title ||
        cardEntry.category ||
        ''
      const card = dictSec.createEl('article', {
        cls: 'fo-rl-word-card fo-rl-wiki-detail',
        attr: {
          'data-fo-dict-card': '1',
          'data-fo-wiki-detail': cardNode ? '1' : '0',
          'aria-live': 'polite',
        },
      })
      const head = card.createDiv({ cls: 'fo-rl-word-card-head' })
      const kicker = head.createSpan({ cls: 'fo-rl-card-kicker' })
      kicker.appendText(t('resources.dictKicker'))
      kicker.createEl('i', { text: '/' })
      kicker.appendText(menuLabel)
      head
        .createEl('button', {
          cls: 'fo-rl-card-close',
          text: '×',
          attr: {
            type: 'button',
            'aria-label': t('resources.closeCard'),
          },
        })
        .addEventListener('click', () => {
          this.plugin.resourceDictCardHidden = true
          this.refreshResourcesInPlace()
        })
      const copy = card.createDiv({ cls: 'fo-rl-drawn-copy' })
      copy.createEl('h3', { text: title })
      if (cardNode?.slug) {
        copy.createSpan({ cls: 'fo-rl-word-en', text: cardNode.slug })
      } else if (cardEntry.en) {
        copy.createSpan({ cls: 'fo-rl-word-en', text: cardEntry.en })
      }
      const tagHost = copy.createDiv({ cls: 'fo-rl-word-tags' })
      if (cardNode) tagHost.createSpan({ text: t('resources.wikiCached') })
      tagHost.createSpan({ text: `${t('resources.scene')} · ${menuLabel}` })
      const bodyHost = copy.createDiv({
        cls: 'fo-rl-word-body',
        attr: {
          'data-fo-dict-md': '1',
          'data-fo-dict-card-body': cardNode?.id || cardEntry.id,
        },
      })
      const cardId = cardNode?.id || cardEntry.id
      // Prefer hydrated / local pages/*.json body when available
      void this.renderDictMarkdown(bodyHost, body || '', {
        stillValid: () =>
          this.plugin.resourceSelectedId === cardId &&
          !this.plugin.resourceDictCardHidden,
      })
      void this.hydrateSelectedDict()
      const cardActs = card.createDiv({ cls: 'fo-rl-drawn-actions' })
      cardActs
        .createEl('button', {
          cls: 'fo-page-text-link',
          text: t('resources.redraw'),
          attr: { type: 'button' },
        })
        .addEventListener('click', () => {
          const mid = cardNode?.menuId || cardEntry.category
          const pool = dictAll.filter(
            (e) => e.category === mid || e.scene === mid,
          )
          const pick = (pool.length ? pool : dictAll)[
            Math.floor(Math.random() * (pool.length ? pool.length : dictAll.length))
          ]
          this.plugin.resourceSelectedId = pick.id
          this.plugin.resourceDictCardHidden = false
          void this.hydrateSelectedDict()
          this.refreshResourcesInPlace()
        })
      cardActs
        .createEl('button', {
          cls: 'fo-page-text-link fo-rl-browse-drawer',
          text: t('resources.browseCat'),
          attr: { type: 'button' },
        })
        .addEventListener('click', () => {
          const mid = cardNode?.menuId || cardEntry.category
          this.plugin.resourceQuery = ''
          this.plugin.resourceMcpHits = null
          this.plugin.resourceMcpHitsQuery = ''
          this.plugin.resourceCategory = mid
          this.plugin.resourceDictGroup = mid
          this.plugin.resourceDictCardHidden = true
          this.plugin.resourceDictSearchPage = 1
          this.refreshResourcesInPlace()
        })
    }

    // ── 03 在词典里寻找 (search + result list stack) ──
    const searchOpened = openSection(body, {
      no: '02',
      title: t('resources.sectionSearch'),
      id: 'fo-rl-search-title',
      withActions: true,
    })
    searchOpened.section.addClass('fo-rl-search-section')
    searchOpened.section.setAttr('data-fo-dict-search', '1')
    searchOpened.actions!
      .createEl('button', {
        cls: 'fo-page-text-link',
        text: t('resources.clearSearch'),
        attr: { type: 'button' },
      })
      .addEventListener('click', () => {
        this.plugin.resourceQuery = ''
        this.plugin.resourceMcpHits = null
        this.plugin.resourceMcpHitsQuery = ''
        this.plugin.resourceCategory = '全部'
        this.plugin.resourceDictGroup = '全部'
        this.plugin.resourceDictSearchPage = 1
        this.refreshResourcesInPlace()
      })

    const searchSec = searchOpened.body
    const searchForm = searchSec.createEl('form', {
      cls: 'fo-rl-search-form',
      attr: { role: 'search' },
    })
    const searchInput = searchForm.createEl('input', {
      attr: {
        type: 'search',
        placeholder: t('resources.searchPh'),
        'aria-label': t('resources.searchAria'),
        autocomplete: 'off',
      },
    })
    ;(searchInput).value = q
    const submitBtn = searchForm.createEl('button', {
      cls: 'fo-rl-search-submit',
      text: t('resources.searchBtn'),
      attr: { type: 'submit' },
    })
    void submitBtn
    searchForm.addEventListener('submit', (ev) => {
      ev.preventDefault()
      this.plugin.resourceQuery = (searchInput).value
      this.plugin.resourceDictSearchPage = 1
      this.refreshResourcesInPlace()
    })
    searchInput.addEventListener('change', () => {
      this.plugin.resourceQuery = (searchInput).value
    })

    const filters = searchSec.createDiv({ cls: 'fo-rl-search-filters' })
    filters.createEl('label', { text: t('resources.catsAria') })
    const catSelect = filters.createEl('select', {
      attr: { 'aria-label': t('resources.catsAria') },
    })
    const optAll = catSelect.createEl('option', {
      text: t('resources.catAll'),
      attr: { value: '全部' },
    })
    void optAll
    for (const m of dictMenus) {
      catSelect.createEl('option', { text: m.title, attr: { value: m.id } })
    }
    catSelect.value = cat
    catSelect.addEventListener('change', () => {
      const v = catSelect.value
      this.plugin.resourceCategory = v
      this.plugin.resourceDictGroup = v
      this.plugin.resourceDictSearchPage = 1
      this.refreshResourcesInPlace()
    })

    const SEARCH_PAGE_SIZE = 10
    const totalHits = results.length
    const totalPages = Math.max(1, Math.ceil(totalHits / SEARCH_PAGE_SIZE) || 1)
    let page = Math.floor(this.plugin.resourceDictSearchPage) || 1
    if (page < 1) page = 1
    if (page > totalPages) page = totalPages
    this.plugin.resourceDictSearchPage = page
    const pageStart = (page - 1) * SEARCH_PAGE_SIZE
    const pageResults = results.slice(pageStart, pageStart + SEARCH_PAGE_SIZE)

    filters.createSpan({
      cls: 'fo-rl-search-status',
      text: t('resources.resultCount', { n: String(totalHits) }),
    })

    if (!q.trim() && cat === '全部') {
      searchSec.createEl('p', {
        cls: 'fo-rl-search-hint',
        text:
          dictSource === 'mcp' || dictSource === 'cache'
            ? t('resources.searchHintMcp')
            : t('resources.searchHint'),
      })
    }

    const stack = searchSec.createDiv({
      cls: 'fo-rl-result-stack',
      attr: { 'aria-label': t('resources.entriesAria') },
    })
    if (!pageResults.length) {
      stack.createEl('p', { cls: 'fo-rl-empty', text: t('resources.noMatch') })
    }
    for (const e of pageResults) {
      const row = stack.createDiv({
        cls:
          'fo-rl-result-row' +
          (e.id === this.plugin.resourceSelectedId ? ' is-current' : ''),
        attr: { 'data-fo-result-id': e.id },
      })
      const heading = row.createDiv({ cls: 'fo-rl-result-heading' })
      const titleBtn = heading.createEl('button', {
        cls: 'fo-page-text-link fo-rl-result-title',
        text: e.title,
        attr: { type: 'button' },
      })
      heading.createSpan({ text: e.en })
      const resultBody = row.createDiv({
        cls: 'fo-rl-result-body',
        attr: { 'data-fo-dict-md': '1' },
      })
      // List preview: render MD (trim long bodies so 10/page stays light)
      const preview =
        e.body.length > 900 ? `${e.body.slice(0, 900).trimEnd()}\n\n…` : e.body
      void this.renderDictMarkdown(resultBody, preview, {
        stillValid: () => resultBody.isConnected,
      })
      const tags = row.createDiv({ cls: 'fo-rl-word-tags' })
      tags.createSpan({ text: e.category })
      for (const tag of e.tags) tags.createSpan({ text: tag })
      if (e.symptom) tags.createSpan({ text: e.symptom })
      const openEntry = () => {
        this.plugin.resourceSelectedId = e.id
        this.plugin.resourceDictCardHidden = false
        void this.hydrateSelectedDict()
        this.refreshResourcesInPlace()
      }
      titleBtn.addEventListener('click', openEntry)
      row.addEventListener('click', (ev) => {
        if ((ev.target as HTMLElement).closest('button')) return
        openEntry()
      })
    }

    if (totalHits > 0) {
      const pager = searchSec.createDiv({
        cls: 'fo-rl-search-pager',
        attr: { role: 'navigation', 'aria-label': t('resources.searchPagerAria') },
      })
      const prevBtn = pager.createEl('button', {
        cls: 'fo-rl-search-pager-btn',
        text: t('resources.searchPrev'),
        attr: { type: 'button' },
      })
      if (page <= 1) prevBtn.setAttr('disabled', 'true')
      pager.createSpan({
        cls: 'fo-rl-search-pager-status',
        text: t('resources.searchPageOf', {
          page: String(page),
          pages: String(totalPages),
          size: String(SEARCH_PAGE_SIZE),
        }),
      })
      const nextBtn = pager.createEl('button', {
        cls: 'fo-rl-search-pager-btn',
        text: t('resources.searchNext'),
        attr: { type: 'button' },
      })
      if (page >= totalPages) nextBtn.setAttr('disabled', 'true')
      prevBtn.addEventListener('click', () => {
        if (this.plugin.resourceDictSearchPage <= 1) return
        this.plugin.resourceDictSearchPage -= 1
        this.refreshResourcesInPlace()
        this.contentEl
          .querySelector('[data-fo-dict-search]')
          ?.scrollIntoView({ block: 'nearest' })
      })
      nextBtn.addEventListener('click', () => {
        if (this.plugin.resourceDictSearchPage >= totalPages) return
        this.plugin.resourceDictSearchPage += 1
        this.refreshResourcesInPlace()
        this.contentEl
          .querySelector('[data-fo-dict-search]')
          ?.scrollIntoView({ block: 'nearest' })
      })
    }

    body.createDiv({ cls: 'fo-pool-footnote' }).createDiv({
      cls: 'fo-pool-footnote-box',
      text:
        dictSource === 'mcp' || dictSource === 'cache'
          ? t('resources.footnoteMcp')
          : t('resources.footnote'),
    })
  }

  private renderResources(main: HTMLElement) {
    // Prefer DiveBuddy MCP Q&A cache for 随波 spines; coach tips as fallback.
    void this.ensureSuiboShelf()
    const suiboItems = this.plugin.suiboQa.items
    const useSuibo = suiboItems.length > 0
    const tipPool = useSuibo
      ? suiboItems
      : JINNANG_TIPS.map((tip) => ({
          id: tip.id,
          spine: tip.title,
          question: tip.title,
          answer: tip.body,
          source: tip.tone,
        }))
    const drawn: SuiboQaItem | null = this.plugin.resourceDrawnId
      ? tipPool.find((t) => t.id === this.plugin.resourceDrawnId) ?? null
      : null

    const shell = main.createDiv({
      cls: 'fo-rl',
      attr: {
        'data-fo-resources': '1',
        'data-fo-suibo': useSuibo ? 'qa' : 'tips',
      },
    })
    shell.createDiv({ cls: 'fo-rl-paper', attr: { 'aria-hidden': 'true' } })

    const { body, actions } = openPage(shell, {
      room: 'resources',
      eyebrow: t('resources.eyebrow'),
      title: t('rooms.resources'),
      lede: t('resources.lede'),
      stats: [
        {
          value: String(tipPool.length),
          label: t('resources.statTips'),
        },
      ],
      withActions: true,
    })

    if (actions) {
      actions
        .createEl('button', {
          cls: 'fo-btn fo-btn-primary',
          text: t('resources.drawWave'),
          attr: { type: 'button', 'data-fo-suibo': '1' },
        })
        .addEventListener('click', () => {
          if (useSuibo) {
            const tip = drawSuiboQa(
              tipPool,
              this.plugin.resourceDrawnId ?? undefined,
            )
            if (!tip) return
            this.plugin.resourceDrawnId = tip.id
            new Notice(`${t('resources.qaTag')} · ${tip.spine}`)
            void this.hydrateDrawnSuibo()
          } else {
            const tip = drawJinnang(this.plugin.resourceDrawnId ?? undefined)
            this.plugin.resourceDrawnId = tip.id
            new Notice(`${tip.tone} · ${tip.title}`)
          }
          this.refreshResourcesInPlace()
        })
    }

    // ── 01 锦囊随波 (MCP Q&A spines · answer strip below) ──
    const shelfOpened = openSection(body, {
      no: '01',
      title: t('resources.sectionTips'),
      id: 'fo-rl-shelf-title',
      withActions: true,
    })
    shelfOpened.section.addClass('fo-rl-shelf-section')
    const shelfActs = shelfOpened.actions!
    shelfActs
      .createEl('button', {
        cls: 'fo-page-text-link fo-rl-text-link',
        text: t('resources.todayTip'),
        attr: { type: 'button' },
      })
      .addEventListener('click', () => {
        if (!tipPool.length) return
        const day = new Date().getDate() % tipPool.length
        this.plugin.resourceDrawnId = tipPool[day].id
        void this.hydrateDrawnSuibo()
        this.refreshResourcesInPlace()
      })
    const syncQaBtn = shelfActs.createEl('button', {
      cls: 'fo-page-text-link fo-rl-text-link',
      text: t('resources.qaSync'),
      attr: {
        type: 'button',
        'data-fo-suibo-sync': '1',
        title: t('resources.qaSyncHint'),
      },
    })
    ;(syncQaBtn).disabled = !!this.plugin.suiboSyncPromise
    syncQaBtn.addEventListener('click', () => {
      void this.syncSuiboFromKb()
    })

    const shelfStage = shelfOpened.body.createDiv({ cls: 'fo-rl-shelf-stage' })
    const track = shelfStage.createDiv({
      cls: 'fo-rl-shelf-track is-full-row',
      attr: {
        'aria-label': t('resources.sectionTips'),
        'data-fo-shelf-track': '1',
      },
    })

    // Full-width one row: count spines by track width (no fixed-8 empty pads).
    const SHELF_GAP = 7
    const SHELF_MIN_W = 48
    const SHELF_MAX_W = 62
    const measureShelf = () => {
      const raw =
        track.clientWidth ||
        shelfStage.clientWidth ||
        shelfOpened.body.clientWidth ||
        main.clientWidth ||
        720
      const inner = Math.max(200, raw - 12)
      let n = Math.floor((inner + SHELF_GAP) / (SHELF_MIN_W + SHELF_GAP))
      n = Math.max(3, Math.min(n, tipPool.length || 1, 28))
      if (!tipPool.length) n = 0
      const bookW =
        n > 0
          ? Math.min(
              SHELF_MAX_W,
              Math.max(
                SHELF_MIN_W,
                (inner - SHELF_GAP * (n - 1)) / n,
              ),
            )
          : SHELF_MIN_W
      return { n, bookW, inner }
    }
    let { n: SHELF, bookW } = measureShelf()
    // Prefer prior capacity when first paint still has width 0 → remeasure after layout
    if (SHELF > 0 && this.plugin.resourceShelfCapacity > 0 && track.clientWidth < 40) {
      SHELF = Math.min(this.plugin.resourceShelfCapacity, tipPool.length || 1)
    }
    this.plugin.resourceShelfCapacity = SHELF
    if (this.plugin.resourceShelfOffset >= tipPool.length) {
      this.plugin.resourceShelfOffset = 0
    }
    // Snap offset to row size so 更换一批 advances full rows
    if (SHELF > 0 && this.plugin.resourceShelfOffset % SHELF !== 0) {
      this.plugin.resourceShelfOffset =
        Math.floor(this.plugin.resourceShelfOffset / SHELF) * SHELF
    }
    const shelfOff = this.plugin.resourceShelfOffset
    const shelfBatch = tipPool.slice(shelfOff, shelfOff + SHELF)

    const reshuffleBtn = shelfActs.createEl('button', {
      cls: 'fo-page-text-link fo-rl-text-link',
      text: t('resources.reshuffle'),
      attr: { type: 'button' },
    })
    ;(reshuffleBtn).disabled = tipPool.length <= SHELF
    reshuffleBtn.addEventListener('click', () => {
      const step = Math.max(1, this.plugin.resourceShelfCapacity || SHELF)
      const next = shelfOff + step
      this.plugin.resourceShelfOffset =
        next >= tipPool.length ? 0 : next
      new Notice(t('resources.reshuffled'))
      this.refreshResourcesInPlace()
    })

    // 四种书脊调：纸 / 亚麻 / 青铜 / 深色。面、棱、字都来自
    // --fo-rl-spine-* 令牌，日夜自动换（原来的 sage 青灰绿跟 Dune 不搭）
    const tones = ['paper', 'linen', 'bronze', 'ink'] as const
    const idleCaption = shelfBatch.length
      ? t('resources.shelfHint')
      : t('resources.shelfEmpty')
    const fillSpines = (count: number, widthPx: number) => {
      track.empty()
      const batch = tipPool.slice(shelfOff, shelfOff + count)
      batch.forEach((tip, i) => {
        const dayTip =
          tipPool[new Date().getDate() % tipPool.length]?.id === tip.id
        const spine = track.createEl('button', {
          cls: `fo-rl-spine tone-${tones[i % tones.length]}${
            tip.id === this.plugin.resourceDrawnId ? ' is-drawn' : ''
          }${dayTip ? ' is-today' : ''}`,
          attr: {
            type: 'button',
            'aria-label': tip.question,
            'data-tip-title': tip.question,
            'data-fo-suibo-id': tip.id,
          },
        })
        const lean = ((i * 7) % 5) - 2
        spine.style.setProperty('--lean', `${lean * 0.55}deg`)
        spine.style.setProperty('--book-h', `${210 + (i % 3) * 16}px`)
        spine.style.setProperty('--book-w', `${widthPx.toFixed(1)}px`)
        spine.createSpan({
          cls: 'fo-rl-spine-no',
          text: String(shelfOff + i + 1).padStart(3, '0'),
        })
        const titleEl = spine.createSpan({
          cls: 'fo-rl-spine-title',
          attr: { 'aria-hidden': 'true' },
        })
        const chars = [...tip.spine]
        const colSize =
          chars.length <= 4 ? chars.length : Math.ceil(chars.length / 2)
        for (let c = 0; c < chars.length; c += colSize) {
          titleEl.createSpan({
            cls: 'fo-rl-spine-column',
            text: chars.slice(c, c + colSize).join(''),
          })
        }
        spine.createSpan({
          cls: 'fo-rl-spine-mark',
          text: useSuibo ? t('resources.qaTag') : tip.source,
        })
        if (dayTip) {
          spine.createSpan({
            cls: 'fo-rl-spine-ribbon',
            attr: { 'aria-hidden': 'true' },
          })
        }
        spine.addEventListener('click', () => {
          this.plugin.resourceDrawnId = tip.id
          void this.hydrateDrawnSuibo()
          this.refreshResourcesInPlace()
        })
      })
      return batch.length
    }
    let filled = fillSpines(SHELF, bookW)

    shelfStage.createDiv({
      cls: 'fo-rl-shelf-plank',
      attr: { 'aria-hidden': 'true' },
    })
    const shelfCap = shelfOpened.body.createDiv({ cls: 'fo-rl-shelf-caption' })
    const capText = shelfCap.createSpan({ text: idleCaption })
    const rangeEl = shelfCap.createSpan({
      attr: { 'data-fo-shelf-range': '1' },
      text: filled
        ? `${shelfOff + 1}—${shelfOff + filled} / ${tipPool.length}`
        : '0 / 0',
    })
    track.addEventListener('pointerover', (ev) => {
      const book = (ev.target as HTMLElement | null)?.closest?.(
        '.fo-rl-spine[data-tip-title]',
      ) as HTMLElement | null
      if (book) capText.setText(book.dataset.tipTitle || idleCaption)
    })
    track.addEventListener('pointerleave', () => {
      capText.setText(idleCaption)
    })

    const updateShelfRange = (count: number) => {
      rangeEl.setText(
        count
          ? `${shelfOff + 1}—${shelfOff + count} / ${tipPool.length}`
          : '0 / 0',
      )
      ;(reshuffleBtn).disabled = tipPool.length <= count
    }

    // After layout, remeasure and refill so the row is flush edge-to-edge.
    window.requestAnimationFrame(() => {
      if (!track.isConnected) return
      const next = measureShelf()
      if (
        next.n !== this.plugin.resourceShelfCapacity ||
        Math.abs(next.bookW - bookW) > 1.5
      ) {
        this.plugin.resourceShelfCapacity = next.n
        filled = fillSpines(next.n, next.bookW)
        updateShelfRange(filled)
      }
    })
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        if (!track.isConnected) {
          ro.disconnect()
          return
        }
        const next = measureShelf()
        if (next.n === this.plugin.resourceShelfCapacity) return
        this.plugin.resourceShelfCapacity = next.n
        this.refreshResourcesInPlace()
      })
      ro.observe(track)
    }

    const drawnCard = shelfOpened.body.createDiv({
      cls: 'fo-rl-drawn-card fo-rl-suibo-answer',
      attr: {
        'data-fo-rl-drawn': '1',
        'data-fo-suibo-answer': drawn ? '1' : '0',
      },
    })
    if (drawn) {
      drawnCard.createSpan({
        cls: 'fo-rl-drawn-kicker',
        text: useSuibo
          ? `${t('resources.qaTag')} · ${drawn.source || t('resources.waveTag')}`
          : `${drawn.source} · ${t('resources.waveTag')}`,
      })
      drawnCard.createEl('h3', {
        text: drawn.question,
        attr: { 'data-fo-suibo-q': '1' },
      })
      const ansHost = drawnCard.createDiv({
        cls: 'fo-rl-suibo-answer-body fo-rl-word-body',
        attr: {
          'data-fo-suibo-a': '1',
          'data-fo-suibo-id': drawn.id,
        },
      })
      if (drawn.answer.trim()) {
        void this.renderDictMarkdown(ansHost, hideSessionIdLine(drawn.answer), {
          stillValid: () => this.plugin.resourceDrawnId === drawn.id,
        })
      } else if (useSuibo) {
        ansHost.createEl('p', {
          cls: 'fo-rl-suibo-loading',
          text: t('resources.qaLoading'),
        })
        void this.hydrateDrawnSuibo()
      } else {
        ansHost.createEl('p', { text: t('resources.qaEmptyAnswer') })
      }
    } else {
      drawnCard.addClass('is-empty')
      drawnCard.createEl('p', { text: t('resources.drawHint') })
    }
  }

  /** Load 锦囊随波 Q&A from vault (seed on first run); refresh when items appear. */
  private async ensureSuiboShelf() {
    const before = this.plugin.suiboQa.items.length
    const cache = await ensureSuiboQa(this.plugin)
    if (
      this.plugin.data.room !== 'resources' ||
      !this.contentEl.querySelector('[data-fo-resources="1"]')
    ) {
      return
    }
    if (cache.items.length !== before) {
      this.refreshResourcesInPlace()
    }
  }

  /** Paginate DiveBuddy docs → sync all generated/ask questions into vault cache. */
  private async syncSuiboFromKb() {
    if (this.plugin.suiboSyncPromise) return this.plugin.suiboSyncPromise
    new Notice(t('resources.qaSyncing'))
    this.plugin.suiboSyncPromise = (async () => {
      try {
        const cache = await syncSuiboQaFromKb(this.plugin, {
          batchSize: 8,
          onProgress: (p) => {
            if (p.docsDone % 24 === 0 || p.docsDone >= p.docsTotal) {
              new Notice(
                t('resources.qaSyncProgress', {
                  done: String(p.docsDone),
                  total: String(p.docsTotal),
                  n: String(p.questions),
                }),
              )
            }
          },
        })
        new Notice(
          t('resources.qaSynced', {
            n: String(cache.items.length),
            docs: String(cache.sync?.docsTotal ?? 0),
          }),
        )
        if (this.plugin.data.room === 'resources') {
          this.refreshResourcesInPlace()
        }
        return cache
      } catch (e) {
        // 没授权（激活码不在这台设备上 / 服务端拒绝）——
        // 显示「未授权」，别把钥匙串那句技术细节甩给用户。
        new Notice(
          isUnauthorizedError(e)
            ? t('resources.qaSyncUnauthorized')
            : t('resources.qaSyncFail', {
                err: e instanceof Error ? e.message : String(e),
              }),
        )
        throw e
      } finally {
        this.plugin.suiboSyncPromise = null
      }
    })()
    return this.plugin.suiboSyncPromise
  }

  /** Ask DiveBuddy for the drawn question’s answer; prefer local cache. */
  private async hydrateDrawnSuibo() {
    const id = this.plugin.resourceDrawnId
    if (!id || !id.startsWith('sq-')) return
    if (this.plugin.suiboHydratePromise) return this.plugin.suiboHydratePromise
    const existing = this.plugin.suiboQa.items.find((it) => it.id === id)
    if (existing?.answer.trim()) return
    this.plugin.suiboHydratePromise = (async () => {
      await hydrateSuiboAnswer(this.plugin, id)
      if (
        this.plugin.resourceDrawnId === id &&
        this.plugin.data.room === 'resources'
      ) {
        this.refreshResourcesInPlace()
      }
    })().finally(() => {
      this.plugin.suiboHydratePromise = null
    })
    return this.plugin.suiboHydratePromise
  }

  private async ensureResourcesDict() {
    // 比「当前 catalog 对象本身」，而不是 ensureDictCatalog 返回的快照 ——
    // 那个快照可能来自早已 settled 的旧 promise，比出来的 source 差异是假的。
    // 假的差异会触发一次原地重绘，重绘又再判定一次「变了」，
    // 于是整页在微任务里无限重绘，界面直接卡死（2026-12-16 实机故障）。
    const before = this.plugin.dictCatalog
    await ensureDictCatalog(this.plugin)
    const after = this.plugin.dictCatalog
    if (
      this.plugin.data.room !== 'dict' ||
      !this.contentEl.querySelector('[data-fo-resources="1"]')
    ) {
      return
    }
    if (after !== before) {
      this.refreshResourcesInPlace()
    }
  }

  private async refreshMcpDictSearch(query: string) {
    if (this.plugin.resourceMcpHitsQuery === query && this.plugin.resourceMcpHits) {
      return
    }
    this.plugin.resourceMcpHitsQuery = query
    try {
      const hits = await searchDictViaMcp(this.plugin, query)
      if (this.plugin.resourceQuery.trim() !== query) return
      this.plugin.resourceMcpHits = hits
      if (this.plugin.data.room !== 'dict') return
      this.refreshResourcesInPlace()
    } catch {
      /* keep local filter */
    }
  }

  private async hydrateSelectedDict() {
    const id = this.plugin.resourceSelectedId
    const cur = activeDictEntries(this.plugin).find((e) => e.id === id)
    if (!cur || !cur.id.startsWith('mcp:')) return
    const nodeBefore = this.plugin.dictCatalog.nodes.find((n) => n.id === id)
    const beforeBody = cur.body
    const beforeFull = !!nodeBefore?.bodyFull
    const next = await hydrateDictEntry(this.plugin, cur)
    const nodeAfter = this.plugin.dictCatalog.nodes.find((n) => n.id === id)
    const changed =
      next.body !== beforeBody || !!nodeAfter?.bodyFull !== beforeFull
    if (!changed) return
    const list = this.plugin.dictCatalog.entries
    const idx = list.findIndex((e) => e.id === id)
    if (idx >= 0) list[idx] = next
    else this.plugin.dictCatalog.entries = [...list, next]
    if (this.plugin.resourceMcpHits) {
      this.plugin.resourceMcpHits = this.plugin.resourceMcpHits.map((e) =>
        e.id === id ? next : e,
      )
    }
    if (
      this.plugin.resourceSelectedId === id &&
      this.plugin.data.room === 'dict' &&
      !this.plugin.resourceCatalogueOpen
    ) {
      this.refreshResourcesInPlace()
    }
  }

  private renderPlanet(main: HTMLElement) {
    const sessions = this.plugin.visibleSessions()
    const feelings = this.plugin.visibleFeelings()
    const project = this.plugin.getActiveProject()
    // 最深这一格跟同页其他数字一个口径 —— 只算当前项目的潜水日志。
    const maxDive =
      this.plugin.diveLogs
        .filter((d) => !project || !d.projectId || d.projectId === project.id)
        .reduce((m, d) => Math.max(m, d.maxDepthM || 0), 0) || 0
    const pack = planetStatsFromVault({
      sessionDates: sessions.map((s) => s.date),
      maxDepthM: maxDive,
      sessionsDone: sessions.filter((s) => s.status === 'done').length ||
        sessions.length,
      hatchedFeelings: feelings.filter((f) => f.hatched).length,
      feelingsTotal: feelings.length,
    })
    const maxMark = 40
    const { body } = openPage(main, {
      room: 'planet',
      eyebrow: '深度仪 · 轨迹',
      title: '轨迹成星',
      lede: '累计天数、最大深度、专注时长、完课数——写在纸面上，不是仪表盘。',
      stats: [
        {
          value: pack.stats[0]?.value ?? '—',
          label: '天数',
        },
        {
          value: `${pack.maxDepth}m`,
          label: '最深',
        },
      ],
    })

    const blurb = body.createEl('p', {
      cls: 'fo-planet-blurb',
      text: PLANET_BLURB,
    })
    void blurb

    const layout = body.createDiv({
      cls: 'fo-planet-layout',
      attr: { 'data-fo-planet': '1' },
    })

    const stage = layout.createDiv({
      cls: 'fo-planet-stage',
      attr: { 'aria-label': '成就星球' },
    })
    stage
      .createDiv({ cls: 'fo-planet-svg-wrap' })
      .replaceChildren(parseSvg(planetStageSvg(pack.rings)))
    /**
     * 图例：三条轨道弧各是什么颜色 —— 弧画在图上，图例在图下面，
     * 两边颜色对得上（都走 RING_STROKE）。
     */
    const legend = stage.createEl('ul', { cls: 'fo-planet-ring-legend' })
    for (const ring of pack.rings) {
      const li = legend.createEl('li', { attr: { 'data-tone': ring.tone } })
      li.createSpan({ cls: 'dot' })
      li.appendText(ring.label)
    }

    const stats = layout.createDiv({
      cls: 'fo-planet-stats',
      attr: { 'aria-label': '累计' },
    })
    for (const s of pack.stats) {
      const art = stats.createEl('article', { cls: 'fo-planet-stat' })
      art.createSpan({ cls: 'en', text: s.en })
      const row = art.createDiv({ cls: 'fo-planet-stat-row' })
      row.createSpan({ cls: 'label', text: s.label })
      const val = row.createSpan({ cls: 'value' })
      val.appendText(s.value + ' ')
      val.createEl('small', { text: s.unit })
      art.createEl('p', { text: s.note })
    }

    const depth = layout.createDiv({
      cls: 'fo-planet-depth',
      attr: { 'aria-label': '深度里程' },
    })
    depth.createDiv({ cls: 'fo-timer-label', text: '深度柱 · 本季' })
    const col = depth.createDiv({ cls: 'fo-depth-column' })
    const track = col.createDiv({ cls: 'fo-depth-track' })
    track.createDiv({
      cls: 'fo-depth-fill',
      attr: {
        style: `height:${Math.min(100, (pack.maxDepth / maxMark) * 100)}%`,
      },
    })
    track.createSpan({
      cls: 'fo-depth-now',
      text: `${Number(pack.maxDepth.toFixed(1))}m`,
      attr: {
        style: `bottom:${Math.min(100, (pack.maxDepth / maxMark) * 100)}%`,
      },
    })
    const ol = col.createEl('ol', { cls: 'fo-depth-milestones' })
    for (const m of [...pack.milestones].reverse()) {
      const li = ol.createEl('li', {
        cls: m.reached ? 'is-reached' : '',
        attr: {
          style: `bottom:${(m.depth / maxMark) * 100}%`,
        },
      })
      li.createSpan({ cls: 'mark' })
      li.createSpan({ cls: 'd', text: `${m.depth}m` })
      li.createSpan({ cls: 'name', text: m.label })
    }

    body.createDiv({ cls: 'fo-pool-footnote' }).createDiv({
      cls: 'fo-pool-footnote-box',
      text: '星球中心是水灵——用上的感觉会点亮一圈，不是积分皮肤。',
    })
    body
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: t('ability.fromHome'),
        attr: { type: 'button', 'data-fo-ability-entry': 'planet' },
      })
      .addEventListener('click', () => void this.plugin.openRoom('ability'))
  }

  /** 能力画像 detail — portrait fields + skill/assess × motor/ANS + session progress. */
  private renderAbilityPortrait(main: HTMLElement) {
    const cap = this.plugin.capability
    const library = resolveAbilityLibrary(this.plugin.abilityLibrary)
    const progress = progressForAbilities(
      library,
      this.plugin.visibleSessions(),
    )
    const avg = averageLevel(progress)
    const parts = partitionAbilities(library)
    const { body, actions } = openPage(main, {
      room: 'ability',
      eyebrow: t('ability.eyebrow'),
      title: t('ability.title'),
      lede: t('ability.lede'),
      stats: [
        {
          value: `${cap.completeness}%`,
          label: t('ability.completeness'),
        },
        { value: String(avg), label: t('ability.avgLevel') },
        { value: String(library.length), label: t('ability.points') },
      ],
      withActions: true,
    })

    if (actions) {
      actions
        .createEl('button', {
          cls: 'fo-btn fo-btn-ghost',
          text: t('ability.openNote'),
          attr: { type: 'button' },
        })
        .addEventListener('click', () => {
          void this.app.workspace.openLinkText(cap.path, '', false)
        })
      actions
        .createEl('button', {
          cls: 'fo-btn fo-btn-primary',
          text: t('ability.templates'),
          attr: { type: 'button' },
        })
        .addEventListener('click', () =>
          new LessonCardModal(this.plugin).open(),
        )
    }

    const portraitSec = openSection(body, {
      no: '01',
      title: t('ability.portraitTitle'),
      id: 'fo-ability-portrait',
    })
    const portrait = portraitSec.body
    portrait.addClass('fo-dual-panel')
    portrait.addClass('fo-ability-portrait')
    portrait.setAttr('data-fo-ability-portrait', '1')
    const fieldGrid = portrait.createDiv({ cls: 'fo-ability-fields' })
    const fieldLabel = (key: PortraitFieldKey): string => {
      const map: Record<PortraitFieldKey, string> = {
        external_goal: t('ability.fieldExternal'),
        target_behavior: t('ability.fieldTarget'),
        strength: t('ability.fieldStrength'),
        weakness: t('ability.fieldWeakness'),
        fear: t('ability.fieldFear'),
        false_belief: t('ability.fieldFalse'),
        bad_strategy: t('ability.fieldBad'),
      }
      return map[key]
    }
    for (const key of PORTRAIT_FIELDS) {
      const row = fieldGrid.createDiv({ cls: 'fo-ability-field' })
      row.createDiv({ cls: 'fo-ability-field-lbl', text: fieldLabel(key) })
      const val = String(cap[key] || '').trim()
      row.createDiv({
        cls: 'fo-ability-field-val' + (val ? '' : ' is-empty'),
        text: val || t('ability.emptyField'),
      })
    }

    if (!library.length) {
      body.createDiv({ cls: 'fo-empty', text: t('ability.emptyLibrary') })
      return
    }

    this.mountAbilityGraph(body, library, progress)

    const mountBucket = (
      parent: HTMLElement,
      title: string,
      list: AbilityPoint[],
      trackCls: string,
    ) => {
      const col = parent.createDiv({
        cls: `fo-ability-col ${trackCls}`,
      })
      col.createDiv({ cls: 'fo-dual-col-title', text: title })
      if (!list.length) {
        col.createDiv({ cls: 'fo-empty', text: '—' })
        return
      }
      for (const ap of list) {
        this.mountAbilityPointCard(col, ap, progress.get(ap.id))
      }
    }

    const skillSec = openSection(body, {
      no: '03',
      title: t('ability.skillTitle'),
      id: 'fo-ability-skills',
    })
    const skillBlock = skillSec.body
    skillBlock.addClass('fo-ability-block')
    skillBlock.setAttr('data-fo-ability-skills', '1')
    const skillRow = skillBlock.createDiv({ cls: 'fo-ability-split' })
    mountBucket(
      skillRow,
      t('ability.motorCol'),
      parts.skillMotor,
      'fo-track--motor',
    )
    mountBucket(skillRow, t('ability.ansCol'), parts.skillAns, 'fo-track--ans')

    const assessSec = openSection(body, {
      no: '04',
      title: t('ability.assessTitle'),
      id: 'fo-ability-assess',
    })
    const assessBlock = assessSec.body
    assessBlock.addClass('fo-ability-block')
    assessBlock.setAttr('data-fo-ability-assess', '1')
    const assessRow = assessBlock.createDiv({ cls: 'fo-ability-split' })
    mountBucket(
      assessRow,
      t('ability.motorCol'),
      parts.assessMotor,
      'fo-track--motor',
    )
    mountBucket(
      assessRow,
      t('ability.ansCol'),
      parts.assessAns,
      'fo-track--ans',
    )
  }

  /** 综合能力 — relationship graph of skills with attained levels. */
  private mountAbilityGraph(
    body: HTMLElement,
    library: AbilityPoint[],
    progress: Map<string, AbilityProgress>,
  ) {
    const edges = mergeEdgeDefs(
      SEED_ABILITY_EDGES,
      coOccurrenceEdges(this.plugin.visibleSessions(), 1),
    )
    const graph = buildAbilityGraph(library, progress, edges)
    const graphSec = openSection(body, {
      no: '02',
      title: t('ability.graphTitle'),
      id: 'fo-ability-graph',
    })
    const panel = graphSec.body
    panel.addClass('fo-dual-panel')
    panel.addClass('fo-ability-graph-panel')
    panel.setAttr('data-fo-ability-graph', '1')
    panel.createEl('p', {
      cls: 'fo-lede fo-ability-graph-lede',
      text: t('ability.graphLede'),
    })
    const meta = panel.createDiv({ cls: 'fo-ability-graph-meta' })
    meta.createSpan({
      text: t('ability.graphAttained', { n: graph.attainedCount }),
    })
    meta.createSpan({ text: ' · ' })
    meta.createSpan({
      text: t('ability.graphLinks', { n: graph.activeEdgeCount }),
    })
    meta.createSpan({ text: ' · ' })
    meta.createSpan({
      cls: 'fo-muted',
      text: t('ability.graphHint'),
    })

    const tools = panel.createDiv({
      cls: 'fo-ability-graph-tools',
      attr: { 'data-fo-ability-graph-tools': '1' },
    })
    tools
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: t('ability.graphZoomOut'),
        attr: { type: 'button', 'data-fo-graph-zoom-out': '1' },
      })
    tools.createSpan({
      cls: 'fo-ability-graph-zoom',
      text: '100%',
      attr: { 'data-fo-graph-zoom': '1' },
    })
    tools
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: t('ability.graphZoomIn'),
        attr: { type: 'button', 'data-fo-graph-zoom-in': '1' },
      })
    tools
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: t('ability.graphReset'),
        attr: { type: 'button', 'data-fo-graph-reset': '1' },
      })

    const stage = panel.createDiv({
      cls: 'fo-ability-graph-stage',
      attr: { 'data-fo-ability-graph-stage': '1' },
    })
    stage.replaceChildren(
      parseSvg(
        abilityGraphSvg(graph, {
          motor: t('ability.motorCol'),
          ans: t('ability.ansCol'),
          lv: (n) => t('ability.level', { n }),
        }),
      ),
    )
    bindAbilityGraphInteraction(stage, graph, {
      motionOff: () =>
        activeDocument.body.classList.contains('fo-motion-off') ||
        !!this.containerEl.closest('.fo-motion-off') ||
        !this.plugin.themeController.motionEffects(),
    })

    const legend = panel.createDiv({ cls: 'fo-ability-graph-legend' })
    legend.createSpan({
      cls: 'fo-ag-leg fo-track--motor',
      text: t('dual.motorShort'),
    })
    legend.createSpan({
      cls: 'fo-ag-leg fo-track--ans',
      text: t('dual.ansShort'),
    })
    legend.createSpan({
      cls: 'fo-ag-leg is-attained',
      text: t('ability.graphAttainedLeg'),
    })
    legend.createSpan({
      cls: 'fo-ag-leg is-latent',
      text: t('ability.graphLatentLeg'),
    })
  }

  private mountAbilityPointCard(
    parent: HTMLElement,
    ap: AbilityPoint,
    prog: AbilityProgress | undefined,
  ) {
    const card = parent.createDiv({
      cls:
        'fo-ability-point-card' +
        (ap.kind === 'skill' ? ' fo-set-card--skill' : ' fo-set-card--assess'),
      attr: { 'data-fo-ability-id': ap.id },
    })
    const top = card.createDiv({ cls: 'fo-set-top' })
    top.createSpan({
      cls: 'fo-pill ' + (ap.kind === 'skill' ? 'fo-pill--skill' : 'fo-pill--assess'),
      text: kindLabel(ap.kind),
    })
    top.createSpan({
      cls: 'fo-track-pill fo-track--' + (ap.track || 'motor'),
      text:
        (ap.track || 'motor') === 'ans'
          ? t('dual.ansShort')
          : t('dual.motorShort'),
    })
    top.createSpan({
      cls: 'fo-ability-level',
      text: t('ability.level', { n: prog?.level ?? 0 }),
    })
    card.createDiv({ cls: 'fo-set-title', text: ap.title })
    card.createDiv({ cls: 'fo-set-detail', text: ap.detail })
    if (ap.state_criterion) {
      card.createDiv({
        cls: 'fo-ability-state',
        text: `${t('ability.stateCriterion')} · ${ap.state_criterion}`,
      })
    }
    const meta = card.createDiv({ cls: 'fo-ability-progress' })
    if (prog && prog.uses > 0) {
      meta.createSpan({ text: t('ability.uses', { n: prog.uses }) })
      meta.createSpan({ text: ' · ' })
      meta.createSpan({
        text: t('ability.sessions', { n: prog.sessionCount }),
      })
      if (prog.lastDate) {
        meta.createSpan({ text: ' · ' })
        meta.createSpan({
          text: t('ability.last', { date: prog.lastDate }),
        })
      }
      const bar = card.createDiv({ cls: 'fo-ability-bar', attr: { 'aria-hidden': 'true' } })
      bar.createDiv({
        cls: 'fo-ability-bar-fill',
        attr: { style: `width:${(prog.level / 5) * 100}%` },
      })
    } else {
      meta.createSpan({ cls: 'fo-muted', text: t('ability.unused') })
    }
  }
}
