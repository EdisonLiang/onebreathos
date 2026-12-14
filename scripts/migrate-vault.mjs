#!/usr/bin/env node
/**
 * 一息OS vault 迁移脚本（幂等）。
 *
 * 修的是「契约往前走了、数据没跟上」那批债：
 *   T1  缺 fo_schema 的笔记补上（笔记本那 6 条）
 *   T2  能力点笔记补 track / state_criterion（类型早就是必填，数据没跟上）
 *   T3  课卡模版的 cards 补 track / state_criterion
 *   T4  链接前缀修正（10-能力点 → 20-能力点；20-课卡模版 → 30-课卡模版）
 *   T5  fo_type: lesson_card_session → session（代码既不写也不读这个类型）
 *   T6  .obsidian/app.json 的新笔记 / 附件目录指向不存在的路径
 *   T7  20-课卡模版/ 空置目录 → 写入用途说明（vault 禁删禁改名，只能改写）
 *
 * 用法：
 *   npm run migrate:vault            # 预览（默认 dry-run，不写盘）
 *   npm run migrate:vault -- --apply  # 真跑
 *   npm run migrate:vault -- --apply --project proj-demo-aida3
 *
 * 幂等：跑第二遍应当报告「无改动」。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, copyFileSync } from 'node:fs'
import { join, relative, dirname } from 'node:path'
import { resolveVault } from './vault.mjs'

const FO_SCHEMA = 'freediving-os-v1'

/** 种子能力点表 —— 与 src/abilityPoints.ts 的 SEED_ABILITY_POINTS 保持一致。 */
const ABILITY = {
  'ap-skill-eq': { track: 'motor', state_criterion: '' },
  'ap-skill-glide': { track: 'motor', state_criterion: '' },
  'ap-skill-breathe': { track: 'ans', state_criterion: '' },
  'ap-skill-fin': { track: 'motor', state_criterion: '' },
  'ap-assess-sta': { track: 'ans', state_criterion: '冲动来时肩仍松 · 放弃原因可复述' },
  'ap-assess-dyn': { track: 'motor', state_criterion: '出水后十五秒口述冷静度' },
  'ap-assess-cwt': { track: 'motor', state_criterion: '深度区仍保持慢呼气感' },
  'ap-assess-exit': { track: 'ans', state_criterion: '' },
}

const FOLDERS = {
  templates: '30-课卡模版',
  generated: '70-课卡生成',
  legacyTemplates: '20-课卡模版',
  attachments: '90-附件',
  generatedCards: '70-课卡生成',
}

/** 路径前缀修正表：目录改名留下的历史债。 */
const LINK_FIXES = [
  [/\[\[10-能力点/g, '[[20-能力点'],
  [/\[\[20-课卡模版/g, '[[30-课卡模版'],
]

/* ------------------------------------------------------------------ */
/* 基础工具                                                             */
/* ------------------------------------------------------------------ */

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (name === '.obsidian' || name === '.git') continue
    const st = statSync(p)
    if (st.isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

/** 拆出 frontmatter 块与正文。 */
function splitFront(raw) {
  if (!raw.startsWith('---\n')) return null
  const end = raw.indexOf('\n---', 3)
  if (end < 0) return null
  return {
    fm: raw.slice(4, end),
    body: raw.slice(end + 4).replace(/^\n/, ''),
  }
}

function fmHas(fm, key) {
  return new RegExp(`^\\s*${key}:`, 'm').test(fm)
}

function fmValue(fm, key) {
  const m = new RegExp(`^\\s*${key}:\\s*(.*)$`, 'm').exec(fm)
  return m ? m[1].trim().replace(/^["']|["']$/g, '') : null
}

/** 取 frontmatter 行的缩进（用于在条目内插入同缩进的新行）。 */
const changes = []
function record(file, kind, detail) {
  changes.push({ file, kind, detail })
}

/* ------------------------------------------------------------------ */
/* T1 — 补 fo_schema                                                     */
/* ------------------------------------------------------------------ */

function fixSchemaTag(file, raw, parts) {
  if (!parts) return raw
  if (fmHas(parts.fm, 'fo_schema')) return raw
  if (!fmHas(parts.fm, 'fo_type')) return raw
  const next = `---\nfo_schema: ${FO_SCHEMA}\n${parts.fm}\n---${parts.body}`
  record(file, 'fo_schema', `补 fo_schema: ${FO_SCHEMA}`)
  return next
}

/* ------------------------------------------------------------------ */
/* T2 / T3 — 补 track / state_criterion                                  */
/* ------------------------------------------------------------------ */

/** 在 frontmatter 里给某个 ability_point_id 补 track / state_criterion。 */
function ensureTrackFields(fm, id, indent) {
  let out = fm
  let touched = false
  const meta = ABILITY[id]
  if (!meta) return { fm: out, touched }
  // 注意：所有正则都要带 m 标志 —— 否则 ^ 只匹配字符串开头，
  // 重跑时会把已存在的 track 再插一遍。
  if (!new RegExp(`^${indent}track:`, 'm').test(out)) {
    const anchor = new RegExp(`^${indent}duration:.*$`, 'm')
    if (anchor.test(out)) {
      out = out.replace(anchor, (line) => `${line}\n${indent}track: ${meta.track}`)
      touched = true
    }
  }
  if (meta.state_criterion && !new RegExp(`^${indent}state_criterion:`, 'm').test(out)) {
    const anchor = new RegExp(`^${indent}track:.*$`, 'm')
    if (anchor.test(out)) {
      out = out.replace(
        anchor,
        (line) =>
          `${line}\n${indent}state_criterion: ${JSON.stringify(meta.state_criterion)}`,
      )
      touched = true
    }
  }
  return { fm: out, touched }
}

/** 顶层能力点笔记：ability_point_id 在顶层，字段缩进为空。 */
function fixAbilityNote(file, raw, parts) {
  if (!parts) return raw
  if (fmValue(parts.fm, 'fo_type') !== 'ability_point') return raw
  const id = fmValue(parts.fm, 'ability_point_id')
  if (!id || !ABILITY[id]) return raw
  const { fm, touched } = ensureTrackFields(parts.fm, id, '')
  if (!touched) return raw
  record(file, 'track', `能力点 ${id} 补 track / state_criterion`)
  return `---\n${fm}\n---${parts.body}`
}

/**
 * 课卡模版：cards 是列表，每个条目首行 `  - ability_point_id: X`，
 * 后续字段缩进 4 空格。这里按条目逐个补。
 */
function fixTemplateCards(file, raw, parts) {
  if (!parts) return raw
  if (fmValue(parts.fm, 'fo_type') !== 'lesson_card_template') return raw
  const lines = parts.fm.split('\n')
  let touched = false
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*-\s*ability_point_id:\s*(\S+)\s*$/.exec(lines[i])
    if (!m) continue
    const id = m[1]
    if (!ABILITY[id]) continue
    // 该条目的结束位置：下一个 `  - ` 开头或 frontmatter 结束
    let end = lines.length
    for (let j = i + 1; j < lines.length; j++) {
      if (/^\s*-\s/.test(lines[j]) || /^\w/.test(lines[j])) {
        end = j
        break
      }
    }
    const chunk = lines.slice(i, end)
    const origLen = chunk.length
    const hasTrack = chunk.some((l) => /^\s+track:/.test(l))
    const hasCriterion = chunk.some((l) => /^\s+state_criterion:/.test(l))
    if (hasTrack && hasCriterion) continue
    const meta = ABILITY[id]
    const durIdx = chunk.findIndex((l) => /^\s+duration:/.test(l))
    const insertAt = durIdx >= 0 ? durIdx + 1 : 1
    const extra = []
    if (!hasTrack) extra.push(`    track: ${meta.track}`)
    if (!hasCriterion && meta.state_criterion) {
      extra.push(`    state_criterion: ${JSON.stringify(meta.state_criterion)}`)
    }
    chunk.splice(insertAt, 0, ...extra)
    if (!extra.length) continue
    // 删除数必须用插入前的长度，否则会吃掉下一张卡的头行
    lines.splice(i, origLen, ...chunk)
    i += origLen + extra.length - 1
    touched = true
    record(file, 'track', `课卡模版卡位 ${id} 补 track / state_criterion`)
  }
  if (!touched) return raw
  return `---\n${lines.join('\n')}\n---${parts.body}`
}

/* ------------------------------------------------------------------ */
/* T4 — 链接前缀                                                         */
/* ------------------------------------------------------------------ */

function fixLinks(file, raw) {
  let out = raw
  for (const [re, to] of LINK_FIXES) {
    if (re.test(out)) {
      out = out.replace(re, to)
      record(file, 'link', `链接前缀 ${re.source} → ${to}`)
    }
  }
  return out
}

/* ------------------------------------------------------------------ */
/* T5 — lesson_card_session → session                                    */
/* ------------------------------------------------------------------ */

/** 从课卡模版里读出 cards（frontmatter 的 YAML 列表）。 */
function readTemplateCards(fm) {
  const lines = fm.split('\n')
  const cards = []
  let cur = null
  let inCards = false
  for (const line of lines) {
    if (/^cards:\s*$/.test(line)) {
      inCards = true
      continue
    }
    if (inCards && /^\S/.test(line)) break
    if (!inCards) continue
    const m = /^\s*-\s*(\w+):\s*(.*)$/.exec(line)
    if (m) {
      if (cur) cards.push(cur)
      cur = { [m[1]]: m[2].trim() }
      continue
    }
    const kv = /^\s+(\w+):\s*(.*)$/.exec(line)
    if (kv && cur) cur[kv[1]] = kv[2].trim()
  }
  if (cur) cards.push(cur)
  return cards
}

function yamlQuote(v) {
  const s = String(v ?? '')
  return /[:#{}\[\],&*?|>!%@`'"\\]/.test(s) || /^\s|\s$/.test(s)
    ? JSON.stringify(s)
    : s
}

function buildSessionFront({ sessionId, projectId, title, date, protocol, cards }) {
  const setLines = cards
    .map((c, i) => {
      const id = c.ability_point_id || ''
      const meta = ABILITY[id] || {}
      const kind = c.kind === 'assess' ? 'assess' : 'skill'
      return [
        `  - index: "${String(i + 1).padStart(2, '0')}"`,
        `    title: ${yamlQuote(c.title)}`,
        `    modality: ${c.modality ?? ''}`,
        `    location: ${c.location === 'land' ? 'land' : 'water'}`,
        `    duration: ${yamlQuote(c.duration)}`,
        `    target: ${yamlQuote(c.target)}`,
        `    safety: ${yamlQuote(c.safety)}`,
        `    detail: ${yamlQuote(c.detail)}`,
        `    card_kind: ${kind}`,
        id ? `    ability_point_id: ${id}` : null,
        `    track: ${meta.track ?? 'motor'}`,
        meta.state_criterion
          ? `    state_criterion: ${yamlQuote(meta.state_criterion)}`
          : null,
      ]
        .filter(Boolean)
        .join('\n')
    })
    .join('\n')

  return [
    '---',
    `fo_schema: ${FO_SCHEMA}`,
    'fo_type: session',
    `session_id: ${sessionId}`,
    `project_id: ${projectId}`,
    `title: ${yamlQuote(title)}`,
    `date: ${date}`,
    `protocol: ${yamlQuote(protocol)}`,
    'status: active',
    'current_set_index: 0',
    'tags:',
    '  - fo/session',
    'sets:',
    setLines || '  []',
    '---',
  ].join('\n')
}

function buildSessionBody({ title, date, protocol, cards }) {
  const body = cards
    .map((c, i) => {
      const kind = c.kind === 'assess' ? '考核点' : '技巧点'
      const loc = c.location === 'land' ? '陆地' : '水中'
      return [
        `### ${String(i + 1).padStart(2, '0')} · ${kind} · ${c.title}`,
        '',
        `- **地点** ${loc} · **时长** ${c.duration}`,
        `- **目标** ${c.target}`,
        `- **安全** ${c.safety}`,
        '',
        c.detail,
        '',
        '- [ ] 完成',
        '',
      ].join('\n')
    })
    .join('\n')

  return [
    '',
    `# ${title}`,
    '',
    `> ${date} · ${protocol}`,
    '',
    '## 组次卡',
    '',
    body,
    '',
  ].join('\n')
}

function fixGeneratedCard(file, raw, parts, ctx) {
  if (!parts) return raw
  if (fmValue(parts.fm, 'fo_type') !== 'lesson_card_session') return raw
  const templateId = fmValue(parts.fm, 'template_id')
  const tpl = ctx.templates.get(templateId)
  if (!tpl) {
    record(file, 'session', `找不到 template_id=${templateId} 的课卡模版，跳过`)
    return raw
  }
  const cards = tpl.cards
  const date = fmValue(parts.fm, 'date') || '2026-01-01'
  const title = `${fmValue(parts.fm, 'template_title') || tpl.title} · ${date}`
  // protocol 用模版 id（对齐插件自己生成课次的写法：src/notes.ts 里 `protocol: template.id`），
  // 不是项目类型 —— view.ts 靠 `protocol.startsWith('custom')` 判断要不要挂「自定义课卡」角标。
  const protocol = templateId
  const sessionId = `sess-${String(templateId || 'card').replace(/[^a-z0-9]+/gi, '-')}-${date.replace(/-/g, '')}`
  const front = buildSessionFront({
    sessionId,
    projectId: ctx.projectId,
    title,
    date,
    protocol,
    cards,
  })
  const body = buildSessionBody({ title, date, protocol, cards })
  record(file, 'session', `lesson_card_session → session（${cards.length} 个组次卡）`)
  return `${front}\n${body}`
}

/* ------------------------------------------------------------------ */
/* T5b — 课次 protocol 对齐课卡模版 id                                  */
/* ------------------------------------------------------------------ */

/**
 * 早期迁移把课次的 `protocol` 写成了项目类型（aida3），但插件自己从课卡模版
 * 生成课次时写的是 `protocol: template.id`（见 src/notes.ts）。
 * view.ts 靠 `protocol.startsWith('custom')` 判断要不要挂「自定义课卡」角标，
 * 写错就挂不出来。
 *
 * 这里按 session_id 反查模版 id（`sess-<templateId>-<yyyymmdd>`）并修正，
 * frontmatter 与正文那行 `> 日期 · protocol` 一起改。
 */
function fixSessionProtocol(file, raw, parts, ctx) {
  if (!parts) return raw
  if (fmValue(parts.fm, 'fo_type') !== 'session') return raw
  const sessionId = fmValue(parts.fm, 'session_id') || ''
  const m = /^sess-(.+?)-\d{8}$/.exec(sessionId)
  if (!m) return raw
  const templateId = m[1]
  if (!ctx.templates.has(templateId)) return raw
  const current = fmValue(parts.fm, 'protocol')
  if (!current || current === templateId) return raw

  const newFm = parts.fm.replace(/^(\s*protocol:).*$/m, `$1 ${templateId}`)
  const esc = current.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const newBody = parts.body.replace(
    new RegExp(`^> (.+) · ${esc}$`, 'm'),
    `> $1 · ${templateId}`,
  )
  record(file, 'session', `protocol ${current} → ${templateId}（对齐课卡模版 id）`)
  return `---\n${newFm}\n---${newBody}`
}

/* ------------------------------------------------------------------ */
/* T7 — 空置目录：写入用途说明（vault 禁删禁改名）                          */
/* ------------------------------------------------------------------ */

const DEPRECATION_NOTE = `---
fo_schema: ${FO_SCHEMA}
fo_type: deprecated_folder_notice
tags:
  - fo/迁移
---

# 本目录不再使用

课卡模版的正式目录是 \`${FOLDERS.templates}/\`。

本文件是旧目录名（\`20-课卡模版\`）留下的占位说明。Obsidian 的 iCloud 库不允许
程序删除或改名文件，所以这里保留一份用途说明，而不是留一个 0 字节文件。

确认无用后，可以手动删掉本目录。
`

function fixLegacyFolder(file, raw, ctx) {
  if (raw.trim() !== '') return raw
  // 只认「和 30-课卡模版 里真实模版同名」的占位文件 —— 别把无关的空文件也改写成用途说明
  const base = file.split('/').pop().replace(/\.md$/, '')
  if (!ctx.templateNames.has(base)) return raw
  record(file, 'deprecated', '20-课卡模版 占位文件 → 用途说明')
  return DEPRECATION_NOTE
}

/* ------------------------------------------------------------------ */
/* T8 — 修复解析失败的 frontmatter                                          */
/* ------------------------------------------------------------------ */

/**
 * YAML 的 plain scalar 不能跨行，且续行必须比 key 更缩进。
 * 所以「顶层 key 的值后面跟了同缩进的非 key 行」= 非法 YAML —— 整块
 * frontmatter 解析失败，Obsidian 的 metadataCache 读不到，笔记对插件隐形。
 *
 * 这里把续行并回上一个 key，并整体加引号。
 */
function repairPlainScalar(fm) {
  const lines = fm.split('\n')
  const result = []
  const keyRe = /^([A-Za-z_][\w-]*):\s*(.*)$/
  let i = 0
  let repaired = 0
  while (i < lines.length) {
    const line = lines[i]
    const m = keyRe.exec(line)
    if (!m) {
      result.push(line)
      i++
      continue
    }
    const key = m[1]
    const value = m[2]
    i++
    // 空值 / 块标量 / 集合字面量：不碰
    if (value === '' || value === '|' || value === '>' || value === '[]' || value === '{}') {
      result.push(line)
      continue
    }
    const parts = [value]
    let changed = false
    while (i < lines.length) {
      const l = lines[i]
      if (keyRe.test(l)) break
      if (/^-/.test(l)) break // 顶层列表项 —— 交给别的规则，不并
      if (l.trim() === '') {
        // 空行：只有后面还跟着续行才算进这个标量
        const next = lines[i + 1]
        if (
          next !== undefined &&
          next.trim() !== '' &&
          !keyRe.test(next) &&
          !/^-/.test(next)
        ) {
          parts.push('')
          i++
          changed = true
          continue
        }
        break
      }
      if (/^\s/.test(l)) break // 有缩进的续行是合法的 plain scalar，不动
      parts.push(l)
      i++
      changed = true
    }
    if (changed) {
      result.push(`${key}: ${JSON.stringify(parts.join('\n'))}`)
      repaired++
    } else {
      result.push(line)
    }
  }
  return { fm: result.join('\n'), repaired }
}

function fixBrokenFrontmatter(file, raw, parts) {
  if (!parts) return raw
  const { fm, repaired } = repairPlainScalar(parts.fm)
  if (!repaired) return raw
  record(file, 'yaml', '修复跨行 plain scalar（frontmatter 原本解析失败）')
  return `---\n${fm}\n---${parts.body}`
}

/* ------------------------------------------------------------------ */
/* T6 — app.json                                                         */
/* ------------------------------------------------------------------ */

function fixAppJson(vaultPath, ctx) {
  const p = join(vaultPath, '.obsidian', 'app.json')
  if (!existsSync(p)) return null
  const cfg = JSON.parse(readFileSync(p, 'utf8'))
  let touched = false
  if (cfg.newFileFolderPath !== FOLDERS.generatedCards) {
    record('.obsidian/app.json', 'appjson', `newFileFolderPath ${cfg.newFileFolderPath} → ${FOLDERS.generatedCards}`)
    cfg.newFileFolderPath = FOLDERS.generatedCards
    touched = true
  }
  if (cfg.attachmentFolderPath !== FOLDERS.attachments) {
    record('.obsidian/app.json', 'appjson', `attachmentFolderPath ${cfg.attachmentFolderPath} → ${FOLDERS.attachments}`)
    cfg.attachmentFolderPath = FOLDERS.attachments
    touched = true
  }
  if (!touched) return null
  return JSON.stringify(cfg, null, 2) + '\n'
}

/* ------------------------------------------------------------------ */
/* 主流程                                                               */
/* ------------------------------------------------------------------ */

function collectTemplates(vaultPath) {
  const map = new Map()
  const names = new Set()
  const dir = join(vaultPath, FOLDERS.templates)
  for (const file of walk(dir)) {
    if (!file.endsWith('.md')) continue
    names.add(file.split('/').pop().replace(/\.md$/, ''))
    const raw = readFileSync(file, 'utf8')
    const parts = splitFront(raw)
    if (!parts) continue
    const id = fmValue(parts.fm, 'template_id')
    if (!id) continue
    map.set(id, {
      title: fmValue(parts.fm, 'title') || '',
      cards: readTemplateCards(parts.fm),
    })
  }
  return { map, names }
}

function activeProject(vaultPath) {
  const p = join(vaultPath, '.obsidian', 'plugins', 'freediving-os', 'data.json')
  if (!existsSync(p)) return null
  try {
    const data = JSON.parse(readFileSync(p, 'utf8'))
    return data.activeProjectId || null
  } catch {
    return null
  }
}

function projectProtocol(vaultPath, projectId) {
  if (!projectId) return 'lesson'
  for (const file of walk(join(vaultPath, '10-项目'))) {
    if (!file.endsWith('.md')) continue
    const raw = readFileSync(file, 'utf8')
    const parts = splitFront(raw)
    if (!parts) continue
    if (fmValue(parts.fm, 'fo_type') !== 'project') continue
    if (fmValue(parts.fm, 'project_id') !== projectId) continue
    const t = fmValue(parts.fm, 'project_type')
    if (t) return t.toLowerCase().replace(/\s+/g, '-')
  }
  return 'lesson'
}

const args = process.argv.slice(2)
const APPLY = args.includes('--apply')
const projectArgIdx = args.indexOf('--project')
const projectOverride =
  projectArgIdx >= 0 ? args[projectArgIdx + 1] : null
const backupArgIdx = args.indexOf('--backup-dir')
const backupOverride =
  backupArgIdx >= 0 ? args[backupArgIdx + 1] : null

const { path: vaultPath } = resolveVault()
const collected = collectTemplates(vaultPath)
const ctx = {
  templates: collected.map,
  templateNames: collected.names,
  projectId: projectOverride || activeProject(vaultPath) || 'proj-demo-aida3',
}
ctx.protocol = projectProtocol(vaultPath, ctx.projectId)

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const backupDir =
  backupOverride ||
  join(process.cwd(), '.migrate-backup', stamp)

console.log(`vault: ${vaultPath}`)
console.log(`模式: ${APPLY ? 'APPLY（会写盘）' : 'DRY-RUN（不写盘，加 --apply 才写）'}`)
console.log(`项目: ${ctx.projectId} · protocol: ${ctx.protocol}`)
console.log(`课卡模版: ${ctx.templates.size} 个`)
console.log('')

const writes = new Map() // 绝对路径 → 新内容

const files = walk(vaultPath)
for (const file of files) {
  if (!file.endsWith('.md')) continue
  const rel = relative(vaultPath, file)
  const raw = readFileSync(file, 'utf8')

  let out = raw
  const parts = splitFront(raw)
  out = fixSchemaTag(rel, out, parts)
  out = fixAbilityNote(rel, out, splitFront(out))
  out = fixTemplateCards(rel, out, splitFront(out))
  out = fixLinks(rel, out)
  out = fixBrokenFrontmatter(rel, out, splitFront(out))
  out = fixGeneratedCard(rel, out, splitFront(out), ctx)
  out = fixSessionProtocol(rel, out, splitFront(out), ctx)
  if (rel.startsWith(FOLDERS.legacyTemplates + '/')) {
    out = fixLegacyFolder(rel, out, ctx)
  }
  if (out !== raw) writes.set(file, out)
}

const appJson = fixAppJson(vaultPath, ctx)
if (appJson !== null) {
  writes.set(join(vaultPath, '.obsidian', 'app.json'), appJson)
}

// 附件目录
const attachDir = join(vaultPath, FOLDERS.attachments)
if (!existsSync(attachDir)) {
  record(FOLDERS.attachments, 'mkdir', '创建附件目录')
  if (APPLY) mkdirSync(attachDir, { recursive: true })
}

console.log(`待改动文件: ${writes.size} 个`)
for (const c of changes) {
  console.log(`  [${c.kind}] ${c.file} — ${c.detail}`)
}

if (!APPLY) {
  console.log('')
  console.log('DRY-RUN 结束：没有写盘。加 --apply 才会执行。')
  process.exit(0)
}

if (writes.size) {
  mkdirSync(backupDir, { recursive: true })
  for (const [file, content] of writes) {
    const rel = relative(vaultPath, file)
    const bak = join(backupDir, rel)
    mkdirSync(dirname(bak), { recursive: true })
    copyFileSync(file, bak)
    writeFileSync(file, content, 'utf8')
  }
  console.log('')
  console.log(`已写入 ${writes.size} 个文件；原文件备份在 ${backupDir}`)
} else {
  console.log('')
  console.log('无改动 —— 迁移已幂等跑完。')
}
