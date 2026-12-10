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

const css = await readFile(path.join(PLUGIN_ROOT, 'styles.css'), 'utf8')
const theme = await readFile(path.join(PLUGIN_ROOT, 'src/theme.ts'), 'utf8')
for (const needle of [
  '--fo-paper: #e8d5a8',
  '--fo-crimson',
  '--fo-copper',
  'repeating-conic-gradient',
  'fo-page-header::before',
  'fo-skin-parchment',
]) {
  if (!css.includes(needle) && !theme.includes(needle)) {
    console.error('missing theme lever', needle)
    process.exit(1)
  }
}
if (!theme.includes("fo-skin-parchment")) {
  console.error('ThemeController missing fo-skin-parchment')
  process.exit(1)
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-parchment-epic.html'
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
  defaultViewport: { width: 1180, height: 780, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForSelector('.fo-page-title')

const probe = await page.evaluate(() => {
  const title = document.querySelector('.fo-page-title')
  const brand = document.querySelector('.fo-brand-mark')
  const root = document.querySelector('.fo-os-root')
  const cs = getComputedStyle(title)
  const paper = getComputedStyle(root).getPropertyValue('--fo-paper').trim()
  const crimson = getComputedStyle(root).getPropertyValue('--fo-crimson').trim()
  const copper = getComputedStyle(root).getPropertyValue('--fo-copper').trim()
  const titleColor = cs.color
  const yuzhou = /语宙|Writing OS/i.test(document.body.innerText)
  return {
    paper,
    crimson,
    copper,
    titleColor,
    brandColor: getComputedStyle(brand).color,
    titleSize: cs.fontSize,
    yuzhou,
    hasSunburst: !!getComputedStyle(document.querySelector('.fo-page-header'), '::before').content,
  }
})
console.log('probe', JSON.stringify(probe, null, 2))
if (probe.yuzhou) {
  console.error('user-facing 语宙 copy')
  process.exit(1)
}
if (!probe.paper.includes('232') && probe.paper !== '#e8d5a8') {
  // rgb(232, 213, 168) ok
  console.warn('paper token unexpected', probe.paper)
}

const out = path.join(OUT_DIR, 'fo-obsidian-parchment-epic.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
console.log('wrote', out)
