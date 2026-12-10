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

const view = await readFile(path.join(PLUGIN_ROOT, 'src/view.ts'), 'utf8')
const types = await readFile(path.join(PLUGIN_ROOT, 'src/types.ts'), 'utf8')
const css = await readFile(path.join(PLUGIN_ROOT, 'styles.css'), 'utf8')
const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)
const pkg = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'package.json'), 'utf8'),
)

if (!view.includes("from 'chart.js'") || !view.includes('fo-dive-profile-chartjs')) {
  console.error('Chart.js dive profile missing in view.ts')
  process.exit(1)
}
if (!types.includes("diveProfileEngine: 'chartjs'") && !types.includes('diveProfileEngine: DiveProfileEngine')) {
  console.error('diveProfileEngine preference missing')
  process.exit(1)
}
if (!css.includes('fo-dive-profile-chartjs')) {
  console.error('chartjs css missing')
  process.exit(1)
}
if (manifest.version !== '0.5.20' || pkg.version !== '0.5.20') {
  console.error('version triad', manifest.version, pkg.version)
  process.exit(1)
}
if (!JSON.stringify(pkg.dependencies || {}).includes('chart.js')) {
  console.error('chart.js not in package.json dependencies')
  process.exit(1)
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-chartjs-profile.html'
    let target = path.normalize(path.join(__dirname, rel))
    if (rel === '/styles.css') target = path.join(PLUGIN_ROOT, 'styles.css')
    if (!target.startsWith(__dirname) && !target.startsWith(PLUGIN_ROOT)) {
      res.writeHead(403)
      res.end('forbidden')
      return
    }
    const buf = await readFile(target)
    const type = target.endsWith('.css')
      ? 'text/css; charset=utf-8'
      : target.endsWith('.json')
        ? 'application/json; charset=utf-8'
        : 'text/html; charset=utf-8'
    res.writeHead(200, { 'Content-Type': type })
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
await page.waitForFunction(() => document.documentElement.dataset.ready === '1')
await page.waitForSelector('.fo-dive-profile-chartjs canvas')
await new Promise((r) => setTimeout(r, 350))

const probe = await page.evaluate(() => {
  const wrap = document.querySelector('.fo-dive-profile-chartjs')
  const canvas = wrap?.querySelector('canvas')
  const meta = window.__meta || {}
  const chart = window.__chart
  return {
    engine: wrap?.dataset?.foProfileEngine || null,
    hasCanvas: !!canvas,
    points: meta.n || 0,
    source: meta.sourceFile || null,
    tooltip: !!(chart && chart.tooltip && chart.tooltip.getActiveElements?.().length),
    yuzhou: /语宙|Writing OS/i.test(document.body.innerText),
    title: document.body.innerText.includes('深度剖面'),
  }
})
console.log('probe', JSON.stringify(probe, null, 2))
if (
  probe.engine !== 'chartjs' ||
  !probe.hasCanvas ||
  probe.points < 100 ||
  !probe.tooltip ||
  !probe.title ||
  probe.yuzhou ||
  !String(probe.source || '').includes('闭气')
) {
  console.error('probe failed')
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-chartjs-profile.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
console.log('wrote', out)
console.log('version', manifest.version)
