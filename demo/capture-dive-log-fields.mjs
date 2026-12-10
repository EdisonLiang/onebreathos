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
  process.env.FIT_PATH ||
  '/Users/edison/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9f38f022-117a-46d5-918c-e433895727f7/files/uploads/南宁市 闭气.fit'
const CHROME =
  process.env.CHROME_PATH ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const puppeteer = require(path.join(PLUGIN_ROOT, 'node_modules/puppeteer-core'))
const FitParser = require('fit-file-parser').default || require('fit-file-parser')

const diveLog = await readFile(path.join(PLUGIN_ROOT, 'src/diveLog.ts'), 'utf8')
const view = await readFile(path.join(PLUGIN_ROOT, 'src/view.ts'), 'utf8')
const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)
if (
  !diveLog.includes('sampleRateHz') ||
  !diveLog.includes('speedMps') ||
  !diveLog.includes('ascentRateMps')
) {
  console.error('diveLog fields missing')
  process.exit(1)
}
if (!view.includes('colSpeed') || !view.includes('sampleRate')) {
  console.error('view sample table columns missing')
  process.exit(1)
}
if (manifest.version !== '0.5.21') {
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
  if (typeof v === 'string' || typeof v === 'number') {
    const d = new Date(v)
    if (!Number.isNaN(d.getTime())) return d.toISOString()
  }
  return null
}
function keySamples(samples, maxPoints = 200) {
  if (samples.length <= maxPoints) return samples
  const out = []
  for (let i = 0; i < maxPoints; i++) {
    out.push(samples[Math.round((i * (samples.length - 1)) / (maxPoints - 1))])
  }
  return out
}
function annotateSampleTiming(samples) {
  return samples.map((s, i, arr) => {
    if (i === 0) return { ...s }
    const dt = s.timeSec - arr[i - 1].timeSec
    return {
      ...s,
      sampleDtSec: Number.isFinite(dt) && dt > 0 ? dt : s.sampleDtSec,
    }
  })
}
function deriveSampleRateHz(samples) {
  const dts = samples
    .map((s) => s.sampleDtSec)
    .filter((d) => d != null && d > 0)
  if (!dts.length) return null
  const sorted = [...dts].sort((a, b) => a - b)
  const mid = sorted[Math.floor(sorted.length / 2)]
  return mid > 0 ? Number((1 / mid).toFixed(3)) : null
}
function primaryDiveSamples(samples, minDepthM = 1.2) {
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
  const slice = samples.slice(i0, i1 + 1)
  const t0 = slice[0]?.timeSec ?? 0
  return annotateSampleTiming(
    slice.map((s) => ({ ...s, timeSec: Math.max(0, s.timeSec - t0) })),
  )
}

const buf = await readFile(FIT)
const parser = new FitParser({
  force: true,
  lengthUnit: 'm',
  temperatureUnit: 'celsius',
})
const data = await parser.parseAsync(buf)
const session = (data.sessions && data.sessions[0]) || null
const summary = Array.isArray(data.dive_summary)
  ? data.dive_summary[0]
  : data.dive_summary
const records = Array.isArray(data.records) ? data.records : []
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
    heartRateBpm: (() => {
      const hr = num(rec.heart_rate)
      return hr != null ? Math.round(hr) : null
    })(),
    sampleDtSec: dt,
  })
}
const profile = primaryDiveSamples(samples)
const kept = annotateSampleTiming(keySamples(profile, 200))
const dts = kept.map((s) => s.sampleDtSec).filter((d) => d != null && d > 0)
const speeds = kept.map((s) => s.speedMps).filter((v) => v != null)
const temps = kept.map((s) => s.tempC).filter((v) => v != null)
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const dive = {
  sourceFile: '南宁市 闭气.fit',
  source: 'fit',
  title: `南宁市 闭气 · ${(num(summary?.max_depth) ?? Math.max(...kept.map((s) => s.depthM))).toFixed(1)}m`,
  datetime: asIso(session?.start_time),
  maxDepthM: num(summary?.max_depth) ?? Math.max(...kept.map((s) => s.depthM)),
  avgDepthM: num(summary?.avg_depth),
  durationSec: num(summary?.bottom_time) ?? kept.at(-1)?.timeSec ?? 0,
  sampleRateHz: deriveSampleRateHz(kept),
  avgSpeedMps: num(session?.avg_speed) ?? avg(speeds),
  maxSpeedMps: num(session?.max_speed) ?? (speeds.length ? Math.max(...speeds) : null),
  avgTempC: num(session?.avg_temperature) ?? avg(temps),
  minTempC: num(session?.min_temperature) ?? (temps.length ? Math.min(...temps) : null),
  maxTempC: num(session?.max_temperature) ?? (temps.length ? Math.max(...temps) : null),
  surfaceIntervalSec: num(summary?.surface_interval),
  mode: session?.sub_sport || session?.sport || null,
  device: 'garmin',
  samples: kept,
  rawCount: samples.length,
  dtProbe: dts.slice(0, 5),
}

await writeFile(
  path.join(__dirname, 'nanning-dive-fields.json'),
  JSON.stringify(dive, null, 2),
)
await mkdir(
  '/Users/edison/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9f38f022-117a-46d5-918c-e433895727f7/files/demo',
  { recursive: true },
)
await writeFile(
  '/Users/edison/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9f38f022-117a-46d5-918c-e433895727f7/files/demo/nanning-dive-fields.json',
  JSON.stringify(dive, null, 2),
)
console.log('dive summary', {
  n: dive.samples.length,
  sampleRateHz: dive.sampleRateHz,
  avgSpeedMps: dive.avgSpeedMps,
  avgTempC: dive.avgTempC,
  surfaceIntervalSec: dive.surfaceIntervalSec,
})

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-dive-log-fields.html'
    let target = path.normalize(path.join(__dirname, rel))
    if (rel === '/styles.css') target = path.join(PLUGIN_ROOT, 'styles.css')
    const buf2 = await readFile(target)
    const type = target.endsWith('.css')
      ? 'text/css; charset=utf-8'
      : target.endsWith('.json')
        ? 'application/json; charset=utf-8'
        : 'text/html; charset=utf-8'
    res.writeHead(200, { 'Content-Type': type })
    res.end(buf2)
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
  defaultViewport: { width: 1180, height: 900, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForFunction(() => document.documentElement.dataset.ready === '1')
await page.waitForSelector('.fo-dive-sample-table tbody tr')
await page.evaluate(() => {
  const table = document.querySelector('.fo-dive-sample-table-wrap')
  const main = document.querySelector('.main')
  if (table && main) {
    const top = table.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop - 80
    main.scrollTop = Math.max(0, top)
  }
})
await new Promise((r) => setTimeout(r, 200))

const probe = await page.evaluate(() => {
  const rows = document.querySelectorAll('.fo-dive-sample-table tbody tr')
  const heads = [...document.querySelectorAll('.fo-dive-sample-table thead th')].map(
    (th) => th.textContent,
  )
  const detail = document.body.innerText
  return {
    rows: rows.length,
    heads,
    hasRate: detail.includes('采样率') && /\d+(\.\d+)?\s*Hz/.test(detail),
    hasSpeed: detail.includes('速度'),
    hasTemp: detail.includes('温度'),
    yuzhou: /语宙|Writing OS/i.test(detail),
    engine: !!document.querySelector('[data-fo-profile-engine="chartjs"]'),
  }
})
console.log('probe', JSON.stringify(probe, null, 2))
if (
  probe.rows < 50 ||
  !probe.heads.some((h) => /速度|Speed/i.test(h || '')) ||
  !probe.heads.some((h) => /温度|Temp/i.test(h || '')) ||
  !probe.hasRate ||
  !probe.hasSpeed ||
  !probe.hasTemp ||
  probe.yuzhou
) {
  console.error('probe failed')
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-dive-log-fields.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
console.log('wrote', out)
console.log('version', manifest.version)
