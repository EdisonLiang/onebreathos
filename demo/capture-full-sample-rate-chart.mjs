import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile, access } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(__dirname, '..')
const OUT_DIR =
  process.env.SHOT_OUT ||
  '/Users/edison/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9f38f022-117a-46d5-918c-e433895727f7/files/media'
const FIT =
  '/Users/edison/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9f38f022-117a-46d5-918c-e433895727f7/files/uploads/南宁市 闭气.fit'
const CHROME =
  process.env.CHROME_PATH ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const puppeteer = require(path.join(PLUGIN_ROOT, 'node_modules/puppeteer-core'))

// Build first so we can import? diveLog is TS — duplicate parse via esbuild-register isn't available.
// Use fit-file-parser + copy of persist logic mirroring diveLog (verified by source checks).
const FitParser = require('fit-file-parser').default || require('fit-file-parser')

const diveLogSrc = await readFile(path.join(PLUGIN_ROOT, 'src/diveLog.ts'), 'utf8')
const viewSrc = await readFile(path.join(PLUGIN_ROOT, 'src/view.ts'), 'utf8')
const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)
if (diveLogSrc.includes('keySamples(profileSamples') || diveLogSrc.includes('keySamples(diveSamples')) {
  console.error('still sparsifying with keySamples on persist path')
  process.exit(1)
}
if (!diveLogSrc.includes('persistDiveSamples') || !diveLogSrc.includes('targetDurationSec')) {
  console.error('persistDiveSamples / targetDurationSec missing')
  process.exit(1)
}
if (!viewSrc.includes('tension: 0') || !viewSrc.includes('data-fo-sample-count')) {
  console.error('chart native-cadence levers missing')
  process.exit(1)
}
if (manifest.version !== '0.5.22') {
  console.error('version', manifest.version)
  process.exit(1)
}

function num(v) {
  if (v == null || v === '') return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}
function asIso(v) {
  if (v instanceof Date) return v.toISOString()
  if (v == null) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}
function annotateSampleTiming(samples) {
  return samples.map((s, i, arr) => {
    if (i === 0) return { ...s }
    const dt = s.timeSec - arr[i - 1].timeSec
    return { ...s, sampleDtSec: Number.isFinite(dt) && dt > 0 ? dt : s.sampleDtSec }
  })
}
function deriveSampleRateHz(samples) {
  const dts = samples.map((s) => s.sampleDtSec).filter((d) => d != null && d > 0)
  if (!dts.length) return null
  const sorted = [...dts].sort((a, b) => a - b)
  const mid = sorted[Math.floor(sorted.length / 2)]
  return mid > 0 ? Number((1 / mid).toFixed(3)) : null
}
function primaryDiveSamples(samples, minDepthM = 1.2, opts = {}) {
  if (samples.length < 3) return samples
  const segs = []
  let cur = null
  for (const s of samples) {
    if (s.depthM >= minDepthM) {
      if (!cur) cur = { max: s.depthM, pts: [] }
      cur.max = Math.max(cur.max, s.depthM)
      cur.pts.push(s)
    } else if (cur) {
      segs.push(cur)
      cur = null
    }
  }
  if (cur) segs.push(cur)
  if (!segs.length) return samples
  segs.sort((a, b) => b.max - a.max)
  const main = segs[0]
  let i0 = samples.indexOf(main.pts[0])
  let i1 = samples.indexOf(main.pts[main.pts.length - 1])
  while (i0 > 0 && samples[i0 - 1].depthM >= 0.4) i0--
  while (i1 < samples.length - 1 && samples[i1 + 1].depthM >= 0.4) i1++
  if (i0 > 0) i0--
  if (i1 < samples.length - 1) i1++
  const target = opts.targetDurationSec
  if (target != null && target > 0) {
    let maxIdx = i0
    for (let i = i0; i <= i1; i++) {
      if (samples[i].depthM > samples[maxIdx].depthM) maxIdx = i
    }
    const maxT = samples[maxIdx].timeSec
    while (i0 > 0 && samples[i1].timeSec - samples[i0].timeSec < target) i0--
    while (i1 < samples.length - 1 && samples[i1].timeSec - samples[i0].timeSec < target)
      i1++
    const span = samples[i1].timeSec - samples[i0].timeSec
    if (span + 1 < target) {
      const half = target / 2
      while (i0 > 0 && maxT - samples[i0].timeSec < half) i0--
      while (i1 < samples.length - 1 && samples[i1].timeSec - maxT < half) i1++
    }
  }
  const slice = samples.slice(i0, i1 + 1)
  const t0 = slice[0].timeSec
  return annotateSampleTiming(
    slice.map((s) => ({ ...s, timeSec: Math.max(0, s.timeSec - t0) })),
  )
}

const buf = await readFile(FIT)
const parser = new FitParser({ force: true, lengthUnit: 'm', temperatureUnit: 'celsius' })
const data = await parser.parseAsync(buf)
const session = data.sessions?.[0] || null
const summary = Array.isArray(data.dive_summary) ? data.dive_summary[0] : data.dive_summary
const records = data.records || []
const samples = []
let t0 = null
let prevT = null
for (const rec of records) {
  const depth = num(rec.depth)
  if (depth == null) continue
  const ts = asIso(rec.timestamp)
  const tMs = ts ? Date.parse(ts) : NaN
  if (t0 == null && Number.isFinite(tMs)) t0 = tMs
  const timeSec =
    t0 != null && Number.isFinite(tMs)
      ? Math.max(0, Math.round((tMs - t0) / 1000))
      : samples.length
  const dt = prevT != null && timeSec > prevT ? timeSec - prevT : null
  prevT = timeSec
  samples.push({
    timeSec,
    depthM: Math.max(0, depth),
    tempC: num(rec.temperature),
    speedMps: num(rec.speed) ?? num(rec.enhanced_speed),
    ascentRateMps: num(rec.ascent_rate) ?? num(rec.vertical_speed),
    heartRateBpm: num(rec.heart_rate) != null ? Math.round(num(rec.heart_rate)) : null,
    sampleDtSec: dt,
  })
}
const durationSec =
  num(summary?.bottom_time) ??
  num(session?.total_timer_time) ??
  samples.reduce((mx, s) => Math.max(mx, s.timeSec), 0)
const profile = primaryDiveSamples(samples, 1.2, { targetDurationSec: durationSec })
const kept = annotateSampleTiming(profile)
const rate = deriveSampleRateHz(kept)
const dive = {
  sourceFile: '南宁市 闭气.fit',
  title: `南宁市 闭气 · ${(num(summary?.max_depth) ?? Math.max(...kept.map((s) => s.depthM))).toFixed(1)}m`,
  maxDepthM: num(summary?.max_depth) ?? Math.max(...kept.map((s) => s.depthM)),
  durationSec,
  sampleRateHz: rate,
  sampleCount: kept.length,
  avgTempC: num(session?.avg_temperature),
  avgSpeedMps: num(session?.avg_speed),
  samples: kept,
  rawCount: samples.length,
  sparsified: false,
}
await writeFile(path.join(__dirname, 'nanning-full-rate.json'), JSON.stringify(dive))
console.log('full-rate', {
  n: dive.sampleCount,
  rate: dive.sampleRateHz,
  durationSec: dive.durationSec,
  ratio: dive.sampleCount / Math.max(dive.durationSec, 1),
})

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-full-sample-rate-chart.html'
    let target = path.normalize(path.join(__dirname, rel))
    if (rel === '/styles.css') target = path.join(PLUGIN_ROOT, 'styles.css')
    const b = await readFile(target)
    const type = target.endsWith('.css')
      ? 'text/css; charset=utf-8'
      : target.endsWith('.json')
        ? 'application/json; charset=utf-8'
        : 'text/html; charset=utf-8'
    res.writeHead(200, { 'Content-Type': type })
    res.end(b)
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
  defaultViewport: { width: 1180, height: 820, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForFunction(() => document.documentElement.dataset.ready === '1')
await page.waitForSelector('[data-fo-sample-count]')

const probe = await page.evaluate(() => {
  const wrap = document.querySelector('[data-fo-sample-count]')
  const chart = window.__chart
  const n = Number(wrap?.getAttribute('data-fo-sample-count') || 0)
  const rate = Number(wrap?.getAttribute('data-fo-sample-rate-hz') || 0)
  const points = chart?.data?.datasets?.[0]?.data?.length || 0
  const tooltipOn = !!(chart && chart.tooltip?.getActiveElements?.().length)
  return {
    n,
    rate,
    points,
    tooltipOn,
    heads: [...document.querySelectorAll('.fo-dive-sample-table thead th')].map(
      (th) => th.textContent,
    ),
    tableRows: document.querySelectorAll('.fo-dive-sample-table tbody tr').length,
    yuzhou: /语宙|Writing OS/i.test(document.body.innerText),
    text: document.body.innerText.slice(0, 400),
  }
})
console.log('probe', JSON.stringify(probe, null, 2))
if (
  probe.points < 150 ||
  probe.n < 150 ||
  probe.points !== probe.n ||
  !(probe.rate >= 0.8 && probe.rate <= 1.2) ||
  !probe.tooltipOn ||
  !probe.heads.some((h) => /速度|Speed/i.test(h || '')) ||
  !probe.heads.some((h) => /温度|Temp/i.test(h || '')) ||
  probe.tableRows !== probe.n ||
  probe.yuzhou
) {
  console.error('probe failed — expected full ~1Hz dive segment')
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-full-sample-rate-chart.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
console.log('wrote', out)
console.log('version', manifest.version)
