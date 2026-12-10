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
const mainJs = await readFile(path.join(PLUGIN_ROOT, 'main.js'), 'utf8')
const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)

if (!zh.includes("home: '总看板'")) {
  console.error('zh missing 总看板')
  process.exit(1)
}
if (zh.includes('总主页')) {
  console.error('zh still has 总主页')
  process.exit(1)
}
if (!en.includes("home: 'Overview board'")) {
  console.error('en missing Overview board')
  process.exit(1)
}
if (en.includes('Home map')) {
  console.error('en still has Home map')
  process.exit(1)
}
if (!types.includes("label: '总看板'")) {
  console.error('types ROOM_DEFS missing 总看板')
  process.exit(1)
}
const mainDecoded = mainJs.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) =>
  String.fromCharCode(parseInt(h, 16)),
)
if (!mainDecoded.includes('总看板') || !mainJs.includes('Overview board')) {
  console.error('main.js missing labels')
  process.exit(1)
}
if (mainDecoded.includes('总主页') || mainJs.includes('Home map')) {
  console.error('main.js still has old labels')
  process.exit(1)
}
if (manifest.version !== '0.5.15') {
  console.error('version', manifest.version)
  process.exit(1)
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-zongkanban.html'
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
await page.waitForSelector('.fo-room-label')

const probe = await page.evaluate(() => {
  const text = document.body.innerText
  return {
    hasZongkanban: text.includes('总看板'),
    hasOld: text.includes('总主页'),
    room: document.querySelector('.fo-room-btn.is-active .fo-room-label')
      ?.textContent,
    eyebrow: document.querySelector('.fo-eyebrow')?.textContent,
    tile: document.querySelector('.fo-home-tile-label')?.textContent,
    paper: getComputedStyle(document.querySelector('.fo-os-root'))
      .getPropertyValue('--fo-paper')
      .trim(),
    parchment: document.body.classList.contains('fo-skin-parchment'),
  }
})
console.log('probe', JSON.stringify(probe, null, 2))
if (!probe.hasZongkanban || probe.hasOld) {
  console.error('label check failed', probe)
  process.exit(1)
}
if (probe.room !== '总看板' || probe.eyebrow !== '总看板' || probe.tile !== '总看板') {
  console.error('UI labels mismatch', probe)
  process.exit(1)
}
if (probe.parchment || probe.paper !== '#f7f4ee') {
  console.warn('expected warm paper default', probe)
}

const out = path.join(OUT_DIR, 'fo-obsidian-zongkanban.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
console.log('wrote', out)
console.log('version', manifest.version)
