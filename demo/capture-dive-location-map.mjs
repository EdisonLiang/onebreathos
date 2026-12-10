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

const src = {
  view: await readFile(path.join(PLUGIN_ROOT, 'src/view.ts'), 'utf8'),
  modals: await readFile(path.join(PLUGIN_ROOT, 'src/modals.ts'), 'utf8'),
  dive: await readFile(path.join(PLUGIN_ROOT, 'src/diveLog.ts'), 'utf8'),
  zh: await readFile(path.join(PLUGIN_ROOT, 'src/i18n/zh.ts'), 'utf8'),
  en: await readFile(path.join(PLUGIN_ROOT, 'src/i18n/en.ts'), 'utf8'),
  css: await readFile(path.join(PLUGIN_ROOT, 'styles.css'), 'utf8'),
  manifest: JSON.parse(
    await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
  ),
  pkg: JSON.parse(await readFile(path.join(PLUGIN_ROOT, 'package.json'), 'utf8')),
  feed: JSON.parse(
    await readFile(path.join(PLUGIN_ROOT, 'update-feed.json'), 'utf8'),
  ),
}

const checks = [
  [src.manifest.version === '0.5.44', `manifest ${src.manifest.version}`],
  [src.pkg.version === '0.5.44', `package ${src.pkg.version}`],
  [src.feed.version === '0.5.44', `feed ${src.feed.version}`],
  [src.view.includes('data-fo-dive-location-input'), 'location input'],
  [src.view.includes('DiveLocationMapModal'), 'map modal wired'],
  [src.view.includes('locationGpsOn'), 'gps auto note'],
  [src.modals.includes('DiveLocationMapModal'), 'DiveLocationMapModal'],
  [src.modals.includes('loadLeaflet'), 'leaflet loader'],
  [src.dive.includes('saveDiveLocationAndWeather'), 'saveDiveLocationAndWeather'],
  [src.dive.includes('updateDiveLocation'), 'updateDiveLocation'],
  [src.zh.includes("locationField: '地点'"), 'zh 地点'],
  [src.zh.includes('地图选点'), 'zh map btn'],
  [src.en.includes('Pick on map'), 'en map btn'],
  [src.css.includes('.fo-dive-location'), 'location CSS'],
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
    if (rel === '/') rel = '/capture-dive-location-map.html'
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
  defaultViewport: { width: 1100, height: 760, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForFunction(() => document.documentElement.dataset.ready === '1', {
  timeout: 20000,
})
await new Promise((r) => setTimeout(r, 400))

const probe = await page.evaluate(() => {
  const text = document.body.innerText
  const input = document.querySelector('[data-fo-dive-location-input]')
  return {
    versionBadge: !!document.querySelector('.badge')?.textContent.includes(
      '0.5.44',
    ),
    locationBox: !!document.querySelector('[data-fo-dive-location]'),
    fieldLabel: text.includes('地点'),
    input:
      !!input &&
      (/纬度|21\.45|place|lat/i.test(input.getAttribute('placeholder') || '') ||
        !!input.value),
    saveBtn: !!document.querySelector('[data-fo-dive-location-save]'),
    mapBtn: !!document.querySelector('[data-fo-dive-location-map]'),
    map: !!document.querySelector('[data-fo-dive-map]'),
    weather: text.includes('天气 · 海况') && text.includes('Open-Meteo'),
    pathHint: text.includes('训练复盘') && text.includes('潜水日志'),
    en: /Pick on map|Type place|GPS/i.test(text),
    yuzhou: /语宙|Writing OS/i.test(text),
    mapReady: document.documentElement.dataset.map,
  }
})

if (
  !probe.versionBadge ||
  !probe.locationBox ||
  !probe.fieldLabel ||
  !probe.input ||
  !probe.saveBtn ||
  !probe.mapBtn ||
  !probe.map ||
  !probe.weather ||
  probe.yuzhou
) {
  console.error('probe failed', probe)
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-dive-location-map.png')
await page.screenshot({ path: out, type: 'png' })
await copyFile(out, path.join(ARTIFACTS, 'fo-obsidian-dive-location-map.png'))
await browser.close()
server.close()
await access(out)
console.log(JSON.stringify({ wrote: out, probe }, null, 2))
