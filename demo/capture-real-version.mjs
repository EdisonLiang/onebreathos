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
    if (rel === '/') rel = '/capture-real-version.html'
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
  defaultViewport: { width: 900, height: 640, deviceScaleFactor: 2 },
  args: ['--hide-scrollbars'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/capture-real-version.html`, {
  waitUntil: 'networkidle0',
})
await page.waitForFunction(
  () => document.documentElement.dataset.foShotReady === '1',
)

const probe = await page.evaluate(() => {
  const installed = document.documentElement.dataset.installed || ''
  const feed = document.documentElement.dataset.feed || ''
  const equal = document.documentElement.dataset.equal === '1'
  const banner = document.getElementById('banner-msg')?.textContent || ''
  const hasNewTag = !!document.querySelector('.fo-update-banner__tag')
  const hasNotice = !!document.querySelector('.notice, .fo-update-notice__text')
  return { installed, feed, equal, banner, hasNewTag, hasNotice }
})

const out = path.join(OUT_DIR, 'fo-obsidian-real-version.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
if (!probe.equal || probe.hasNewTag || probe.hasNotice) {
  console.error(JSON.stringify({ error: 'feed still ahead or Notice shown', probe }, null, 2))
  process.exit(1)
}
console.log(JSON.stringify({ wrote: out, probe }, null, 2))
