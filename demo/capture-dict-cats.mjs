#!/usr/bin/env node
/**
 * Live Obsidian CDP: 锦囊 §02 category drawers proof (0.5.88).
 */
import fs from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'

const CDP = 'http://127.0.0.1:9333'
const MEDIA = path.join(
  '/Users/edison/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9f38f022-117a-46d5-918c-e433895727f7/files/media',
)
const OUT = path.join(MEDIA, 'fo-obsidian-jinang-dict-cats.png')

const list = await (await fetch(`${CDP}/json/list`)).json()
const target = list.find(
  (t) =>
    t.type === 'page' &&
    /一息OS|一息·OS/.test(t.title || '') &&
    !/writing os/i.test(t.title || ''),
)
if (!target) {
  console.error('no 一息OS page')
  process.exit(1)
}

const browser = await puppeteer.connect({
  browserURL: CDP,
  defaultViewport: null,
})
const pages = await browser.pages()
let page = pages[0]
for (const p of pages) {
  try {
    const title = await p.title()
    if (/一息OS|一息·OS/.test(title) && !/writing os/i.test(title)) {
      page = p
      break
    }
  } catch {
    /* ignore */
  }
}
console.log('connected', await page.title())

const prep = await page.evaluate(async () => {
  const app = window.app
  const id = 'freediving-os'
  await app.plugins.disablePlugin(id)
  await app.plugins.enablePlugin(id)
  const plugin = app.plugins.plugins[id]
  if (!plugin) return { ok: false, err: 'no plugin' }

  // Prefer disk manifest version (Obsidian may cache plugin.manifest)
  let diskVersion = null
  try {
    const raw = await app.vault.adapter.read(
      `${plugin.manifest.dir}/manifest.json`,
    )
    diskVersion = JSON.parse(raw).version
    if (diskVersion) plugin.manifest.version = diskVersion
  } catch {
    /* ignore */
  }

  plugin.data.room = 'resources'
  plugin.resourceDictGroup = '全部'
  plugin.resourceCategory = '全部'
  plugin.resourceDictCardHidden = true
  plugin.resourceDrawersExpanded = true
  plugin.resourceQuery = ''
  plugin.resourceMcpHits = null
  plugin.resourceMcpHitsQuery = ''

  let leaf = app.workspace.getLeavesOfType('freediving-os-main')[0]
  if (!leaf) {
    await app.commands.executeCommandById('freediving-os:open-main')
    leaf = app.workspace.getLeavesOfType('freediving-os-main')[0]
  }
  if (leaf) {
    await app.workspace.revealLeaf(leaf)
    leaf.view?.render?.()
  }
  await new Promise((r) => setTimeout(r, 700))
  leaf = app.workspace.getLeavesOfType('freediving-os-main')[0]
  leaf?.view?.render?.()
  await new Promise((r) => setTimeout(r, 400))

  const sec = document.querySelector('.fo-rl-drawers-section')
  const main =
    document.querySelector('.fo-main') ||
    document.querySelector('.view-content')
  if (sec && main) {
    const top = sec.offsetTop - 24
    main.scrollTop = Math.max(0, top)
    sec.scrollIntoView({ block: 'start', behavior: 'instant' })
  }
  await new Promise((r) => setTimeout(r, 200))

  const drawers = [
    ...document.querySelectorAll(
      '[data-fo-drawer-grid] .fo-rl-drawer:not(.is-native)',
    ),
  ].map((el) => ({
    id: el.getAttribute('data-fo-drawer'),
    label: el.querySelector('.fo-rl-drawer-label')?.textContent?.trim() || '',
    count: el.querySelector('.fo-rl-drawer-count')?.textContent?.trim() || '',
    hasHandle: !!el.querySelector('.fo-rl-drawer-handle'),
  }))

  return {
    ok: true,
    version: plugin.manifest.version,
    diskVersion,
    source: plugin.dictCatalog?.source,
    menus: (plugin.dictCatalog?.menus || []).map((m) => m.title),
    drawers,
    sectionFound: !!sec,
    scrollTop: main?.scrollTop ?? null,
  }
})

console.log('prep', JSON.stringify(prep, null, 2))
if (!prep.ok) process.exit(2)

await new Promise((r) => setTimeout(r, 300))

const clip = await page.evaluate(() => {
  const el = document.querySelector('.fo-rl-drawers-section')
  if (!el) return null
  const r = el.getBoundingClientRect()
  const pad = 8
  return {
    x: Math.max(0, Math.floor(r.x - pad)),
    y: Math.max(0, Math.floor(r.y - pad)),
    width: Math.min(
      Math.ceil(r.width + pad * 2),
      Math.floor(window.innerWidth - Math.max(0, r.x - pad)),
    ),
    height: Math.min(
      Math.ceil(Math.min(r.height, 780) + pad * 2),
      Math.floor(window.innerHeight - Math.max(0, r.y - pad)),
    ),
  }
})
console.log('clip', clip)

fs.mkdirSync(MEDIA, { recursive: true })
if (!clip || clip.width < 200 || clip.height < 160) {
  console.error('bad clip — full page fallback')
  await page.screenshot({ path: OUT, type: 'png' })
} else {
  await page.screenshot({ path: OUT, type: 'png', clip })
}

// Click first non-Wiki category drawer and confirm §03 filters
const clickCheck = await page.evaluate(async () => {
  const target =
    [...document.querySelectorAll('[data-fo-drawer-grid] .fo-rl-drawer:not(.is-native)')].find(
      (el) => (el.querySelector('.fo-rl-drawer-label')?.textContent || '').includes('生理'),
    ) ||
    document.querySelector('[data-fo-drawer-grid] .fo-rl-drawer:not(.is-native)')
  if (!target) return { ok: false, err: 'no drawer' }
  const label = target.querySelector('.fo-rl-drawer-label')?.textContent?.trim()
  target.click()
  await new Promise((r) => setTimeout(r, 500))
  const plugin = window.app.plugins.plugins['freediving-os']
  const rows = [
    ...document.querySelectorAll('.fo-rl-result-stack .fo-rl-result-row'),
  ]
  return {
    ok: true,
    clicked: label,
    group: plugin.resourceDictGroup,
    category: plugin.resourceCategory,
    resultCount: rows.length,
    firstTitles: rows.slice(0, 5).map(
      (r) => r.querySelector('.fo-rl-result-title')?.textContent?.trim() || '',
    ),
  }
})
console.log('click', JSON.stringify(clickCheck, null, 2))

const cats = new Set([
  ...(prep.menus || []),
  '均衡',
  '技术',
  '装备',
  '知识库',
  '生理与气体',
  '安全与救援',
  '安全与黑蒙',
  'Wiki',
  'CO₂ / O₂',
  'LMC / BO',
  '救援',
])
const bad = (prep.drawers || []).filter((d) => !cats.has(d.label))
const summary = {
  version: prep.version,
  diskVersion: prep.diskVersion,
  drawers: prep.drawers,
  bad,
  clickCheck,
  out: OUT,
  ok:
    (prep.diskVersion === '0.5.88' || prep.version === '0.5.88') &&
    (prep.drawers || []).length >= 3 &&
    bad.length === 0 &&
    (prep.drawers || []).every((d) => d.hasHandle) &&
    clickCheck.ok &&
    clickCheck.resultCount > 0,
}
fs.writeFileSync('/tmp/fo-dict-cats-verify.json', JSON.stringify(summary, null, 2))
console.log('summary', JSON.stringify(summary, null, 2))

await browser.disconnect()
process.exit(summary.ok ? 0 : 3)
