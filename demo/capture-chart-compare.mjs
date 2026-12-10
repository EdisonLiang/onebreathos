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
    if (rel === '/') rel = '/capture-chart-compare.html'
    const target = path.normalize(path.join(__dirname, rel))
    if (!target.startsWith(__dirname)) {
      res.writeHead(403)
      res.end('forbidden')
      return
    }
    const buf = await readFile(target)
    const type = target.endsWith('.json')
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
  defaultViewport: { width: 1360, height: 920, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
page.setDefaultTimeout(60000)
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForFunction(() => document.documentElement.dataset.ready === '1')
await page.waitForSelector('.fo-dive-profile-svg')
await page.waitForSelector('#host-uplot canvas, #host-uplot .u-over')
await page.waitForSelector('#canvas-chartjs')
await page.waitForSelector('#host-lwc canvas, #host-lwc table')
await new Promise((r) => setTimeout(r, 400))

const probe = await page.evaluate(() => {
  const custom = !!document.querySelector('.fo-dive-profile-svg .fo-dive-profile-line')
  const uplot = !!document.querySelector('#host-uplot canvas, #host-uplot .u-over')
  const chartjs = !!window.__chartjs
  const lwc = !!window.__lwc
  const meta = window.__diveMeta || {}
  return {
    custom,
    uplot,
    chartjs,
    lwc,
    sourceFile: meta.sourceFile || null,
    maxDepthM: meta.maxDepthM ?? null,
    durationSec: meta.durationSec ?? null,
    rawSampleCount: meta.rawSampleCount ?? null,
    keySampleCount: meta.keySampleCount ?? null,
    libs: {
      uPlot: typeof window.uPlot,
      Chart: typeof window.Chart,
      LightweightCharts: typeof window.LightweightCharts,
    },
  }
})
console.log('probe', JSON.stringify(probe, null, 2))
if (!probe.custom || !probe.uplot || !probe.chartjs || !probe.lwc) {
  console.error('probe failed')
  process.exit(1)
}
if (!String(probe.sourceFile || '').includes('闭气') || !(probe.keySampleCount >= 100)) {
  console.error('full dive-segment samples missing', probe)
  process.exit(1)
}
const dots = await page.evaluate(() => ({
  custom: window.__customDots || 0,
  uplot: window.__uplotDots || 0,
  chartjs: window.__chartjsDots || 0,
  lwc: window.__lwcDots || 0,
}))
console.log('dots', dots)
if ([dots.custom, dots.uplot, dots.chartjs, dots.lwc].some((n) => n < 100)) {
  console.error('not all points marked', dots)
  process.exit(1)
}

const collage = path.join(OUT_DIR, 'fo-chart-compare-collage.png')
await page.$('#collage').then((el) => el.screenshot({ path: collage, type: 'png' }))

const panels = [
  ['#panel-custom', 'fo-chart-custom-svg.png'],
  ['#panel-uplot', 'fo-chart-uplot.png'],
  ['#panel-chartjs', 'fo-chart-chartjs.png'],
  ['#panel-lwc', 'fo-chart-lightweight.png'],
]
for (const [sel, name] of panels) {
  const out = path.join(OUT_DIR, name)
  const el = await page.$(sel)
  await el.screenshot({ path: out, type: 'png' })
  await access(out)
  console.log('wrote', out)
}

await access(collage)
console.log('wrote', collage)
await browser.close()
server.close()
