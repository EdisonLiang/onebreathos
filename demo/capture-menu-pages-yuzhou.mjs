import { createRequire } from 'node:module'
import { mkdir, readFile } from 'node:fs/promises'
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

const viewSrc = await readFile(path.join(PLUGIN_ROOT, 'src/view.ts'), 'utf8')
if (!viewSrc.includes('function openPage') || !viewSrc.includes('fo-page-header')) {
  console.error('view.ts missing openPage / fo-page-header chrome')
  process.exit(1)
}
for (const room of ['home', 'desk', 'cabin', 'pool', 'board', 'resources', 'planet']) {
  if (!viewSrc.includes(`room: '${room}'`)) {
    console.error(`view.ts missing openPage room=${room}`)
    process.exit(1)
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-menu-pages-yuzhou.html'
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
  defaultViewport: { width: 1320, height: 1100, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})

const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForSelector('.fo-page[data-fo-room="home"]')

const probe = await page.evaluate(() => {
  const pages = [...document.querySelectorAll('.fo-page')].map((el) =>
    el.getAttribute('data-fo-room'),
  )
  const headers = document.querySelectorAll('.fo-page-header').length
  const toolbars = document.querySelectorAll('.fo-page-toolbar').length
  const stats = document.querySelectorAll('.fo-page-stat').length
  const yuzhouCopy = /语宙|Writing OS/i.test(document.body.innerText)
  return { pages, headers, toolbars, stats, yuzhouCopy }
})
console.log('probe', JSON.stringify(probe))
if (probe.yuzhouCopy) {
  console.error('user-facing 语宙/Writing OS copy in demo')
  process.exit(1)
}
if (probe.headers < 4 || probe.toolbars < 2) {
  console.error('page chrome incomplete', probe)
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-menu-pages-yuzhou.png')
await page.screenshot({ path: out, fullPage: true, type: 'png' })

/* Extra close-ups if useful */
for (const [id, name] of [
  ['shot-desk', 'fo-obsidian-menu-page-desk.png'],
  ['shot-pool', 'fo-obsidian-menu-page-pool.png'],
]) {
  const el = await page.$(`#${id}`)
  if (el) {
    await el.screenshot({
      path: path.join(OUT_DIR, name),
      type: 'png',
    })
  }
}

await browser.close()
server.close()
console.log('wrote', out)
console.log('also', path.join(OUT_DIR, 'fo-obsidian-menu-page-desk.png'))
console.log('also', path.join(OUT_DIR, 'fo-obsidian-menu-page-pool.png'))
