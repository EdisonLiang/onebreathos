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

const sources = {
  openMeteo: await readFile(path.join(PLUGIN_ROOT, 'src/openMeteo.ts'), 'utf8'),
  diveLog: await readFile(path.join(PLUGIN_ROOT, 'src/diveLog.ts'), 'utf8'),
  view: await readFile(path.join(PLUGIN_ROOT, 'src/view.ts'), 'utf8'),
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
  [sources.manifest.version === '0.5.43', `manifest ${sources.manifest.version}`],
  [sources.pkg.version === '0.5.43', `package ${sources.pkg.version}`],
  [sources.feed.version === '0.5.43', `feed ${sources.feed.version}`],
  [sources.openMeteo.includes('fetchOpenMeteoWeather'), 'fetchOpenMeteoWeather'],
  [sources.openMeteo.includes('marine-api.open-meteo.com'), 'marine API'],
  [sources.openMeteo.includes('archive-api.open-meteo.com'), 'archive weather'],
  [sources.diveLog.includes('enrichDiveWeather'), 'enrichDiveWeather'],
  [sources.diveLog.includes('weather:'), 'weather yaml'],
  [sources.view.includes('mountDiveWeather'), 'mountDiveWeather'],
  [sources.view.includes('data-fo-dive-weather'), 'weather data attr'],
  [sources.zh.includes('weatherTitle'), 'zh weather i18n'],
  [sources.en.includes('Weather · Sea'), 'en weather i18n'],
  [sources.css.includes('.fo-dive-weather-grid'), 'weather CSS'],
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
    if (rel === '/') rel = '/capture-dive-open-meteo.html'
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
  defaultViewport: { width: 1100, height: 720, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForFunction(() => document.documentElement.dataset.ready === '1', {
  timeout: 20000,
})
await new Promise((r) => setTimeout(r, 200))

const probe = await page.evaluate(() => {
  const text = document.body.innerText
  return {
    versionBadge: !!document.querySelector('.badge')?.textContent.includes(
      '0.5.43',
    ),
    panel: !!document.querySelector('[data-fo-dive-weather]'),
    grid: document.querySelectorAll('.fo-dive-weather-cell').length >= 4,
    temp: text.includes('气温') || text.includes('Air temp'),
    wind: text.includes('风速') || text.includes('Wind'),
    code: text.includes('天气') || text.includes('Weather'),
    openMeteo: text.includes('Open-Meteo'),
    review: text.includes('训练复盘') || text.includes('潜水日志'),
    en: /Open-Meteo|weather|sea/i.test(text),
    yuzhou: /语宙|Writing OS/i.test(text),
    live: document.documentElement.dataset.live,
  }
})

if (
  !probe.versionBadge ||
  !probe.panel ||
  !probe.grid ||
  !probe.temp ||
  !probe.wind ||
  !probe.openMeteo ||
  probe.yuzhou
) {
  console.error('probe failed', probe)
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-dive-open-meteo.png')
await page.screenshot({ path: out, type: 'png' })
await copyFile(out, path.join(ARTIFACTS, 'fo-obsidian-dive-open-meteo.png'))
await browser.close()
server.close()
await access(out)
console.log(JSON.stringify({ wrote: out, probe }, null, 2))
