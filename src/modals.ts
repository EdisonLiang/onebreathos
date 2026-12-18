import { Modal, Notice, Setting, requestUrl } from 'obsidian'
import { onAsync } from './async'
import { localDateKey } from './frontmatter'
import {
  LEVEL_SKILL_POINTS,
  cardFromAbility,
  kindLabel,
  skillFamilyLabel,
  type AbilityPoint,
  type LessonTemplate,
  type LevelSkillPoint,
  type TemplateCard,
} from './abilityPoints'
import { settingsPageLabel, t } from './i18n'
import {
  createAbilityNote,
  createProjectNote,
  createSessionNote,
  createTemplateNote,
  hatchFeelingNote,
  loadAbilityLibrary,
  loadTemplates,
  updateProjectNote,
  writeSessionFromTemplate,
} from './notes'
import type FreedivingOsPlugin from './main'
import type { FoDiveLog } from './diveLog'
import {
  deleteDiveLogNote,
  enrichDiveWeather,
  linkDiveLogNote,
  updateDiveLocation,
} from './diveLog'
import {
  bindTileHardening,
  getLeaflet,
  hardenAllTiles,
  type FoLeafletMap,
} from './leafletBoot'
import { renderLicensePanel } from './licenseUi'
import type { FoFeeling, FoProject } from './types'
import {
  PROJECT_TYPES,
  SETTINGS_PAGES,
  type ProjectStartFlow,
  type ProjectType,
  type TrainingType,
} from './types'
import { defaultPlan, trainingTypeLabel } from './trainingTypes'

/* ---------- Lesson card modal ---------- */

export class LessonCardModal extends Modal {
  private pane: 'list' | 'create' = 'list'
  private templates: LessonTemplate[] = []
  private selectedId = ''
  private library: AbilityPoint[] = []
  private draftTitle = ''
  private draftBlurb = ''
  private draftCards: TemplateCard[] = []
  private newPoint: {
    kind: 'skill' | 'assess'
    title: string
    detail: string
  } | null = null
  /** First level and its first family start open; the rest start folded. */
  private openSkillGroups = new Set<string>()
  private skillGroupsSeeded = false
  private pickedSkillIds = new Set<string>()
  private plugin: FreedivingOsPlugin
  private startOnCreate: boolean

  constructor(plugin: FreedivingOsPlugin, opts?: { create?: boolean }) {
    super(plugin.app)
    this.plugin = plugin
    this.startOnCreate = !!opts?.create
  }

  async onOpen() {
    this.modalEl.addClass('fo-lesson-card-modal')
    this.pane = this.startOnCreate ? 'create' : 'list'
    this.templates = loadTemplates(this.app)
    this.selectedId = this.templates[0]?.id ?? ''
    this.library = loadAbilityLibrary(this.app)
    this.render()
  }

  onClose() {
    this.contentEl.empty()
  }

  private active(): LessonTemplate | null {
    return (
      this.templates.find((t) => t.id === this.selectedId) ??
      this.templates[0] ??
      null
    )
  }

  private render() {
    const { contentEl } = this
    const skillScroll =
      contentEl.querySelector<HTMLElement>('.fo-lib .fo-lib-list')?.scrollTop ?? 0
    contentEl.empty()
    contentEl.addClass('fo-lesson-card')
    this.modalEl.toggleClass('fo-lesson-card-modal--apply', this.pane === 'list')
    this.modalEl.toggleClass(
      'fo-lesson-card-modal--create',
      this.pane === 'create',
    )
    contentEl.removeClass('fo-theme-night')

    const head = contentEl.createDiv({ cls: 'fo-modal-head' })
    const titles = head.createDiv({ cls: 'fo-modal-titles' })
    titles.createDiv({
      cls: 'fo-eyebrow',
      text:
        this.pane === 'create'
          ? '新建课卡模版 · 能力点'
          : '课卡模版 · 技巧点 / 考核点',
    })
    titles.createEl('h2', {
      text:
        this.pane === 'create' ? '组合能力点生成模版' : '套用自定义课卡模版',
    })
    head
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: '关闭',
        attr: { type: 'button' },
      })
      .addEventListener('click', () => this.close())

    if (this.pane === 'list') this.renderList(contentEl)
    else this.renderCreate(contentEl)
    const skillList = contentEl.querySelector<HTMLElement>('.fo-lib .fo-lib-list')
    if (skillList) skillList.scrollTop = skillScroll
  }

  private renderList(root: HTMLElement) {
    const body = root.createDiv({ cls: 'fo-apply-body' })
    body.createEl('p', {
      cls: 'fo-lede',
      text: '课卡模版由技巧点与考核点组成。套用写入当前项目课次（或新建课次）。',
    })
    const toolbar = body.createDiv({ cls: 'fo-toolbar' })
    toolbar
      .createEl('button', {
        cls: 'fo-btn fo-btn-primary',
        text: '新建课卡模版',
        attr: { type: 'button', 'data-create-template': '1' },
      })
      .addEventListener('click', () => {
        this.draftTitle = ''
        this.draftBlurb = ''
        this.draftCards = []
        this.pane = 'create'
        this.render()
      })

    body.createDiv({ cls: 'fo-apply-kicker', text: '选择课卡' })
    const list = body.createDiv({
      cls: 'fo-template-list',
      attr: { role: 'listbox', 'aria-label': '课卡模版' },
    })
    for (const t of this.templates) {
      const skillN = t.cards.filter((c) => c.kind === 'skill').length
      const assessN = t.cards.filter((c) => c.kind === 'assess').length
      const selected = t.id === this.selectedId
      const card = list.createEl('button', {
        cls: 'fo-template-card' + (selected ? ' is-selected' : ''),
        attr: {
          type: 'button',
          role: 'option',
          'aria-selected': String(selected),
          'data-custom-template': t.id,
        },
      })
      card.createSpan({ cls: 'fo-label', text: t.title })
      card.createSpan({
        cls: 'fo-depth',
        text: `${skillN} 技巧点 · ${assessN} 考核点`,
      })
      if (t.blurb && t.blurb !== `${skillN} 技巧点 · ${assessN} 考核点`) {
        card.createSpan({ cls: 'fo-blurb', text: t.blurb })
      }
      card.addEventListener('click', () => {
        this.selectedId = t.id
        this.render()
      })
    }

    const active = this.active()
    if (active) {
      const preview = body.createDiv({ cls: 'fo-preview' })
      const ph = preview.createDiv({ cls: 'fo-preview-head' })
      ph.createEl('strong', { text: active.title })
      if (active.blurb) ph.createSpan({ text: active.blurb })
      this.renderPreviewGroup(preview, 'skill', '技巧点', active.cards)
      this.renderPreviewGroup(preview, 'assess', '考核点', active.cards)
    }

    const foot = root.createDiv({ cls: 'fo-modal-foot' })
    foot
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: '取消',
        attr: { type: 'button' },
      })
      .addEventListener('click', () => this.close())
    const apply = foot.createEl('button', {
      cls: 'fo-btn fo-btn-primary',
      text: '生成',
      attr: { type: 'button', 'data-apply-custom': '1' },
    })
    apply.toggleAttribute('disabled', !active)
    apply.addEventListener('click', onAsync(async () => {
      if (!active) return
      const project = this.plugin.getActiveProject()
      if (!project) {
        new Notice('请先新建或选择训练项目')
        return
      }
      const existing = this.plugin.getActiveSession()
      try {
        const file = await writeSessionFromTemplate(
          this.app,
          project,
          active,
          existing,
        )
        if (!file) return
        await this.plugin.refreshFromVault()
        this.plugin.data.activeSessionId =
          this.plugin.sessions.find((s) => s.path === file.path)?.id ??
          this.plugin.data.activeSessionId
        await this.plugin.saveSettings()
        new Notice(`已套用课卡：${file.basename}`)
        void this.plugin.openRoom('desk')
        this.close()
      } catch (e) {
        console.error(e)
        new Notice('套用失败')
      }
    }))
  }

  private renderPreviewGroup(
    preview: HTMLElement,
    kind: 'skill' | 'assess',
    label: string,
    cards: TemplateCard[],
  ) {
    const groupCards = cards.filter((c) => c.kind === kind)
    const group = preview.createDiv({
      cls: `fo-preview-group fo-preview-group--${kind}`,
    })
    const gh = group.createDiv({ cls: 'fo-preview-group-head' })
    gh.createSpan({ cls: `fo-pill fo-pill--${kind}`, text: label })
    gh.createSpan({
      cls: 'fo-preview-count',
      text: `${groupCards.length} 张`,
    })
    if (!groupCards.length) {
      group.createDiv({ cls: 'fo-empty', text: `这张课卡还没有${label}。` })
      return
    }
    const ul = group.createEl('ul', { cls: 'fo-preview-cards' })
    for (const c of groupCards) {
      const li = ul.createEl('li')
      const main = li.createDiv({ cls: 'fo-preview-main' })
      main.createSpan({ cls: 'fo-ttl', text: c.title })
      const levelName = this.levelNameOnCard(c)
      if (!levelName) {
        const line = [c.modality, c.target].filter(Boolean).join(' · ')
        if (line) main.createSpan({ cls: 'fo-mod', text: line })
      }
    }
  }

  private renderCreate(root: HTMLElement) {
    root.createEl('p', {
      cls: 'fo-lede',
      text: '技巧点打磨动作，考核点对照门槛。',
    })
    const titleField = root.createDiv({ cls: 'fo-field' })
    titleField.createEl('label', { cls: 'fo-field-label', text: '模版名称' })
    const titleInput = titleField.createEl('input', {
      cls: 'fo-field-input',
      attr: {
        type: 'text',
        placeholder: '例如：均衡闸门日',
        'data-draft-title': '1',
      },
    })
    titleInput.value = this.draftTitle
    titleInput.addEventListener('input', () => {
      this.draftTitle = titleInput.value
    })

    const blurbField = root.createDiv({ cls: 'fo-field' })
    blurbField.createEl('label', { cls: 'fo-field-label', text: '简介（可选）' })
    const blurbInput = blurbField.createEl('input', {
      cls: 'fo-field-input',
      attr: { type: 'text', placeholder: '一句话说明这堂课卡' },
    })
    blurbInput.value = this.draftBlurb
    blurbInput.addEventListener('input', () => {
      this.draftBlurb = blurbInput.value
    })

    const compose = root.createDiv({
      cls: 'fo-compose',
      attr: { 'data-ability-compose': '1' },
    })
    const libs = compose.createDiv({ cls: 'fo-libraries' })
    this.renderLib(
      libs,
      'skill',
      '技巧点',
      '运动技巧 · 心理技术',
      this.library.filter((p) => p.kind === 'skill'),
    )
    this.renderLib(
      libs,
      'assess',
      '考核点',
      '门槛对照',
      this.library.filter((p) => p.kind === 'assess'),
    )

    const draft = compose.createDiv({ cls: 'fo-draft' })
    const dh = draft.createDiv({ cls: 'fo-draft-head' })
    dh.createSpan({ text: `已加入 · ${this.draftCards.length} 卡` })
    if (!this.draftCards.length) {
      draft.createDiv({
        cls: 'fo-empty',
        text: '点级别或运动技巧整组加入，也可勾选技巧点后加入课卡。',
      })
    } else {
      const ol = draft.createEl('ol', { cls: 'fo-draft-list' })
      this.draftCards.forEach((c, i) => {
        const li = ol.createEl('li', {
          cls: `fo-draft-item fo-draft-item--${c.kind}`,
        })
        li.createSpan({
          cls: `fo-pill fo-pill--${c.kind}`,
          text: kindLabel(c.kind),
        })
        li.createSpan({ cls: 'fo-draft-title', text: c.title })
        // 课程内容与完成条件都跟着这一堂课走 —— 能力点自带的是通用版本，
        // 拼课卡时按这次课改，别让教练每次都去改能力点。
        const detail = li.createDiv({ cls: 'fo-draft-detail' })
        detail.createEl('label', {
          cls: 'fo-field-label',
          text: '课程内容',
          attr: { 'data-draft-detail-label': '1' },
        })
        const detailInput = detail.createEl('textarea', {
          cls: 'fo-field-input fo-draft-detail-input',
          attr: { rows: '2', 'data-draft-detail': '1' },
        })
        detailInput.value = c.detail ?? ''
        detailInput.addEventListener('input', () => {
          this.draftCards = this.draftCards.map((card, idx) =>
            idx === i ? { ...card, detail: detailInput.value } : card,
          )
        })
        const crit = li.createDiv({ cls: 'fo-draft-criterion' })
        crit.createEl('label', {
          cls: 'fo-field-label',
          text: '完成条件',
          attr: { 'data-draft-criterion-label': '1' },
        })
        const critInput = crit.createEl('input', {
          cls: 'fo-field-input',
          attr: {
            type: 'text',
            placeholder: '达到什么算完成',
            'data-draft-criterion': '1',
          },
        })
        critInput.value = c.state_criterion ?? ''
        critInput.addEventListener('input', () => {
          this.draftCards = this.draftCards.map((card, idx) =>
            idx === i
              ? { ...card, state_criterion: critInput.value }
              : card,
          )
        })
        li.createEl('button', {
          cls: 'fo-btn fo-btn-ghost fo-draft-remove',
          text: '移除',
        }).addEventListener('click', () => {
          this.draftCards = this.draftCards.filter((_, idx) => idx !== i)
          this.render()
        })
      })
    }

    const foot = root.createDiv({ cls: 'fo-modal-foot' })
    foot
      .createEl('button', { cls: 'fo-btn fo-btn-ghost', text: '返回列表' })
      .addEventListener('click', () => {
        this.pane = 'list'
        this.render()
      })
    const save = foot.createEl('button', {
      cls: 'fo-btn fo-btn-primary',
      text: '保存课卡模版',
      attr: { 'data-save-template': '1' },
    })
    save.toggleAttribute('disabled', this.draftCards.length === 0)
    save.addEventListener('click', onAsync(async () => {
      if (!this.draftCards.length) return
      const file = await createTemplateNote(this.app, {
        title: this.draftTitle,
        blurb: this.draftBlurb,
        cards: this.draftCards,
      })
      if (!file) return
      new Notice(`已保存：${file.basename}`)
      this.templates = loadTemplates(this.app)
      this.selectedId =
        this.templates.find((t) => t.path === file.path)?.id ??
        this.templates[0]?.id ??
        ''
      this.pane = 'list'
      this.render()
    }))
  }

  private renderLib(
    parent: HTMLElement,
    kind: 'skill' | 'assess',
    label: string,
    sub: string,
    points: AbilityPoint[],
  ) {
    const section = parent.createEl('section', { cls: 'fo-lib' })
    const h = section.createEl('h3', { cls: 'fo-lib-title' })
    h.createSpan({ cls: `fo-pill fo-pill--${kind}`, text: label })
    h.createSpan({ cls: 'fo-lib-sub', text: sub })
    const createBtn = section.createEl('button', {
      cls: 'fo-btn fo-btn-ghost fo-lib-new',
      text: kind === 'skill' ? '新建技巧点' : '新建考核点',
      attr: { type: 'button', 'data-new-ability': kind },
    })
    createBtn.addEventListener('click', () => {
      this.newPoint =
        this.newPoint?.kind === kind
          ? null
          : { kind, title: '', detail: '' }
      this.render()
    })
    if (this.newPoint?.kind === kind) this.renderNewPoint(section, kind)
    if (kind === 'skill') {
      const n = this.pickedSkillIds.size
      const addPicked = section.createEl('button', {
        cls: 'fo-btn fo-btn-primary fo-skill-add',
        text: n ? `加入课卡 · ${n}` : '加入课卡',
        attr: { type: 'button', 'data-add-skills': '1' },
      })
      addPicked.toggleAttribute('disabled', n === 0)
      addPicked.addEventListener('click', () => this.addPickedSkills())
    }
    const ul = section.createEl('ul', { cls: 'fo-lib-list' })
    if (kind === 'skill') this.renderLevelSkills(ul)
    const levelIds = new Set(LEVEL_SKILL_POINTS.map((p) => p.id))
    for (const ap of points.filter((p) => !levelIds.has(p.id))) {
      this.renderAbilityButton(ul.createEl('li'), ap, kind === 'skill')
    }
  }

  private renderLevelSkills(ul: HTMLElement) {
    this.seedSkillGroups()
    let school = ''
    let level = ''
    let family = ''
    let levelOpen = false
    let familyOpen = false
    for (const ap of LEVEL_SKILL_POINTS) {
      if (ap.school !== school) {
        school = ap.school
        level = ''
        family = ''
        const schoolLi = ul.createEl('li', { cls: 'fo-level-school' })
        schoolLi.setText(school === 'AIDA' ? 'AIDA' : 'Molchanovs')
      }
      if (ap.level !== level) {
        level = ap.level
        family = ''
        const key = `level:${ap.school}:${ap.level}`
        levelOpen = this.openSkillGroups.has(key)
        this.renderSkillGroupToggle(ul, 'fo-level-name', ap.level, key, levelOpen)
      }
      if (!levelOpen) continue
      if (ap.family !== family) {
        family = ap.family
        const key = `family:${ap.school}:${ap.level}:${ap.family}`
        familyOpen = this.openSkillGroups.has(key)
        this.renderSkillGroupToggle(
          ul,
          'fo-level-family',
          skillFamilyLabel(ap.family),
          key,
          familyOpen,
        )
      }
      if (!familyOpen) continue
      const li = ul.createEl('li')
      this.renderAbilityButton(li, ap, true)
    }
  }

  private seedSkillGroups() {
    if (this.skillGroupsSeeded) return
    this.skillGroupsSeeded = true
    const first = LEVEL_SKILL_POINTS[0]
    if (!first) return
    this.openSkillGroups.add(`level:${first.school}:${first.level}`)
    this.openSkillGroups.add(
      `family:${first.school}:${first.level}:${first.family}`,
    )
  }

  private renderSkillGroupToggle(
    ul: HTMLElement,
    cls: string,
    text: string,
    key: string,
    open: boolean,
  ) {
    const li = ul.createEl('li', { cls: `fo-level-row ${cls}` })
    const caret = li.createEl('button', {
      cls: 'fo-level-caret-btn',
      attr: {
        type: 'button',
        'aria-expanded': open ? 'true' : 'false',
        'aria-label': open ? '收起' : '展开',
        'data-skill-group': key,
      },
    })
    caret.setText(open ? '▾' : '▸')
    caret.addEventListener('click', () => {
      if (this.openSkillGroups.has(key)) this.openSkillGroups.delete(key)
      else {
        this.openSkillGroups.add(key)
        if (key.startsWith('level:')) this.openFirstFamily(key)
      }
      this.render()
    })
    const add = li.createEl('button', {
      cls: 'fo-level-add',
      attr: { type: 'button', 'data-add-group': key },
    })
    add.createSpan({ text })
    add.createSpan({ cls: 'fo-level-add-hint', text: '加入' })
    add.addEventListener('click', () => {
      this.addAbilities(this.pointsInGroup(key))
    })
  }

  private pointsInGroup(key: string): LevelSkillPoint[] {
    const [, school, level, family] = key.split(':')
    return LEVEL_SKILL_POINTS.filter(
      (ap) =>
        ap.school === school &&
        ap.level === level &&
        (key.startsWith('level:') || ap.family === family),
    )
  }

  private addAbilities(points: AbilityPoint[]) {
    const have = new Set(this.draftCards.map((c) => c.abilityPointId || c.id))
    const next = points.filter((p) => !have.has(p.id))
    if (!next.length) {
      new Notice('这些技巧点已经在课卡里')
      return
    }
    this.draftCards = [...this.draftCards, ...next.map(cardFromAbility)]
    for (const p of next) this.pickedSkillIds.delete(p.id)
    this.render()
  }

  private addPickedSkills() {
    const points = [...this.pickedSkillIds]
      .map(
        (id) =>
          LEVEL_SKILL_POINTS.find((p) => p.id === id) ??
          this.library.find((p) => p.id === id),
      )
      .filter((p): p is AbilityPoint => !!p)
    this.addAbilities(points)
  }

  private levelNameOnCard(ap: { id?: string; abilityPointId?: string }): boolean {
    const id = ap.abilityPointId || ap.id || ''
    return LEVEL_SKILL_POINTS.some((p) => p.id === id)
  }

  private openFirstFamily(levelKey: string) {
    const [, school, level] = levelKey.split(':')
    const prefix = `family:${school}:${level}:`
    for (const key of this.openSkillGroups) {
      if (key.startsWith(prefix)) return
    }
    const first = LEVEL_SKILL_POINTS.find(
      (ap) => ap.school === school && ap.level === level,
    )
    if (first) this.openSkillGroups.add(`${prefix}${first.family}`)
  }

  private renderAbilityButton(li: HTMLElement, ap: AbilityPoint, pick = false) {
    const picked = pick && this.pickedSkillIds.has(ap.id)
    const btn = li.createEl('button', {
      cls: `fo-lib-card fo-lib-card--${ap.kind}${picked ? ' is-picked' : ''}`,
      attr: {
        type: 'button',
        'data-ability-id': ap.id,
        'aria-pressed': picked ? 'true' : 'false',
      },
    })
    btn.createSpan({ cls: 'fo-lib-card-title', text: ap.title })
    if (ap.detail) btn.createSpan({ cls: 'fo-lib-card-detail', text: ap.detail })
    const meta = this.levelNameOnCard(ap)
      ? ''
      : [ap.modality, ap.duration].filter(Boolean).join(' · ')
    if (meta) btn.createSpan({ cls: 'fo-lib-card-meta', text: meta })
    btn.addEventListener('click', () => {
      if (pick) {
        if (this.pickedSkillIds.has(ap.id)) this.pickedSkillIds.delete(ap.id)
        else this.pickedSkillIds.add(ap.id)
        this.render()
        return
      }
      this.draftCards = [...this.draftCards, cardFromAbility(ap)]
      this.render()
    })
  }

  private renderNewPoint(section: HTMLElement, kind: 'skill' | 'assess') {
    const form = section.createEl('form', { cls: 'fo-lib-new-form' })
    const title = form.createEl('input', {
      cls: 'fo-field-input',
      attr: {
        type: 'text',
        placeholder: kind === 'skill' ? '技巧点名称' : '考核点名称',
        'data-new-ability-title': kind,
      },
    })
    title.value = this.newPoint?.title ?? ''
    title.addEventListener('input', () => {
      if (this.newPoint) this.newPoint.title = title.value
    })
    const detail = form.createEl('textarea', {
      cls: 'fo-field-input',
      attr: { rows: '2', placeholder: '说明' },
    })
    detail.value = this.newPoint?.detail ?? ''
    detail.addEventListener('input', () => {
      if (this.newPoint) this.newPoint.detail = detail.value
    })
    const row = form.createDiv({ cls: 'fo-lib-new-actions' })
    row
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: '取消',
        attr: { type: 'button' },
      })
      .addEventListener('click', () => {
        this.newPoint = null
        this.render()
      })
    row.createEl('button', {
      cls: 'fo-btn fo-btn-primary',
      text: '创建',
      attr: { type: 'submit' },
    })
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      const draft = this.newPoint
      if (!draft || !draft.title.trim()) {
        new Notice(kind === 'skill' ? '先写技巧点名称' : '先写考核点名称')
        return
      }
      void createAbilityNote(this.app, draft).then((created) => {
        if (!created) return
        this.library = loadAbilityLibrary(this.app)
        this.plugin.abilityLibrary = this.library
        this.newPoint = null
        new Notice(`已新建：${created.title}`)
        this.render()
      })
    })
    window.setTimeout(() => title.focus(), 30)
  }
}

/* ---------- Project create ---------- */

export class ProjectModal extends Modal {
  private plugin: FreedivingOsPlugin
  private title = ''
  private projectType: ProjectType = 'AIDA3'
  private startFlow: ProjectStartFlow = '课程'
  private periodWeeks = ''
  private startDate = ''
  private endDate = ''
  private editing: FoProject | null = null

  constructor(plugin: FreedivingOsPlugin, opts?: { project?: FoProject | null }) {
    super(plugin.app)
    this.plugin = plugin
    this.editing = opts?.project ?? null
    if (this.editing) {
      this.title = this.editing.title
      this.projectType = this.editing.project_type
      this.startFlow = this.editing.start_flow
      this.periodWeeks =
        this.editing.period_weeks != null
          ? String(this.editing.period_weeks)
          : ''
      this.startDate = this.editing.start_date ?? ''
      this.endDate = this.editing.end_date ?? ''
    }
  }

  onOpen() {
    const { contentEl } = this
    contentEl.empty()
    contentEl.addClass('fo-simple-modal')
    contentEl.createEl('h2', {
      text: this.editing ? t('training.edit') : t('modals.newProject'),
    })
    contentEl.createEl('p', {
      cls: 'fo-lede',
      text: this.editing
        ? t('training.periodHint')
        : t('modals.newProjectHint'),
    })

    new Setting(contentEl).setName(t('modals.projectName')).addText((inp) => {
      inp.setPlaceholder('AIDA3')
      inp.setValue(this.title)
      inp.onChange((v) => {
        this.title = v
      })
    })

    new Setting(contentEl).setName(t('modals.type')).addDropdown((d) => {
      for (const pt of PROJECT_TYPES) d.addOption(pt, pt)
      d.setValue(this.projectType)
      d.onChange((v) => {
        this.projectType = v as ProjectType
      })
    })

    // Vault still stores Chinese start_flow keys; UI shows locale labels.
    const flows: [ProjectStartFlow, string][] = [
      ['课程', t('modals.startCourse')],
      ['专项训练', t('modals.startSpecial')],
      ['长期训练', t('modals.startLong')],
    ]
    new Setting(contentEl).setName(t('modals.startFlow')).addDropdown((d) => {
      for (const [value, label] of flows) d.addOption(value, label)
      d.setValue(this.startFlow)
      d.onChange((v) => {
        this.startFlow = v as ProjectStartFlow
      })
    })

    /* ---- 周期：持续周数 + 起止日期 ---- */
    new Setting(contentEl)
      .setName(t('training.periodWeeks'))
      .setDesc(t('training.periodWeeksHint'))
      .addText((inp) => {
        inp.setPlaceholder('12')
        inp.setValue(this.periodWeeks)
        inp.onChange((v) => {
          this.periodWeeks = v
        })
      })
    new Setting(contentEl)
      .setName(t('training.startDate'))
      .addText((inp) => {
        inp.inputEl.type = 'date'
        inp.setValue(this.startDate)
        inp.onChange((v) => {
          this.startDate = v
        })
      })
    new Setting(contentEl)
      .setName(t('training.endDate'))
      .addText((inp) => {
        inp.inputEl.type = 'date'
        inp.setValue(this.endDate)
        inp.onChange((v) => {
          this.endDate = v
        })
      })

    new Setting(contentEl)
      .addButton((b) =>
        b.setButtonText(t('modals.cancel')).onClick(() => this.close()),
      )
      .addButton((b) =>
        b
          .setButtonText(
            this.editing ? t('training.save') : t('modals.create'),
          )
          .setCta()
          .onClick(async () => {
            const weeks = Number.parseInt(this.periodWeeks.trim(), 10)
            const period_weeks = Number.isFinite(weeks) && weeks > 0 ? weeks : null
            const start_date = this.startDate.trim() || null
            const end_date = this.endDate.trim() || null
            if (this.editing) {
              const ok = await updateProjectNote(this.app, this.editing, {
                title: this.title.trim() || this.editing.title,
                project_type: this.projectType,
                start_flow: this.startFlow,
                period_weeks,
                start_date,
                end_date,
              })
              if (!ok) {
                new Notice(t('training.saveFailed'))
                return
              }
              await this.plugin.refreshFromVault()
              new Notice(t('training.saved', { name: this.title }))
              this.plugin.rerenderOs()
              this.close()
              return
            }
            const project = await createProjectNote(this.app, {
              title: this.title,
              project_type: this.projectType,
              start_flow: this.startFlow,
              period_weeks: period_weeks ?? undefined,
              start_date: start_date ?? undefined,
              end_date: end_date ?? undefined,
            })
            if (!project) return
            await this.plugin.refreshFromVault()
            this.plugin.data.activeProjectId = project.id
            await this.plugin.saveSettings()
            new Notice(t('project.created', { name: project.title }))
            this.plugin.rerenderOs()
            this.close()
          }),
      )
  }
}

/* ---------- 新建课次（选训练类型） ---------- */

export class NewSessionModal extends Modal {
  private plugin: FreedivingOsPlugin
  private title = ''
  private note = ''
  private trainingType: TrainingType = 'land'
  private date = ''
  private projectId = ''

  constructor(plugin: FreedivingOsPlugin) {
    super(plugin.app)
    this.plugin = plugin
    this.date = localDateKey()
    this.title = t('project.newSession', { date: this.date })
    this.projectId = plugin.getActiveProject()?.id ?? ''
  }

  onOpen() {
    this.modalEl.addClass('fo-new-card-modal')
    this.titleEl.setText('新建课卡')
    const { contentEl } = this
    contentEl.empty()
    contentEl.addClass('fo-new-card')

    const form = contentEl.createEl('form', { cls: 'fo-new-card-form' })
    const name = this.field(form, '课次名', 'is-wide fo-new-card-name')
    const titleInput = name.createEl('input', {
      attr: { type: 'text', name: 'title', value: this.title },
    })
    titleInput.addEventListener('input', () => {
      this.title = titleInput.value
    })

    const about = this.field(form, '说明', 'is-wide')
    const noteInput = about.createEl('textarea', {
      attr: { name: 'note', rows: '3' },
    })
    noteInput.addEventListener('input', () => {
      this.note = noteInput.value
    })

    const typeField = this.field(form, '类型')
    const typeSelect = typeField.createEl('select', { attr: { name: 'type' } })
    for (const type of ['land', 'pool', 'deep'] as const) {
      typeSelect.createEl('option', {
        text: trainingTypeLabel(type),
        attr: { value: type },
      })
    }
    typeSelect.value = this.trainingType
    typeSelect.addEventListener('change', () => {
      this.trainingType = typeSelect.value as TrainingType
    })

    const dateField = this.field(form, '日期')
    const dateInput = dateField.createEl('input', {
      attr: { type: 'date', name: 'date', value: this.date },
    })
    dateInput.addEventListener('input', () => {
      this.date = dateInput.value
    })

    const projectField = this.field(form, '当前项目', 'is-wide')
    const projectSelect = projectField.createEl('select', {
      attr: { name: 'project' },
    })
    const projects = this.plugin.projects.filter((p) => p.status !== 'archived')
    if (!projects.length) {
      projectSelect.createEl('option', {
        text: '先新建项目',
        attr: { value: '' },
      })
    }
    for (const project of projects) {
      projectSelect.createEl('option', {
        text: project.title,
        attr: { value: project.id },
      })
    }
    if (this.projectId) projectSelect.value = this.projectId
    projectSelect.addEventListener('change', () => {
      this.projectId = projectSelect.value
    })

    const actions = form.createDiv({ cls: 'fo-new-card-actions is-wide' })
    const submit = actions.createEl('button', {
      cls: 'fo-new-card-create',
      text: '创建',
      attr: { type: 'submit' },
    })
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      submit.disabled = true
      void this.create().finally(() => {
        submit.disabled = false
      })
    })
    window.setTimeout(() => titleInput.focus(), 30)
  }

  private field(
    form: HTMLElement,
    label: string,
    cls = '',
  ): HTMLLabelElement {
    const row = form.createEl('label', { cls })
    row.createEl('span', { text: label })
    return row
  }

  private async create() {
    const project =
      this.plugin.projects.find((p) => p.id === this.projectId) ?? null
    if (!project) {
      new Notice(t('project.pickFirst'))
      return
    }
    const file = await createSessionNote(this.app, project, {
      title: this.title,
      date: this.date,
      scene_goal: this.note.trim() || undefined,
      training_type: this.trainingType,
      plan: defaultPlan(this.trainingType),
    })
    if (!file) return
    this.plugin.data.activeProjectId = project.id
    await this.plugin.refreshFromVault()
    const sess = this.plugin.sessions.find((s) => s.path === file.path)
    if (sess) this.plugin.data.activeSessionId = sess.id
    await this.plugin.saveSettings()
    new Notice(t('project.created', { name: file.basename }))
    this.plugin.rerenderOs()
    this.close()
    void this.plugin.openRoom('desk')
  }
}

/* ---------- Switch project ---------- */

export class SwitchProjectModal extends Modal {
  constructor(private plugin: FreedivingOsPlugin) {
    super(plugin.app)
  }

  onOpen() {
    const { contentEl } = this
    contentEl.empty()
    contentEl.addClass('fo-simple-modal')
    contentEl.createEl('h2', { text: t('modals.switchProject') })
    const projects = this.plugin.projects
    if (!projects.length) {
      contentEl.createEl('p', { text: t('modals.noProjects') })
    }
    for (const p of projects) {
      const row = contentEl.createDiv({ cls: 'fo-switch-row' })
      const radio = row.createEl('input', {
        attr: { type: 'radio', name: 'fo-project', value: p.id },
      })
      if (p.id === this.plugin.data.activeProjectId) radio.checked = true
      row.createSpan({
        text: `${p.title} · ${p.project_type} · ${p.start_flow}`,
      })
      radio.addEventListener('change', () => {
        this.plugin.data.activeProjectId = p.id
      })
    }
    new Setting(contentEl)
      .addButton((b) =>
        b.setButtonText(t('modals.newProject')).onClick(() => {
          this.close()
          new ProjectModal(this.plugin).open()
        }),
      )
      .addButton((b) =>
        b
          .setButtonText(t('project.switch'))
          .setCta()
          .onClick(async () => {
            await this.plugin.saveSettings()
            this.plugin.rerenderOs()
            this.close()
          }),
      )
  }
}

/* ---------- Confirm delete dive log ---------- */

export class DiveLogDeleteModal extends Modal {
  constructor(
    private plugin: FreedivingOsPlugin,
    private dive: FoDiveLog,
  ) {
    super(plugin.app)
  }

  onOpen() {
    const { contentEl, modalEl } = this
    contentEl.empty()
    modalEl.addClass('fo-dive-delete-modal')
    contentEl.addClass('fo-simple-modal')
    contentEl.createEl('h2', { text: t('diveLogs.deleteTitle') })
    contentEl.createEl('p', {
      cls: 'fo-lede',
      text: t('diveLogs.deleteConfirm', { title: this.dive.title }),
    })
    contentEl.createEl('p', {
      cls: 'fo-muted',
      text: this.dive.path,
    })
    const row = contentEl.createDiv({ cls: 'fo-modal-actions' })
    row
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: t('diveLogs.deleteCancel'),
        attr: { type: 'button' },
      })
      .addEventListener('click', () => this.close())
    row
      .createEl('button', {
        cls: 'fo-btn fo-btn-danger',
        text: t('diveLogs.deleteConfirmBtn'),
        attr: { type: 'button', 'data-fo-dive-delete-confirm': '1' },
      })
      .addEventListener('click', () => {
        void this.confirmDelete()
      })
  }

  private async confirmDelete() {
    try {
      const ok = await deleteDiveLogNote(this.plugin.app, this.dive.path)
      if (!ok) {
        new Notice(t('diveLogs.deleteFailed'))
        return
      }
      if (this.plugin.diveLogFocusPath === this.dive.path) {
        this.plugin.diveLogFocusPath = null
      }
      await this.plugin.refreshFromVault()
      this.plugin.rerenderOs()
      new Notice(t('diveLogs.deleted', { title: this.dive.title }))
      this.close()
    } catch (e) {
      console.error(e)
      new Notice(t('diveLogs.deleteFailed'))
    }
  }
}

/* ---------- Link dive log ↔ training session / project ---------- */

export class DiveLogLinkModal extends Modal {
  private projectId: string | null
  private sessionId: string | null

  constructor(
    private plugin: FreedivingOsPlugin,
    private dive: FoDiveLog,
  ) {
    super(plugin.app)
    this.projectId =
      dive.projectId || plugin.getActiveProject()?.id || null
    this.sessionId =
      dive.sessionId ||
      plugin.getActiveSession()?.id ||
      plugin.sessions.find((s) => s.date === dive.date)?.id ||
      null
  }

  onOpen() {
    this.modalEl.addClass('fo-dive-link-modal')
    this.render()
  }

  onClose() {
    this.contentEl.empty()
  }

  private render() {
    const { contentEl } = this
    contentEl.empty()
    contentEl.addClass('fo-simple-modal')
    contentEl.createDiv({ cls: 'fo-eyebrow', text: t('diveLogs.linkEyebrow') })
    contentEl.createEl('h2', { text: t('diveLogs.linkTitle') })
    contentEl.createEl('p', {
      cls: 'fo-lede',
      text: this.dive.title,
    })
    contentEl.createEl('p', {
      cls: 'fo-muted',
      text: t('diveLogs.linkLede'),
    })

    const projects = this.plugin.projects
    new Setting(contentEl)
      .setName(t('diveLogs.linkProject'))
      .addDropdown((dd) => {
        dd.addOption('', t('diveLogs.linkNone'))
        for (const p of projects) {
          dd.addOption(p.id, p.title)
        }
        dd.setValue(this.projectId ?? '')
        dd.onChange((v) => {
          this.projectId = v || null
          if (
            this.sessionId &&
            !this.plugin.sessions.some(
              (s) =>
                s.id === this.sessionId &&
                (!this.projectId || s.project_id === this.projectId),
            )
          ) {
            this.sessionId = null
          }
          this.render()
        })
      })

    const sessions = this.plugin.sessions.filter(
      (s) => !this.projectId || s.project_id === this.projectId,
    )
    new Setting(contentEl)
      .setName(t('diveLogs.linkSession'))
      .addDropdown((dd) => {
        dd.addOption('', t('diveLogs.linkNone'))
        for (const s of sessions) {
          dd.addOption(s.id, `${s.date} · ${s.title}`)
        }
        dd.setValue(this.sessionId ?? '')
        dd.onChange((v) => {
          this.sessionId = v || null
          if (v) {
            const sess = this.plugin.sessions.find((x) => x.id === v)
            if (sess) this.projectId = sess.project_id
          }
        })
      })

    const row = contentEl.createDiv({ cls: 'fo-modal-actions' })
    row
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: t('diveLogs.linkCancel'),
        attr: { type: 'button' },
      })
      .addEventListener('click', () => this.close())
    row
      .createEl('button', {
        cls: 'fo-btn fo-btn-primary',
        text: t('diveLogs.linkSave'),
        attr: { type: 'button', 'data-fo-dive-link-save': '1' },
      })
      .addEventListener('click', () => {
        void this.save()
      })
  }

  private async save() {
    try {
      const ok = await linkDiveLogNote(this.plugin.app, this.dive.path, {
        projectId: this.projectId,
        sessionId: this.sessionId,
      })
      if (!ok) {
        new Notice(t('diveLogs.linkFailed'))
        return
      }
      await this.plugin.refreshFromVault()
      this.plugin.rerenderOs()
      new Notice(
        this.sessionId
          ? t('diveLogs.linkSaved')
          : t('diveLogs.linkCleared'),
      )
      this.close()
    } catch (e) {
      console.error(e)
      new Notice(t('diveLogs.linkFailed'))
    }
  }
}

/* ---------- 水灵破壳门禁 ---------- */

export class FeelingHatchModal extends Modal {
  private sessionId = ''
  private isGlobal = false
  private track: 'motor' | 'ans' = 'ans'
  private error = ''

  constructor(
    private plugin: FreedivingOsPlugin,
    private feeling: FoFeeling,
  ) {
    super(plugin.app)
    this.sessionId =
      plugin.getActiveSession()?.id ?? plugin.sessions[0]?.id ?? ''
    this.track = feeling.track === 'motor' ? 'motor' : 'ans'
  }

  onOpen() {
    this.modalEl.addClass('fo-feeling-hatch-modal')
    this.render()
  }

  onClose() {
    this.contentEl.empty()
  }

  private render() {
    const { contentEl } = this
    contentEl.empty()
    contentEl.addClass('fo-simple-modal')
    contentEl.createDiv({ cls: 'fo-eyebrow', text: '破壳门禁' })
    contentEl.createEl('h2', { text: '挂上课次，再破壳' })
    contentEl.createEl('p', {
      cls: 'fo-hatch-quote',
      text: this.feeling.text,
    })

    const sessions = this.plugin.sessions
    new Setting(contentEl)
      .setName('关联课次')
      .addDropdown((dd) => {
        dd.addOption('', '选择课次…')
        for (const s of sessions) {
          const active =
            s.id === this.plugin.getActiveSession()?.id ? ' · 今日' : ''
          dd.addOption(s.id, `${s.date} · ${s.title}${active}`)
        }
        dd.setValue(this.isGlobal ? '' : this.sessionId)
        dd.setDisabled(this.isGlobal)
        dd.onChange((v) => {
          this.sessionId = v
          this.error = ''
        })
      })

    new Setting(contentEl).setName('全局感觉').addToggle((tg) => {
      tg.setValue(this.isGlobal).onChange((v) => {
        this.isGlobal = v
        this.render()
      })
      tg.toggleEl.setAttribute('aria-label', '全局感觉（不挂具体课次）')
    })
    new Setting(contentEl)
      .setName(t('dual.hatchTrack'))
      .addDropdown((dd) => {
        dd.addOption('ans', t('dual.hatchAns'))
        dd.addOption('motor', t('dual.hatchMotor'))
        dd.setValue(this.track)
        dd.onChange((v) => {
          this.track = v === 'motor' ? 'motor' : 'ans'
        })
      })
    contentEl.createEl('p', {
      cls: 'fo-muted',
      text: '勾选「全局感觉」则不挂具体课次。' + ' · ' + t('dual.poolDefault'),
    })

    if (!sessions.length && !this.isGlobal) {
      contentEl.createEl('p', {
        cls: 'fo-muted',
        text: '还没有课次——可先建课次，或勾选全局感觉。',
      })
    }
    if (this.error) {
      contentEl.createEl('p', {
        cls: 'fo-hatch-error',
        text: this.error,
        attr: { role: 'alert' },
      })
    }

    const row = contentEl.createDiv({ cls: 'fo-modal-actions' })
    row
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: '返回',
        attr: { type: 'button' },
      })
      .addEventListener('click', () => this.close())
    row
      .createEl('button', {
        cls: 'fo-btn fo-btn-primary',
        text: '破壳 · 用上',
        attr: { type: 'button', 'data-fo-feeling-hatch': '1' },
      })
      .addEventListener('click', () => {
        void this.confirm()
      })
  }

  private async confirm() {
    const result = await hatchFeelingNote(this.plugin.app, this.feeling, {
      session_id: this.isGlobal ? null : this.sessionId || null,
      is_global: this.isGlobal,
      track: this.track,
    })
    if (!result.ok) {
      this.error = result.reason
      this.render()
      return
    }
    await this.plugin.refreshFromVault()
    this.plugin.rerenderOs()
    new Notice(
      this.isGlobal
        ? `水灵破壳 · 全局${this.track === 'motor' ? '技巧' : '状态'}已用上`
        : `水灵破壳 · 已挂到课次（${this.track === 'motor' ? '动作' : '状态'}）`,
    )
    this.close()
  }
}

/* ---------- Settings modal — mirrors 一息 page tabs (quick access) ---------- */

export class SettingsModal extends Modal {
  constructor(private plugin: FreedivingOsPlugin) {
    super(plugin.app)
  }

  onOpen() {
    const { contentEl, modalEl } = this
    contentEl.empty()
    modalEl.addClass('fo-settings-modal')
    // Obsidian 的 addClass 不按空格拆 —— 多类名必须分开加
    contentEl.addClass('fo-simple-modal')
    contentEl.addClass('fo-plugin-settings-panel')
    contentEl.createEl('h2', { text: t('brandFull') })
    contentEl.createEl('p', {
      cls: 'fo-lede',
      text: t('settingsBlurb'),
    })

    const d = this.plugin.data
    const nav = contentEl.createEl('nav', {
      cls: 'fo-settings-pages',
      attr: { role: 'tablist' },
    })
    for (const p of SETTINGS_PAGES) {
      const tab = nav.createEl('button', {
        cls: 'fo-settings-page-tab',
        text: settingsPageLabel(p.id),
        attr: {
          type: 'button',
          role: 'tab',
          'aria-selected': String(d.settingsPage === p.id),
        },
      })
      tab.addEventListener('click', onAsync(async () => {
        d.settingsPage = p.id
        await this.plugin.saveSettings()
        this.onOpen()
      }))
    }

    const panel = contentEl.createDiv({ cls: 'fo-settings-page' })
    if (d.settingsPage === 'general') {
      panel.createEl('h3', { text: '启动与数据' })
      new Setting(panel).setName('显示名').addText((t2) => {
        t2.setValue(d.displayName)
        t2.setPlaceholder(t('brand'))
        t2.onChange(async (v) => {
          d.displayName = v.trim()
          await this.plugin.saveSettings()
          this.plugin.rerenderOs()
        })
      })
      new Setting(panel)
        .setName('启动打开总看板')
        .addToggle((t) => {
          t.setValue(d.openHomeOnStartup)
          t.onChange(async (v) => {
            d.openHomeOnStartup = v
            await this.plugin.saveSettings()
          })
        })
      new Setting(panel)
        .setName('启动打开侧栏')
        .addToggle((t) => {
          t.setValue(d.openBinderOnStartup)
          t.onChange(async (v) => {
            d.openBinderOnStartup = v
            await this.plugin.saveSettings()
          })
        })
    } else if (d.settingsPage === 'appearance') {
      panel.createEl('h3', { text: '外观' })
      const tc = this.plugin.themeController
      new Setting(panel)
        .setName('一息全局主题')
        .setDesc('将 Dune 色板铺到 Obsidian 外壳（标题栏 / 丝带 / 状态栏 / 标签 / 设置）；关闭后仅保留一息页面样式。')
        .addToggle((t) => {
          t.setValue(tc.isEnabled())
          t.onChange(async (v) => {
            await tc.setEnabled(v)
            this.onOpen()
          })
        })
      new Setting(panel).setName('桌面样式').addDropdown((dd) => {
        for (const [value, label] of tc.deskOptions()) dd.addOption(value, label)
        dd.setValue(tc.desk())
        dd.setDisabled(!tc.isEnabled())
        dd.onChange(async (v) => {
          await tc.configure({
            themeDesk: v as import('./types').ThemeDesk,
          })
        })
      })
      new Setting(panel)
        .setName('背景横线')
        .addToggle((t) => {
          t.setValue(tc.paperLines())
          t.onChange(async (v) => {
            await tc.configure({ paperLines: v })
          })
        })
      new Setting(panel)
        .setName('动态效果')
        .addToggle((t) => {
          t.setValue(tc.motionEffects())
          t.onChange(async (v) => {
            await tc.configure({ motionEffects: v })
          })
        })
      new Setting(panel)
        .setName('Markdown 封面')
        .setDesc('在笔记顶部显示 cover、封面或 banner 属性指定的图片。')
        .addToggle((t) => {
          t.setValue(this.plugin.coverController.isEnabled())
          t.onChange(async (v) => {
            await this.plugin.coverController.setEnabled(v)
            this.onOpen()
          })
        })
    } else if (d.settingsPage === 'journal') {
      panel.createEl('h3', { text: '日志' })
      new Setting(panel)
        .setName('专注舱')
        .setDesc(t('journal.cabinDesc'))
        .addToggle((t) => {
          t.setValue(d.immersiveCabinEnabled)
          t.onChange(async (v) => {
            d.immersiveCabinEnabled = v
            await this.plugin.saveSettings()
            this.plugin.rerenderOs()
          })
        })
    } else if (d.settingsPage === 'ai') {
      panel.createEl('h3', { text: 'AI 服务' })
      new Setting(panel)
        .setName('启用 AI')
        .addToggle((t) => {
          t.setValue(d.aiEnabled)
          t.onChange(async (v) => {
            d.aiEnabled = v
            await this.plugin.saveSettings()
          })
        })
    } else if (d.settingsPage === 'license') {
      renderLicensePanel(panel, this.plugin, () => this.onOpen())
    } else {
      panel.createEl('h3', { text: '版本更新' })
      const banner = panel.createDiv({ cls: 'fo-update-banner' })
      const ver = this.plugin.updater.availableVersion
      if (ver) {
        banner.addClass('is-available')
        banner.dataset.foAvailVersion = ver
        banner.createSpan({ cls: 'fo-update-banner__tag', text: '有新版本' })
        banner.createSpan({
          cls: 'fo-update-banner__msg',
          text: `${ver} · 当前 ${this.plugin.manifest.version}`,
        })
      } else {
        banner.createSpan({
          cls: 'fo-update-banner__msg',
          text: `当前版本 ${this.plugin.manifest.version}`,
        })
      }
      new Setting(panel)
        .setName('检查更新')
        .addButton((b) => {
          b.setButtonText('检查更新').onClick(() => {
            void this.plugin.updater
              .check({ showNotice: true })
              .then(async (release) => {
                if (release) {
                  const ok = await this.plugin.updater.install(release)
                  if (!ok) this.onOpen()
                  return
                }
                this.plugin.updater.syncNotice({ force: true })
                this.onOpen()
              })
          })
        })
      if (ver) {
        new Setting(panel)
          .setName('下载并安装')
          .setDesc('发现新版本后，在本页下载并写入插件目录，然后重载插件。')
          .addButton((b) => {
            b.buttonEl.classList.add('fo-update-install')
            b.setButtonText('下载并安装').setCta()
            b.onClick(() => {
              void this.plugin.updater.install().then((ok) => {
                if (!ok) this.onOpen()
              })
            })
          })
      }
      new Setting(panel)
        .setName('新版本提醒')
        .addToggle((t) => {
          t.setValue(d.updateNotify)
          t.onChange(async (v) => {
            d.updateNotify = v
            await this.plugin.saveSettings()
          })
        })
    }

    new Setting(contentEl).addButton((b) =>
      b.setButtonText(t('modals.close')).onClick(() => this.close()),
    )
  }
}

/* ---------- Dive location map picker (bundled Leaflet — no CDN) ---------- */

function waitForMapBox(el: HTMLElement, tries = 60): Promise<void> {
  return new Promise((resolve) => {
    let n = 0
    const tick = () => {
      const w = el.clientWidth
      const h = el.clientHeight
      if ((w >= 120 && h >= 120) || n >= tries) {
        resolve()
        return
      }
      n += 1
      window.requestAnimationFrame(tick)
    }
    tick()
  })
}

async function reversePlaceName(
  lat: number,
  lon: number,
  timeoutMs = 3500,
): Promise<string | null> {
  try {
    const url =
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}` +
      `&lon=${lon}&zoom=12&accept-language=zh`
    const fetchPromise = (async () => {
      const res = await requestUrl({
        url,
        method: 'GET',
        headers: { 'User-Agent': 'OneBreath-OS-Freediving/0.5' },
      })
      const name = (res.json as { display_name?: string })?.display_name
      return typeof name === 'string' && name ? name : null
    })()
    const timedOut = new Promise<null>((resolve) => {
      window.setTimeout(() => resolve(null), timeoutMs)
    })
    return await Promise.race([fetchPromise, timedOut])
  } catch {
    return null
  }
}

export class DiveLocationMapModal extends Modal {
  private pickLat: number
  private pickLon: number
  private map: FoLeafletMap | null = null
  private marker: { setLatLng: (c: [number, number]) => void; remove: () => void } | null =
    null
  private resizeObs: ResizeObserver | null = null
  private sizeTimers: number[] = []
  private unbindTiles: (() => void) | null = null

  constructor(
    private plugin: FreedivingOsPlugin,
    private dive: FoDiveLog,
    private onSaved: (dive: FoDiveLog) => void,
  ) {
    super(plugin.app)
    this.pickLat = dive.lat ?? 22.82
    this.pickLon = dive.lon ?? 108.32
  }

  /**
   * Fix Leaflet container size only — never setView/fitBounds here.
   * Repeated setView to pickLat/pickLon was snapping the map back after pan.
   */
  private refreshMapSize() {
    const map = this.map
    if (!map) return
    const host = map.getContainer()
    // 尺寸/定位由 styles.css 的 .fo-dive-location-map .leaflet-container 负责
    try {
      map.invalidateSize({ animate: false, pan: false })
      hardenAllTiles(host)
    } catch {
      /* ignore */
    }
  }

  private clearSizeTimers() {
    for (const id of this.sizeTimers) window.clearTimeout(id)
    this.sizeTimers = []
  }

  /** One-shot settle after modal open — does not re-center. */
  private scheduleMapResize() {
    this.clearSizeTimers()
    const delays = [0, 40, 120, 280, 600]
    for (const ms of delays) {
      const id = window.setTimeout(() => this.refreshMapSize(), ms)
      this.sizeTimers.push(id)
    }
    window.requestAnimationFrame(() => {
      this.refreshMapSize()
      window.requestAnimationFrame(() => this.refreshMapSize())
    })
  }

  onOpen() {
    const { contentEl, modalEl } = this
    contentEl.empty()
    modalEl.addClass('fo-dive-location-modal')
    contentEl.addClass('fo-simple-modal')
    // Live verify / DevTools: allow setting pick + confirmPick()
    ;(window as unknown as { __foDiveMapModal?: DiveLocationMapModal }).__foDiveMapModal =
      this
    // Obsidian modal open animation — wait before measuring
    // 宽高/内边距由 styles.css 的 .fo-dive-location-map 负责
    contentEl.createEl('h2', { text: t('diveLogs.locationMapTitle') })
    contentEl.createEl('p', {
      cls: 'fo-lede',
      text: t('diveLogs.locationMapLede'),
    })
    const hint = contentEl.createDiv({
      cls: 'fo-dive-location-pick',
      attr: { 'data-fo-map-pick': '1' },
    })
    const paintHint = () => {
      hint.setText(
        t('diveLogs.locationMapPick', {
          lat: this.pickLat.toFixed(5),
          lon: this.pickLon.toFixed(5),
        }),
      )
    }
    paintHint()

    const mapEl = contentEl.createDiv({
      cls: 'fo-dive-location-map',
      attr: { 'data-fo-dive-map': '1' },
    })
    const fallback = contentEl.createDiv({
      cls: 'fo-dive-location-fallback',
      attr: { hidden: 'true' },
    })
    fallback.createEl('p', {
      cls: 'fo-muted',
      text: t('diveLogs.locationMapFallback'),
    })
    const latInput = fallback.createEl('input', {
      cls: 'fo-field-input',
      attr: {
        type: 'number',
        step: 'any',
        placeholder: t('diveLogs.locationLat'),
        value: String(this.pickLat),
      },
    })
    const lonInput = fallback.createEl('input', {
      cls: 'fo-field-input',
      attr: {
        type: 'number',
        step: 'any',
        placeholder: t('diveLogs.locationLon'),
        value: String(this.pickLon),
      },
    })

    void (async () => {
      try {
        // Let Obsidian modal layout/animation settle
        await new Promise<void>((r) => window.setTimeout(() => r(), 120))
        await new Promise<void>((r) => window.requestAnimationFrame(() => r()))
        const L = getLeaflet()
        // 高度不用 JS 写：.fo-dive-location-map 的 height / min-height 带着 !important，
        // 行内样式压不过它，之前的 setCssProps 本来就是死代码。
        // 社区目录的审核也把 setCssProps 算成「直接写样式」，一并去掉。
        await waitForMapBox(mapEl)
        await new Promise<void>((r) => window.requestAnimationFrame(() => r()))
        if (mapEl.clientWidth < 120) {
          // 窄弹窗时给一个最小宽度：走 CSS 变量，规则写在 styles.css 里。
          mapEl.style.setProperty('--fo-map-w', `${Math.max(480, modalEl.clientWidth - 24)}px`)
          await waitForMapBox(mapEl)
        }
        if (mapEl.clientHeight < 400) {
          // 最小高度由 styles.css 的 .fo-dive-location-map（min-height: 420px）保证
          await waitForMapBox(mapEl)
        }
        const zoom = this.dive.lat != null ? 11 : 5
        const map = L.map(mapEl, {
          center: [this.pickLat, this.pickLon],
          zoom,
          fadeAnimation: false,
          zoomAnimation: false,
          markerZoomAnimation: false,
        })
        this.map = map
        this.unbindTiles = bindTileHardening(map)
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 18,
          attribution: '&copy; OpenStreetMap',
          detectRetina: false,
          keepBuffer: 2,
        })
          .on('load', () => {
            // Harden tiles only — do not invalidateSize/setView (pan would jump)
            hardenAllTiles(map.getContainer())
          })
          .addTo(map)
        this.marker = L.marker([this.pickLat, this.pickLon]).addTo(map)
        map.on('click', (e) => {
          this.pickLat = e.latlng.lat
          this.pickLon = e.latlng.lng
          this.marker?.setLatLng([this.pickLat, this.pickLon])
          paintHint()
          // Keep current pan/zoom — only move the pin
        })
        // Stop delayed invalidateSize once the user pans/zooms
        map.on('dragstart zoomstart', () => this.clearSizeTimers())
        map.whenReady(() => this.scheduleMapResize())
        this.scheduleMapResize()
        if (typeof ResizeObserver !== 'undefined') {
          let resizeTick = 0
          this.resizeObs = new ResizeObserver(() => {
            // Debounce; never re-center
            const n = ++resizeTick
            window.setTimeout(() => {
              if (n === resizeTick) this.refreshMapSize()
            }, 50)
          })
          this.resizeObs.observe(mapEl)
          this.resizeObs.observe(modalEl)
        }
      } catch (err) {
        console.error('DiveLocationMapModal', err)
        mapEl.setAttr('hidden', 'true')
        fallback.removeAttribute('hidden')
        latInput.addEventListener('change', () => {
          const n = Number(latInput.value)
          if (Number.isFinite(n)) this.pickLat = n
          paintHint()
        })
        lonInput.addEventListener('change', () => {
          const n = Number(lonInput.value)
          if (Number.isFinite(n)) this.pickLon = n
          paintHint()
        })
      }
    })()

    // Sticky footer — always visible (not clipped under tall map)
    const footer = contentEl.createDiv({
      cls: 'fo-map-confirm-bar fo-modal-actions',
      attr: { 'data-fo-map-confirm-bar': '1' },
    })
    footer.createDiv({
      cls: 'fo-map-confirm-hint',
      text: t('diveLogs.locationMapSaveHint'),
    })
    const row = footer.createDiv({ cls: 'fo-map-confirm-btns' })
    row
      .createEl('button', {
        cls: 'fo-btn fo-btn-ghost',
        text: t('diveLogs.locationCancel'),
        attr: { type: 'button', 'data-fo-map-cancel': '1' },
      })
      .addEventListener('click', () => this.close())
    const saveBtn = row.createEl('button', {
      cls: 'fo-btn fo-btn-primary fo-map-confirm-cta',
      text: t('diveLogs.locationMapSave'),
      attr: {
        type: 'button',
        'data-fo-map-save': '1',
        'aria-label': t('diveLogs.locationMapSave'),
      },
    })
    saveBtn.addEventListener('click', () => {
      void this.confirmPick()
    })
  }

  private patchPluginDive(next: FoDiveLog) {
    const idx = this.plugin.diveLogs.findIndex((x) => x.path === next.path)
    if (idx >= 0) this.plugin.diveLogs[idx] = next
    else if (next.path) this.plugin.diveLogs.unshift(next)
    // Keep modal's dive reference in sync for chained saves
    Object.assign(this.dive, next)
  }

  private async confirmPick() {
    const saveBtn = this.contentEl.querySelector<HTMLButtonElement>(
      '[data-fo-map-save]',
    )
    const prevLabel = saveBtn?.textContent
    saveBtn?.setAttribute('disabled', 'true')
    if (saveBtn) saveBtn.setText(t('diveLogs.weatherFetching'))
    try {
      if (!this.dive.path) {
        throw new Error('Dive note path missing — cannot persist location')
      }
      if (!Number.isFinite(this.pickLat) || !Number.isFinite(this.pickLon)) {
        throw new Error('Invalid map coordinates')
      }

      // 1) Persist lat/lon immediately (do not block on Nominatim)
      const coordLabel = `${this.pickLat.toFixed(5)}, ${this.pickLon.toFixed(5)}`
      let located = await updateDiveLocation(this.plugin.app, this.dive, {
        site: coordLabel,
        lat: this.pickLat,
        lon: this.pickLon,
      })
      if (!located) return
      this.patchPluginDive(located)
      this.onSaved(located)

      // 2) Optional place label (timed out → keep coord label)
      const named = await reversePlaceName(this.pickLat, this.pickLon)
      if (named) {
        located = await updateDiveLocation(this.plugin.app, this.dive, {
          site: named,
          lat: this.pickLat,
          lon: this.pickLon,
        })
        if (!located) return
        this.patchPluginDive(located)
        this.onSaved(located)
      }

      // 3) Open-Meteo after location is on disk (coords already persisted)
      const withWeather = await enrichDiveWeather(this.plugin.app, located)
      const next = withWeather || located
      this.patchPluginDive(next)
      this.onSaved(next)
      new Notice(
        withWeather
          ? t('diveLogs.locationSaved')
          : t('diveLogs.locationSavedOnly'),
      )
      this.close()
    } catch (e) {
      console.error('DiveLocationMapModal.confirmPick', e)
      new Notice(t('diveLogs.locationFailed'))
    } finally {
      saveBtn?.removeAttribute('disabled')
      if (saveBtn && prevLabel) saveBtn.setText(prevLabel)
    }
  }

  onClose() {
    const w = window as unknown as { __foDiveMapModal?: DiveLocationMapModal }
    if (w.__foDiveMapModal === this) delete w.__foDiveMapModal
    this.clearSizeTimers()
    this.resizeObs?.disconnect()
    this.resizeObs = null
    this.unbindTiles?.()
    this.unbindTiles = null
    this.marker?.remove()
    this.map?.remove()
    this.marker = null
    this.map = null
    this.contentEl.empty()
  }
}
