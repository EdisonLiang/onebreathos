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

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-overview-version-check.html'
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
  defaultViewport: { width: 1280, height: 820, deviceScaleFactor: 2 },
  args: ['--hide-scrollbars'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/capture-overview-version-check.html`, {
  waitUntil: 'networkidle0',
})
await page.waitForFunction(
  () => document.documentElement.dataset.foShotReady === '1',
)

const probe = await page.evaluate(() => {
  const tabs = document.querySelector('.fo-side-tabs')
  const body = document.querySelector('.fo-side-body')
  const room = document.querySelector('.fo-room-btn')
  const first = document.querySelector('.fo-side-tab')
  const banner = document.querySelector('.fo-update-banner')
  const notice = document.querySelector('.notice')
  const main = document.querySelector('.main')
  const csTabs = getComputedStyle(tabs)
  const csBody = getComputedStyle(body)
  const csRoom = getComputedStyle(room)
  const csMain = getComputedStyle(main)
  return {
    tabsJustify: csTabs.justifyContent,
    firstFlex: getComputedStyle(first).flexGrow,
    firstAlign: getComputedStyle(first).textAlign,
    bodyAlign: csBody.textAlign,
    roomAlign: csRoom.textAlign,
    mainAlign: csMain.textAlign,
    bannerTag:
      banner?.querySelector('.fo-update-banner__tag')?.textContent || '',
    noticeText: notice?.textContent?.replace(/\s+/g, ' ').trim() || '',
    installed: document.getElementById('installed')?.textContent || '',
    feed: document.getElementById('feed')?.textContent || '',
  }
})

const out = path.join(OUT_DIR, 'fo-obsidian-overview-version-check.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
console.log(JSON.stringify({ wrote: out, probe }, null, 2))
