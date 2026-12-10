import { createRequire } from 'node:module'
import { mkdir, readFile, access } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(__dirname, '..')
const OUT_DIR =
  process.env.SHOT_OUT ||
  '/Users/edison/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9f38f022-117a-46d5-918c-e433895727f7/files/media'
const CHROME =
  process.env.CHROME_PATH ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const puppeteer = require(path.join(PLUGIN_ROOT, 'node_modules/puppeteer-core'))

const view = await readFile(path.join(PLUGIN_ROOT, 'src/view.ts'), 'utf8')
const main = await readFile(path.join(PLUGIN_ROOT, 'src/main.ts'), 'utf8')
const types = await readFile(path.join(PLUGIN_ROOT, 'src/types.ts'), 'utf8')
const settings = await readFile(path.join(PLUGIN_ROOT, 'src/settings.ts'), 'utf8')
const zh = await readFile(path.join(PLUGIN_ROOT, 'src/i18n/zh.ts'), 'utf8')
const css = await readFile(path.join(PLUGIN_ROOT, 'styles.css'), 'utf8')
const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)

const checks = [
  [!types.includes("id: 'logs'"), 'ROOM_DEFS must not list logs room'],
  [types.includes('dive logs nest under'), 'types comment about nesting'],
  [main.includes('openDiveLogs') && main.includes("reviewTab = 'dives'"), 'openDiveLogs nests under review'],
  [view.includes('mountReviewTabs') && view.includes("reviewTab === 'dives'"), 'view routes dives under review'],
  [view.includes("eyebrow: t('diveLogs.underReview')"), 'dive list underReview eyebrow'],
  [settings.includes('openDiveLogs()'), 'settings opens openDiveLogs'],
  [zh.includes("tabDiveLogs: '潜水日志'") && zh.includes("underReview: '训练复盘 · 潜水日志'"), 'zh i18n tabs'],
  [css.includes('.fo-review-tabs') && css.includes('.fo-review-tab.is-active'), 'tab styles'],
  [manifest.version === '0.5.24', `version ${manifest.version}`],
]
for (const [ok, msg] of checks) {
  if (!ok) {
    console.error('check failed:', msg)
    process.exit(1)
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-dive-log-in-review.html'
    let target = path.normalize(path.join(__dirname, rel))
    if (rel === '/styles.css') target = path.join(PLUGIN_ROOT, 'styles.css')
    const buf = await readFile(target)
    res.writeHead(200, {
      'Content-Type': target.endsWith('.css')
        ? 'text/css; charset=utf-8'
        : target.endsWith('.json')
          ? 'application/json; charset=utf-8'
          : 'text/html; charset=utf-8',
    })
    res.end(buf)
  } catch (e) {
    res.writeHead(404)
    res.end(String(e))
  }
})

await new Promise((r) => server.listen(0, '127.0.0.1', r))
const { port } = server.address()
await mkdir(OUT_DIR, { recursive: true })

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  defaultViewport: { width: 1200, height: 800, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForFunction(() => document.documentElement.dataset.ready === '1')
await page.waitForSelector('[data-fo-profile-engine="chartjs"] canvas')

const probe = await page.evaluate(() => {
  const raw = document.documentElement.dataset.probe
  const parsed = raw ? JSON.parse(raw) : {}
  const text = document.body.innerText
  return {
    ...parsed,
    eyebrow: text.includes('训练复盘 · 潜水日志'),
    tabActive: !!document.querySelector('[data-fo-review-tab="dives"].is-active'),
    chart: !!document.querySelector('[data-fo-profile-engine="chartjs"] canvas'),
    chartPts: (() => {
      const c = document.querySelector('[data-fo-profile-engine="chartjs"] canvas')
      // Chart.js attaches via canvas; count non-empty pixels as a weak signal
      if (!c) return 0
      try {
        const ctx = c.getContext('2d')
        const { data } = ctx.getImageData(0, 0, Math.min(c.width, 400), Math.min(c.height, 200))
        let painted = 0
        for (let i = 0; i < data.length; i += 16) {
          if (data[i + 3] > 20 && (data[i] < 240 || data[i + 1] < 240 || data[i + 2] < 240)) painted++
        }
        return painted
      } catch {
        return -1
      }
    })(),
    reviewActiveNav: !!document.querySelector('[data-fo-room-nav="review"].is-active'),
    peerLogsNav: [...document.querySelectorAll('.fo-room-label')].some(
      (el) => el.textContent.trim() === '潜水日志',
    ),
  }
})
console.log('probe', JSON.stringify(probe, null, 2))
if (
  probe.hasPeerLogs ||
  probe.peerLogsNav ||
  !probe.hasReview ||
  !probe.tabsOk ||
  !probe.roomOk ||
  !probe.eyebrow ||
  !probe.tabActive ||
  !probe.chart ||
  !probe.reviewActiveNav ||
  probe.yuzhou ||
  !(probe.sampleN > 10) ||
  !(probe.chartPts > 10)
) {
  console.error('probe failed')
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-dive-log-in-review.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
console.log('wrote', out)
console.log('version', manifest.version)
