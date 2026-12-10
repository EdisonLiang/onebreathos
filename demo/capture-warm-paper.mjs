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
    if (rel === '/') rel = '/capture-no-nav-header.html'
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
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 2 },
  args: ['--hide-scrollbars'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/capture-no-nav-header.html`, {
  waitUntil: 'networkidle0',
})
await page.waitForSelector('.fo-sidebar')

const colors = await page.evaluate(() => {
  const root = document.querySelector('.fo-os-root')
  const side = document.querySelector('.fo-sidebar')
  const main = document.querySelector('.fo-main')
  const cs = (el) => (el ? getComputedStyle(el) : null)
  const rootCs = cs(root)
  return {
    paper: rootCs?.getPropertyValue('--fo-paper').trim(),
    side: rootCs?.getPropertyValue('--fo-side').trim(),
    ink: rootCs?.getPropertyValue('--fo-ink').trim(),
    accent: rootCs?.getPropertyValue('--fo-accent').trim(),
    sideBg: side ? cs(side).backgroundColor : null,
    mainColor: main ? cs(main).color : null,
  }
})

const out = path.join(OUT_DIR, 'fo-obsidian-warm-paper.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
console.log(JSON.stringify({ wrote: out, colors }, null, 2))
