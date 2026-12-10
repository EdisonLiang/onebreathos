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

const zh = await readFile(path.join(PLUGIN_ROOT, 'src/i18n/zh.ts'), 'utf8')
const en = await readFile(path.join(PLUGIN_ROOT, 'src/i18n/en.ts'), 'utf8')
const types = await readFile(path.join(PLUGIN_ROOT, 'src/types.ts'), 'utf8')
const reviews = await readFile(path.join(PLUGIN_ROOT, 'src/reviews.ts'), 'utf8')
const view = await readFile(path.join(PLUGIN_ROOT, 'src/view.ts'), 'utf8')
const mainJs = await readFile(path.join(PLUGIN_ROOT, 'main.js'), 'utf8')
const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)

for (const [label, hay, needle] of [
  ['zh', zh, "review: '训练复盘'"],
  ['en', en, "review: 'Training review'"],
  ['types', types, "| 'review'"],
  ['reviews', reviews, '今天练了什么'],
  ['reviews', reviews, 'review_period'],
  ['view', view, 'renderReview'],
  ['css', await readFile(path.join(PLUGIN_ROOT, 'styles.css'), 'utf8'), 'fo-review-grid'],
]) {
  if (!hay.includes(needle)) {
    console.error('missing', label, needle)
    process.exit(1)
  }
}
if (zh.includes('语宙') || en.toLowerCase().includes('writing os')) {
  // zh may not; en rooms shouldn't say writing os
}
const decoded = mainJs.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) =>
  String.fromCharCode(parseInt(h, 16)),
)
if (!decoded.includes('训练复盘') || !mainJs.includes('Training review')) {
  console.error('bundle missing review labels')
  process.exit(1)
}
if (manifest.version !== '0.5.16') {
  console.error('version', manifest.version)
  process.exit(1)
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-training-review.html'
    let target = path.normalize(path.join(__dirname, rel))
    if (rel === '/styles.css') target = path.join(PLUGIN_ROOT, 'styles.css')
    const buf = await readFile(target)
    res.writeHead(200, {
      'Content-Type': target.endsWith('.css')
        ? 'text/css; charset=utf-8'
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
await page.waitForSelector('.fo-review-grid')

const probe = await page.evaluate(() => {
  const text = document.body.innerText
  return {
    hasReview: text.includes('训练复盘'),
    hasDaily: text.includes('每日复盘'),
    hasWeekly: text.includes('每周复盘'),
    hasMonthly: text.includes('每月复盘'),
    hasKeepHint: text.includes('保持'),
    hasStreak: text.includes('复盘节奏'),
    yuzhou: /语宙|Writing OS/i.test(text),
    zongkanban: text.includes('总看板'),
    paper: getComputedStyle(document.querySelector('.fo-os-root'))
      .getPropertyValue('--fo-paper')
      .trim(),
  }
})
console.log('probe', JSON.stringify(probe, null, 2))
if (
  !probe.hasReview ||
  !probe.hasDaily ||
  !probe.hasWeekly ||
  !probe.hasMonthly ||
  !probe.hasStreak ||
  probe.yuzhou ||
  !probe.zongkanban
) {
  console.error('probe failed', probe)
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-training-review.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
console.log('wrote', out)
console.log('version', manifest.version)
