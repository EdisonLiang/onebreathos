import { localDateKey } from './frontmatter'

export const FO_SCHEMA = 'freediving-os-v1'
/**
 * 契约版本号。改 frontmatter 语义时这里 +1，并在 scripts/migrate-vault.mjs
 * 里补对应迁移 —— 读端会拒绝比它更新的笔记（见 src/schema.ts）。
 */
export const FO_SCHEMA_VERSION = 1

export type Room =
  | 'home'
  | 'desk'
  | 'cabin'
  | 'pool'
  | 'review'
  | 'logs'
  | 'board'
  | 'resources'
  | 'dict'
  | 'bookshelf'
  | 'notebook'
  | 'planet'
  | 'ability'

/** 一息 binder tabs: 总览 / 当前项目 */
export type SidebarTab = 'overview' | 'current'

export const PROJECT_TYPES = [
  'AIDA2',
  'AIDA3',
  'AIDA4',
  'Dry Session',
  'Deep Session',
  'Confined Water Session',
] as const
export type ProjectType = (typeof PROJECT_TYPES)[number]

export const PROJECT_START_FLOWS = ['课程', '专项训练', '长期训练'] as const
export type ProjectStartFlow = (typeof PROJECT_START_FLOWS)[number]

export type AbilityPointKind = 'skill' | 'assess'
export type CardKind = 'set' | 'skill' | 'assess'
/** 运动神经 motor vs 自主神经 autonomic — plan / log / review dual track */
export type NervousTrack = 'motor' | 'ans'

/**
 * 训练类型 —— 陆地 / 泳池 / 深度。
 *
 * 这三种是完全不同的训练：场地、计时方式、计划细节、安全门都不一样，
 * 所以类型挂在**课次**上（`FoSession.training_type`），训练台据此换一套
 * 计划细节表单；组次可用 `FoSetCard.training_type` 单独覆盖（一次课次
 * 里陆地热身 + 泳池主课）。
 */
export const TRAINING_TYPES = ['land', 'pool', 'deep'] as const
export type TrainingType = (typeof TRAINING_TYPES)[number]

export type FoProject = {
  id: string
  title: string
  project_type: ProjectType
  start_flow: ProjectStartFlow
  status: 'active' | 'archived'
  createdAt: number
  path: string
  folder: string
  /** 项目周期 · 持续周数 */
  period_weeks?: number
  /** 项目周期 · 起始日 YYYY-MM-DD */
  start_date?: string
  /** 项目周期 · 截止日 YYYY-MM-DD */
  end_date?: string
}

export type FoSetCard = {
  index: string
  title: string
  detail: string
  duration: string
  modality: string
  location: 'land' | 'water'
  target: string
  safety: string
  card_kind?: CardKind
  ability_point_id?: string
  skill?: string
  /** Dual track: motor skill vs autonomic state */
  track?: NervousTrack
  /** 组次可覆盖课次的训练类型（陆地 / 泳池 / 深度） */
  training_type?: TrainingType
}

export type FoSession = {
  id: string
  title: string
  date: string
  protocol: string
  status: 'planned' | 'active' | 'done'
  /** 所属项目 id；**空串 = 全局笔记**（不挂项目，在任何项目下都可见）。 */
  project_id: string
  max_depth?: number
  scene_goal?: string
  /** Day plan — motor (动作) goal */
  motor_goal?: string
  /** Day plan — autonomic (状态) goal */
  ans_goal?: string
  /** Log — perceived exertion 1–10 */
  rpe?: number
  /** Log — calm / state 1–5 */
  calm?: number
  /** Log — 动作笔记（运动神经） */
  motor_note?: string
  /** Log — 体感笔记（自主神经） */
  ans_note?: string
  /** 训练类型（陆地 / 泳池 / 深度）—— 计划细节按它分 */
  training_type?: TrainingType
  /** 计划 · 陆地：场地（健身房 / 家 / 户外 …） */
  plan_venue?: string
  /** 计划 · 陆地：组数 */
  plan_rounds?: number
  /** 计划 · 陆地：每组时长（秒） */
  plan_work_sec?: number
  /** 计划 · 陆地：组间休息（秒） */
  plan_rest_sec?: number
  /** 计划 · 泳池：池长（米） */
  plan_pool_length_m?: number
  /** 计划 · 泳池：池深（米） */
  plan_pool_depth_m?: number
  /** 计划 · 泳池：趟次（旧课次仍可读，计划细节不再问） */
  plan_laps?: number
  /** 计划 · 深度：深度（米） */
  plan_target_depth_m?: number
  /** 计划 · 深度：下潜次数 */
  plan_dives?: number
  sets: FoSetCard[]
  path: string
  current_set_index: number
}

export type FoFeeling = {
  id: string
  text: string
  status: '记下' | '在想' | '用上' | '放一放'
  hatched: boolean
  project_id: string | null
  session_id: string | null
  is_global: boolean
  /** Default ans; hatch may attach as skill (motor) or state (ans) */
  track?: NervousTrack
  /** Free-text category (inspiration-pool style) · 类型 */
  category?: string
  /** Trigger source · 触发源 (阅读 / 生活 / …) */
  source?: string
  /** Source detail · 来源详情 */
  source_ref?: string
  /** Optional remind date YYYY-MM-DD · 提示日期 */
  remind_at?: string
  /** Longer supplement body · 补充 */
  body?: string
  createdAt: number
  path: string
}

export type FoCapability = {
  external_goal: string
  weakness: string
  fear: string
  false_belief: string
  bad_strategy: string
  target_behavior: string
  strength: string
  completeness: number
  path: string
}

/** 一息 themeDesk — 叠纸 / 浮岛 / 中缝 / 关闭 */
export type ThemeDesk = 'stack' | 'island' | 'seam' | 'off'

/** Visual skin — warm paper default, optional parchment epic. */
export type ThemeSkin = 'default' | 'parchment'

/** Dive profile chart engine — Chart.js is the product default. */
export type DiveProfileEngine = 'chartjs'

/**
 * 一息 日夜档。
 * auto —— 跟随 Obsidian 当前的深浅色（外观设为「跟随系统」时，就是跟随系统）。
 */
export type ThemeMode = 'day' | 'night' | 'auto'

/**
 * Local profile + 一息-mirrored settings chrome.
 * Writing-domain keys mapped to Freediving (日志 / 专注舱).
 */
export type PluginData = {
  version: 4
  displayName: string
  /** 一息: 日夜档 —— auto = 跟随 Obsidian 生效的深浅色（Obsidian 跟随系统时即跟随系统） */
  theme: ThemeMode
  /**
   * 一息: 「旧的 day 只是默认值、不是用户自己挑的」已迁过一次。
   * 没有这个标记的话，用户后来手动选日间，下一次载入又会被当成旧默认拽回 auto。
   */
  themeAutoMigrated: boolean
  locale: 'zh' | 'en'
  activeProjectId: string | null
  activeSessionId: string | null
  sidebarCollapsed: boolean
  sidebarTab: SidebarTab
  room: Room
  /** 一息: openHomeOnStartup */
  openHomeOnStartup: boolean
  /** 一息: openBinderOnStartup → open sidebar leaf */
  openBinderOnStartup: boolean
  /** 一息: nativeExplorerEnabled */
  nativeExplorerEnabled: boolean
  /** 一息: themeDensity */
  themeDensity: 'comfortable' | 'compact'
  /** 一息: themeEnabled — 一息全局主题 */
  themeEnabled: boolean
  /** Appearance skin: 默认 warm paper | 羊皮纸 parchment epic */
  themeSkin: ThemeSkin
  /** 一息: themeDesk — 叠纸 / 浮岛 / 中缝 / 关闭 */
  themeDesk: ThemeDesk
  /** 一息: paperLines — 背景横线 */
  paperLines: boolean
  /** 一息: motionEffects — 动态效果 */
  motionEffects: boolean
  /** 一息: coverEnabled — Markdown 封面 */
  coverEnabled: boolean
  /** 一息: immersiveWritingEnabled → 专注舱 */
  immersiveCabinEnabled: boolean
  /** 一息: aiEnabled */
  aiEnabled: boolean
  /** MCP servers configured in 一息·OS settings (persisted). */
  mcpServers: McpServerConfig[]
  /** 一息: updateNotify */
  updateNotify: boolean
  /** Optional remote update feed JSON URL */
  updateFeedUrl: string
  /** Last detected newer release (更新 tab banner) */
  updateAvailable: { version: string; notes: string; checkedOn: string } | null
  settingsPage: SettingsPageId
  /** Dive depth/time profile renderer (persisted preference). */
  diveProfileEngine: DiveProfileEngine
  /**
   * 使用授权记录。激活码本身**不在这里** —— 只存密钥存储里的引用
   * （`obsidian-secret://…` / `keychain://…`）。
   * 记录会随 vault 同步，所以它只用来记「这台设备上一次验证成功是什么时候」。
   */
  license: FoLicenseRecord | null
}

/** 授权记录（不含激活码明文）。 */
export type FoLicenseRecord = {
  /** 最近一次验证成功的时间（epoch ms）。离线宽限期从它起算。 */
  verifiedAt: number
  /** 用户填写的 MCP 端点（激活时用来握手）。 */
  endpoint: string
  /** 激活码在密钥存储里的引用。 */
  keyRef: string
  /**
   * 服务端明确拒绝过激活码的时间（401/403）。
   * 有值就说明码已经被吊销 —— 哪怕还在宽限期内也不给写。
   */
  rejectedAt?: number
}

/** MCP server transport — stdio (command) or remote URL (sse/http). */
export type McpTransport = 'stdio' | 'sse' | 'http'

export type McpServerConfig = {
  id: string
  name: string
  enabled: boolean
  transport: McpTransport
  /** Remote endpoint when transport is sse | http */
  url: string
  /** Executable when transport is stdio */
  command: string
  /** argv for stdio */
  args: string[]
  /** Extra HTTP/SSE request headers (e.g. Authorization). Never log values. */
  headers: Record<string, string>
}

/** 一息 PluginSettingTab pages — 写作→日志; no 校对. + 授权 */
export type SettingsPageId =
  | 'general'
  | 'appearance'
  | 'journal'
  | 'ai'
  | 'license'
  | 'updates'

export const SETTINGS_PAGES: { id: SettingsPageId; label: string }[] = [
  { id: 'general', label: '常规' },
  { id: 'appearance', label: '外观' },
  { id: 'journal', label: '日志' },
  { id: 'ai', label: 'AI' },
  { id: 'license', label: '授权' },
  { id: 'updates', label: '更新' },
]

export function newMcpServerId(): string {
  return `mcp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

export function emptyMcpServer(): McpServerConfig {
  return {
    id: newMcpServerId(),
    name: '',
    enabled: true,
    // 新建默认走 HTTP：请求头 / 钥匙串那栏只在这个分支出现。
    // 默认 stdio 的话，"填密钥"的弹窗里根本没有那两栏。
    transport: 'http',
    url: '',
    command: '',
    args: [],
    headers: {},
  }
}

/** Serialize headers for settings textarea (one `Name: value` per line). */
export function mcpHeadersToText(headers: Record<string, string>): string {
  return Object.entries(headers || {})
    .filter(([k]) => k.trim())
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')
}

/** Parse `Name: value` lines into a header map. */
export function mcpHeadersFromText(raw: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of (raw || '').split(/\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const idx = trimmed.indexOf(':')
    if (idx <= 0) continue
    const key = trimmed.slice(0, idx).trim()
    const val = trimmed.slice(idx + 1).trim()
    if (key) out[key] = val
  }
  return out
}

function asMcpHeaders(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof k === 'string' && k.trim() && typeof v === 'string') {
      out[k.trim()] = v
    }
  }
  return out
}

/** Sidebar label under「一息第三方插件」. */
export const SETTINGS_NAV_LABEL = '一息freediving'
export const SETTINGS_NAV_GROUP = '一息第三方插件'

/** Where a room appears in the binder: 总览 / 当前训练项目 / both. */
export type RoomNav = 'overview' | 'current' | 'both'

export const ROOM_DEFS: {
  id: Room
  section: 'daily' | 'tools'
  /** Sidebar / home placement */
  nav: RoomNav
  /** Kept for older call sites that meant「当前项目工具」 */
  current?: boolean
  /**
   * 要激活码才能用 —— 「周期工具」这一组（本地书架 / 笔记本 / 锦囊）。
   * 未激活时：入口不显示，openRoom 也进不去。
   */
  licenseGated?: boolean
  label: string
  hint: string
}[] = [
  { id: 'home', section: 'daily', nav: 'overview', label: '总看板', hint: '训练周期 · 地图' },
  { id: 'board', section: 'daily', nav: 'both', current: true, label: '周期白板', hint: '全项目负荷' },
  { id: 'desk', section: 'daily', nav: 'current', current: true, label: '今日训练', hint: '计划 · 课卡' },
  { id: 'cabin', section: 'daily', nav: 'current', current: true, label: '专注舱', hint: '执行 · 计时' },
  { id: 'pool', section: 'daily', nav: 'both', current: true, label: '感觉池', hint: '收件 · 水灵' },
  // 深度仪 / 能力画像 under 总览「总览与日常」(not 周期工具); ability also current nav/tools
  { id: 'planet', section: 'daily', nav: 'overview', label: '深度仪', hint: '轨迹 · 水灵' },
  { id: 'ability', section: 'daily', nav: 'both', current: true, label: '能力画像', hint: '技巧 · 考核 · 进度' },
  { id: 'review', section: 'daily', nav: 'current', current: true, label: '训练复盘', hint: '日 / 周 / 月 · 潜水日志' },
  // `logs` room removed from sidebar — dive logs nest under 训练复盘 (review tab).
  { id: 'bookshelf', section: 'tools', nav: 'overview', licenseGated: true, label: '本地书架', hint: '阅读 · 笔记' },
  { id: 'notebook', section: 'tools', nav: 'overview', licenseGated: true, label: '笔记本', hint: '笔记 · 分类 · 检索' },
  { id: 'resources', section: 'tools', nav: 'overview', licenseGated: true, label: '锦囊', hint: '问答 · 随波' },
  { id: 'dict', section: 'tools', nav: 'overview', licenseGated: true, label: '词典抽屉', hint: '分类 · 词卡' },
]

/**
 * 这个房间是不是「周期工具」那一组（要激活码才能用）。
 *
 * 判据写在 ROOM_DEFS 上 —— 以后往「周期工具」里加东西，
 * 记得一并标 `licenseGated: true`，否则它会漏出未激活用户的视野。
 */
export function roomNeedsLicense(room: Room): boolean {
  return ROOM_DEFS.find((r) => r.id === room)?.licenseGated === true
}

export function roomInNav(
  room: (typeof ROOM_DEFS)[number],
  tab: 'overview' | 'current',
): boolean {
  if (tab === 'overview') return room.nav === 'overview' || room.nav === 'both'
  return room.nav === 'current' || room.nav === 'both'
}

export function defaultPluginData(): PluginData {
  return {
    version: 4,
    // 空 = 还没设置。不要在默认值里写死某个人的名字 —— 新用户的库里
    // 不该出现维护者的个人信息。
    displayName: '',
    theme: 'auto',
    themeAutoMigrated: false,
    locale: 'zh',
    activeProjectId: null,
    activeSessionId: null,
    sidebarCollapsed: false,
    sidebarTab: 'overview',
    room: 'home',
    openHomeOnStartup: true,
    openBinderOnStartup: true,
    nativeExplorerEnabled: true,
    themeDensity: 'comfortable',
    themeEnabled: true,
    themeSkin: 'default',
    themeDesk: 'stack',
    paperLines: true,
    motionEffects: true,
    coverEnabled: true,
    immersiveCabinEnabled: true,
    aiEnabled: false,
    mcpServers: [],
    updateNotify: true,
    updateFeedUrl: '',
    updateAvailable: null,
    settingsPage: 'general',
    diveProfileEngine: 'chartjs',
    license: null,
  }
}

function asMcpServers(raw: unknown): McpServerConfig[] {
  if (!Array.isArray(raw)) return []
  const out: McpServerConfig[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const transport: McpTransport =
      r.transport === 'sse' || r.transport === 'http' || r.transport === 'stdio'
        ? r.transport
        : 'stdio'
    const args = Array.isArray(r.args)
      ? r.args.filter((a): a is string => typeof a === 'string')
      : typeof r.args === 'string'
        ? r.args
            .split(/\s+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : []
    out.push({
      id:
        typeof r.id === 'string' && r.id
          ? r.id
          : newMcpServerId(),
      name: typeof r.name === 'string' ? r.name.trim() : '',
      enabled: typeof r.enabled === 'boolean' ? r.enabled : true,
      transport,
      url: typeof r.url === 'string' ? r.url.trim() : '',
      command: typeof r.command === 'string' ? r.command.trim() : '',
      args,
      headers: asMcpHeaders(r.headers),
    })
  }
  return out
}

function asSidebarTab(v: unknown): SidebarTab {
  // 旧的 'files'（已下线的「全部文件」标签）落到 overview —— 老配置不会把用户
  // 卡在一个已经不存在的标签上。
  if (v === 'current') return v
  return 'overview'
}

function asSettingsPage(v: unknown): SettingsPageId {
  const ids: SettingsPageId[] = [
    'general',
    'appearance',
    'journal',
    'ai',
    'license',
    'updates',
  ]
  if (ids.includes(v as SettingsPageId)) return v as SettingsPageId
  // migrate old pages
  if (v === 'training' || v === 'writing') return 'journal'
  // MCP 页已撤下（内容不再显示）—— 老配置里停在那一页的，回到授权页。
  if (v === 'mcp') return 'license'
  if (v === 'data' || v === 'about') return 'general'
  return 'general'
}

/** Migrate older plugin data shapes → single-user v4 + 一息 settings keys. */
export function migratePluginData(raw: unknown): PluginData {
  const base = defaultPluginData()
  if (!raw || typeof raw !== 'object') return base
  const r = raw as Record<string, unknown>
  return {
    ...base,
    displayName:
      typeof r.displayName === 'string' && r.displayName.trim()
        ? r.displayName.trim()
        : base.displayName,
    // 日夜档：旧数据里的 'day' 只是当年那版的默认值，绝大多数人是没主动挑过的
    // （真正挑过的会存 'night'）。所以一次性把旧的 'day' 迁到 auto —— 跟随
    // Obsidian 生效的深浅色。迁过一次之后用户再手动选日间，就一直算数。
    theme: ((): ThemeMode => {
      if (r.theme === 'night') return 'night'
      if (r.theme === 'auto') return 'auto'
      if (r.themeAutoMigrated === true) return 'day'
      return 'auto'
    })(),
    themeAutoMigrated:
      r.themeAutoMigrated === true || r.theme === 'auto' || r.theme === 'day',
    locale: r.locale === 'en' ? 'en' : 'zh',
    activeProjectId:
      typeof r.activeProjectId === 'string' ? r.activeProjectId : null,
    activeSessionId:
      typeof r.activeSessionId === 'string' ? r.activeSessionId : null,
    sidebarCollapsed: !!r.sidebarCollapsed,
    sidebarTab: asSidebarTab(r.sidebarTab),
    room: (() => {
      // Legacy standalone 潜水日志 room → 训练复盘
      if (r.room === 'logs') return 'review'
      return (ROOM_DEFS.some((d) => d.id === r.room) ? r.room : 'home') as Room
    })(),
    openHomeOnStartup:
      typeof r.openHomeOnStartup === 'boolean'
        ? r.openHomeOnStartup
        : base.openHomeOnStartup,
    openBinderOnStartup:
      typeof r.openBinderOnStartup === 'boolean'
        ? r.openBinderOnStartup
        : base.openBinderOnStartup,
    nativeExplorerEnabled:
      typeof r.nativeExplorerEnabled === 'boolean'
        ? r.nativeExplorerEnabled
        : base.nativeExplorerEnabled,
    themeDensity: r.themeDensity === 'compact' ? 'compact' : 'comfortable',
    themeEnabled:
      typeof r.themeEnabled === 'boolean' ? r.themeEnabled : base.themeEnabled,
    themeSkin: r.themeSkin === 'parchment' ? 'parchment' : 'default',
    themeDesk: (
      ['stack', 'island', 'seam', 'off'] as ThemeDesk[]
    ).includes(r.themeDesk as ThemeDesk)
      ? (r.themeDesk as ThemeDesk)
      : base.themeDesk,
    paperLines:
      typeof r.paperLines === 'boolean' ? r.paperLines : base.paperLines,
    motionEffects:
      typeof r.motionEffects === 'boolean'
        ? r.motionEffects
        : base.motionEffects,
    coverEnabled:
      typeof r.coverEnabled === 'boolean' ? r.coverEnabled : base.coverEnabled,
    immersiveCabinEnabled:
      typeof r.immersiveCabinEnabled === 'boolean'
        ? r.immersiveCabinEnabled
        : base.immersiveCabinEnabled,
    aiEnabled: typeof r.aiEnabled === 'boolean' ? r.aiEnabled : base.aiEnabled,
    mcpServers: asMcpServers(r.mcpServers),
    updateNotify:
      typeof r.updateNotify === 'boolean' ? r.updateNotify : base.updateNotify,
    updateFeedUrl:
      typeof r.updateFeedUrl === 'string' ? r.updateFeedUrl : base.updateFeedUrl,
    updateAvailable: (() => {
      const u = r.updateAvailable as PluginData['updateAvailable']
      if (
        u &&
        typeof u === 'object' &&
        typeof u.version === 'string' &&
        u.version
      ) {
        return {
          version: u.version,
          notes: typeof u.notes === 'string' ? u.notes : '',
          checkedOn:
            typeof u.checkedOn === 'string'
              ? u.checkedOn
              : localDateKey(),
        }
      }
      return null
    })(),
    settingsPage: asSettingsPage(r.settingsPage),
    diveProfileEngine: 'chartjs',
    license: (() => {
      const l = r.license as PluginData['license']
      if (!l || typeof l !== 'object') return null
      const verifiedAt =
        typeof l.verifiedAt === 'number' && Number.isFinite(l.verifiedAt)
          ? l.verifiedAt
          : 0
      const endpoint = typeof l.endpoint === 'string' ? l.endpoint.trim() : ''
      const keyRef = typeof l.keyRef === 'string' ? l.keyRef.trim() : ''
      // 三者缺一就不是一条可用记录 —— 当作没激活过。
      if (!verifiedAt || !endpoint || !keyRef) return null
      const rejectedAt =
        typeof l.rejectedAt === 'number' && Number.isFinite(l.rejectedAt)
          ? l.rejectedAt
          : undefined
      return { verifiedAt, endpoint, keyRef, ...(rejectedAt ? { rejectedAt } : {}) }
    })(),
    version: 4,
  }
}
