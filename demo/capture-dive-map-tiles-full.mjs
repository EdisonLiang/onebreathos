import { createRequire } from 'node:module'
import { mkdir, readFile, access, copyFile, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(__dirname, '..')
const OUT_DIR =
  process.env.SHOT_OUT ||
  '/Users/edison/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9f38f022-117a-46d5-918c-e433895727f7/files/media'
const ARTIFACTS =
  '/Users/edison/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9f38f022-117a-46d5-918c-e433895727f7/files/artifacts'
const CHROME =
  process.env.CHROME_PATH ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const puppeteer = require(path.join(PLUGIN_ROOT, 'node_modules/puppeteer-core'))

const css = await readFile(path.join(PLUGIN_ROOT, 'styles.css'), 'utf8')
const modals = await readFile(path.join(PLUGIN_ROOT, 'src/modals.ts'), 'utf8')
const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)
const pkg = JSON.parse(await readFile(path.join(PLUGIN_ROOT, 'package.json'), 'utf8'))
const feed = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'update-feed.json'), 'utf8'),
)

const checks = [
  [manifest.version === '0.5.47', `manifest ${manifest.version}`],
  [pkg.version === '0.5.47', `package ${pkg.version}`],
  [feed.version === '0.5.47', `feed ${feed.version}`],
  [css.includes('max-width: none !important'), 'keep tile max-width none'],
  [css.includes('width: 256px !important'), 'keep 256px tiles'],
  [css.includes('inset: 0 !important'), 'leaflet absolute inset'],
  [css.includes('border-left: none'), 'map full-bleed sides'],
  [!css.includes('leaflet-tile-container') || !/tile-container[^{]*\{[^}]*left:\s*0/.test(css), 'no forced tile-container left'],
  [modals.includes('pan: false'), 'invalidateSize pan false'],
  [modals.includes('inset = \'0\''), 'container inset 0'],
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
    if (rel === '/') rel = '/capture-dive-map-tiles-full.html'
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
await mkdir(ARTIFACTS, { recursive: true })

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  defaultViewport: { width: 1100, height: 780, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForFunction(() => document.documentElement.dataset.ready === '1', {
  timeout: 25000,
})
await new Promise((r) => setTimeout(r, 500))

const probe = await page.evaluate(() => {
  const map = document.querySelector('[data-fo-dive-map]')
  const mr = map.getBoundingClientRect()
  const tiles = [...map.querySelectorAll('img.leaflet-tile')].filter((img) => {
    const r = img.getBoundingClientRect()
    return r.width > 180 && r.height > 180
  })
  let minL = Infinity,
    maxR = -Infinity
  for (const img of tiles) {
    const r = img.getBoundingClientRect()
    minL = Math.min(minL, r.left)
    maxR = Math.max(maxR, r.right)
  }
  const leftGap = tiles.length ? minL - mr.left : 99
  const rightGap = tiles.length ? mr.right - maxR : 99
  const sample = tiles[0]
  const maxW = sample ? getComputedStyle(sample).maxWidth : ''
  const text = document.body.innerText
  return {
    versionBadge: !!document.querySelector('.badge')?.textContent.includes(
      '0.5.47',
    ),
    tileCount: tiles.length,
    leftGap: Math.round(leftGap * 10) / 10,
    rightGap: Math.round(rightGap * 10) / 10,
    maxW,
    edgeOk: document.documentElement.dataset.edgeOk === '1',
    full: document.documentElement.dataset.full === '1',
    hostW: Math.round(mr.width),
    hostH: Math.round(mr.height),
    zh: text.includes('左右贴边') || text.includes('不得留白'),
    en: /Edge-to-edge|blank column/i.test(text),
  }
})

if (
  !probe.versionBadge ||
  !probe.edgeOk ||
  !probe.full ||
  probe.leftGap >= 6 ||
  probe.rightGap >= 6 ||
  probe.maxW !== 'none' ||
  probe.tileCount < 4
) {
  console.error('probe failed', probe)
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-dive-map-tiles-full.png')
await page.screenshot({ path: out, type: 'png' })
await copyFile(out, path.join(ARTIFACTS, 'fo-obsidian-dive-map-tiles-full.png'))
await browser.close()
server.close()
await access(out)
const st = await stat(out)
if (st.size < 50_000) {
  console.error('proof too small', st.size)
  process.exit(1)
}
console.log(JSON.stringify({ wrote: out, size: st.size, probe }, null, 2))
