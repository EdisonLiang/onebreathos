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

const MIME = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-update-version-align-2.html'
    let target
    if (rel === '/styles.css') target = path.join(PLUGIN_ROOT, 'styles.css')
    else if (rel === '/manifest.json')
      target = path.join(PLUGIN_ROOT, 'manifest.json')
    else if (rel === '/update-feed.json')
      target = path.join(PLUGIN_ROOT, 'update-feed.json')
    else target = path.normalize(path.join(__dirname, rel))
    const buf = await readFile(target)
    const ext = path.extname(target)
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'text/plain' })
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
  defaultViewport: { width: 900, height: 720, deviceScaleFactor: 2 },
  args: ['--hide-scrollbars'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/capture-update-version-align-2.html`, {
  waitUntil: 'networkidle0',
})
await page.waitForFunction(
  () => document.documentElement.dataset.foShotReady === '1',
)

const probe = await page.evaluate(() => {
  const noticeVer =
    document.getElementById('notice-text')?.dataset.foAvailVersion || ''
  const bannerVer =
    document.getElementById('banner')?.dataset.foAvailVersion || ''
  const notesVer =
    document.getElementById('notes')?.dataset.foAvailVersion || ''
  const vNotice = document.getElementById('v-notice')?.textContent || ''
  const vBanner = document.getElementById('v-banner')?.textContent || ''
  const vCheck = document.getElementById('v-check')?.textContent || ''
  const feed = document.documentElement.dataset.feedVersion || ''
  const installed = document.documentElement.dataset.installedVersion || ''
  const aligned =
    noticeVer === bannerVer &&
    bannerVer === notesVer &&
    noticeVer === vNotice &&
    vNotice === vBanner &&
    vBanner === vCheck &&
    noticeVer === feed
  return {
    noticeVer,
    bannerVer,
    notesVer,
    vNotice,
    vBanner,
    vCheck,
    feed,
    installed,
    aligned,
  }
})

const out = path.join(OUT_DIR, 'fo-obsidian-update-version-align-2.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
if (!probe.aligned) {
  console.error(JSON.stringify({ error: 'version mismatch', probe }, null, 2))
  process.exit(1)
}
console.log(JSON.stringify({ wrote: out, probe }, null, 2))
