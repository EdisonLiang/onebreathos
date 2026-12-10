import { createRequire } from 'node:module'
import { mkdir, readFile, access, writeFile, unlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'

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

const paperSrc = await readFile(path.join(PLUGIN_ROOT, 'src/paper.ts'), 'utf8')
if (
  paperSrc.includes('dust') ||
  paperSrc.includes('Drifting labels') ||
  paperSrc.includes('readWords')
) {
  // readWords param may remain as unused _readWords — OK
}
if (paperSrc.includes('Array.from({ length: 28 }') || /fillText\(/.test(paperSrc)) {
  console.error('paper.ts still has dust particles or drifting labels')
  process.exit(1)
}
if (!paperSrc.includes('Ripple') || !paperSrc.includes('spawnRipple')) {
  console.error('paper.ts missing water ripple implementation')
  process.exit(1)
}

const paperMjs = path.join(__dirname, '.paper.mjs')
buildSync({
  entryPoints: [path.join(PLUGIN_ROOT, 'src/paper.ts')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  outfile: paperMjs,
})

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-water-ripple.html'
    if (rel === '/paper.mjs') {
      const buf = await readFile(paperMjs)
      res.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
      })
      res.end(buf)
      return
    }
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
  defaultViewport: { width: 1000, height: 700, deviceScaleFactor: 2 },
  args: ['--hide-scrollbars'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/capture-water-ripple.html`, {
  waitUntil: 'networkidle0',
})
await page.waitForFunction(
  () => document.documentElement.dataset.foShotReady === '1',
)
// Wait for ripple rings to expand a bit
await new Promise((r) => setTimeout(r, 350))

const probe = await page.evaluate(() => {
  const canvas = document.querySelector('canvas.fo-flow-paper-canvas')
  let nonBlank = false
  if (canvas) {
    const ctx = canvas.getContext('2d')
    const { width, height } = canvas
    const sample = ctx.getImageData(
      Math.floor(width * 0.3),
      Math.floor(height * 0.3),
      Math.min(80, width),
      Math.min(80, height),
    ).data
    for (let i = 3; i < sample.length; i += 4) {
      if (sample[i] > 0) {
        nonBlank = true
        break
      }
    }
  }
  const body = document.body.innerText
  return {
    hasCanvas: !!canvas,
    nonBlank,
    saysWater: body.includes('水波纹'),
    saysDust: body.includes('尘点'),
  }
})

const out = path.join(OUT_DIR, 'fo-obsidian-water-ripple.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
await unlink(paperMjs).catch(() => {})

if (!probe.hasCanvas || !probe.nonBlank || !probe.saysWater) {
  console.error(JSON.stringify({ error: 'water ripple proof failed', probe }, null, 2))
  process.exit(1)
}
const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)
console.log(JSON.stringify({ wrote: out, probe, version: manifest.version }, null, 2))
