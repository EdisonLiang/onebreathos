import { createRequire } from 'node:module'
import { mkdir, readFile, access, copyFile } from 'node:fs/promises'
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
  [manifest.version === '0.5.45', `manifest ${manifest.version}`],
  [pkg.version === '0.5.45', `package ${pkg.version}`],
  [feed.version === '0.5.45', `feed ${feed.version}`],
  [css.includes('min-height: 300px'), 'map min-height'],
  [css.includes('.leaflet-container'), 'leaflet container 100%'],
  [css.includes('max-height: min(92vh'), 'modal max-height'],
  [modals.includes('scheduleMapResize'), 'scheduleMapResize'],
  [modals.includes('invalidateSize'), 'invalidateSize'],
  [modals.includes('ResizeObserver'), 'ResizeObserver'],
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
    if (rel === '/') rel = '/capture-dive-map-full.html'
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
  timeout: 20000,
})
await new Promise((r) => setTimeout(r, 200))

const probe = await page.evaluate(() => {
  const map = document.querySelector('[data-fo-dive-map]')
  // Leaflet applies .leaflet-container to the host element itself
  const leaf =
    map?.classList.contains('leaflet-container')
      ? map
      : map?.querySelector('.leaflet-container')
  const pane = map?.querySelector('.leaflet-map-pane')
  const hostH = map?.getBoundingClientRect().height || 0
  const leafH = leaf?.getBoundingClientRect().height || 0
  const text = document.body.innerText
  return {
    versionBadge: !!document.querySelector('.badge')?.textContent.includes(
      '0.5.45',
    ),
    map: !!map,
    leaf: !!leaf,
    pane: !!pane,
    hostH: Math.round(hostH),
    leafH: Math.round(leafH),
    full:
      document.documentElement.dataset.full === '1' ||
      (hostH >= 280 && leafH >= 280),
    zh: text.includes('完整') || text.includes('地图选点'),
    en: /Full map|invalidateSize|no clip/i.test(text),
    yuzhou: /语宙|Writing OS/i.test(text),
  }
})

if (
  !probe.versionBadge ||
  !probe.map ||
  !probe.leaf ||
  !probe.full ||
  probe.yuzhou
) {
  console.error('probe failed', probe)
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-dive-map-full.png')
await page.screenshot({ path: out, type: 'png' })
await copyFile(out, path.join(ARTIFACTS, 'fo-obsidian-dive-map-full.png'))
await browser.close()
server.close()
await access(out)
console.log(JSON.stringify({ wrote: out, probe }, null, 2))
