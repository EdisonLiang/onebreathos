import { createRequire } from 'node:module'
import { mkdir, readFile, access, copyFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import esbuild from 'esbuild'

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

const fieldSrc = await readFile(
  path.join(PLUGIN_ROOT, 'src/feelingPoolField.ts'),
  'utf8',
)
const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)
const feed = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'update-feed.json'), 'utf8'),
)
const pkg = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'package.json'), 'utf8'),
)

const checks = [
  [manifest.version === '0.5.41', `manifest ${manifest.version}`],
  [pkg.version === '0.5.41', `package ${pkg.version}`],
  [feed.version === '0.5.41', `feed ${feed.version}`],
  [fieldSrc.includes('ALL_STATES'), 'ALL_STATES'],
  [/Every status type/.test(fieldSrc), 'doc all types'],
  [fieldSrc.includes("≥1 ambient ring per status"), 'per-type ambient'],
  [/proximity \* \(0\.26/.test(fieldSrc), 'slightly stronger pull'],
  [fieldSrc.includes('pickAttractTarget'), 'still single lock'],
]
for (const [ok, msg] of checks) {
  if (!ok) {
    console.error('check failed:', msg)
    process.exit(1)
  }
}

const bundled = await esbuild.build({
  entryPoints: [path.join(PLUGIN_ROOT, 'src/feelingPoolField.ts')],
  bundle: true,
  write: false,
  format: 'iife',
  globalName: 'FoFeelingPoolField',
  platform: 'browser',
  target: ['es2020'],
})
const iife =
  bundled.outputFiles[0].text +
  '\nwindow.bindFeelingPoolField = FoFeelingPoolField.bindFeelingPoolField;\n'
const bundlePath = path.join(__dirname, 'feeling-pool-field.bundle.js')
await writeFile(bundlePath, iife)

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-feeling-attract-all-types.html'
    let target = path.normalize(path.join(__dirname, rel))
    if (rel === '/styles.css') target = path.join(PLUGIN_ROOT, 'styles.css')
    if (rel === '/feeling-pool-field.bundle.js') target = bundlePath
    const buf = await readFile(target)
    res.writeHead(200, {
      'Content-Type': target.endsWith('.css')
        ? 'text/css; charset=utf-8'
        : target.endsWith('.js')
          ? 'text/javascript; charset=utf-8'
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
  defaultViewport: { width: 1100, height: 640, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForFunction(() => document.documentElement.dataset.ready === '1', {
  timeout: 15000,
})
await new Promise((r) => setTimeout(r, 180))

const probe = await page.evaluate(() => {
  const canvas = document.querySelector('.fo-pool-field-canvas')
  const text = document.body.innerText
  const legend = [...document.querySelectorAll('[data-fo-pool-state]')].map((n) =>
    n.getAttribute('data-fo-pool-state'),
  )
  return {
    versionBadge: !!document.querySelector('.badge')?.textContent.includes(
      '0.5.41',
    ),
    field: !!document.querySelector('[data-fo-pool-field]'),
    canvas: !!canvas && canvas.width > 100,
    cursor: !document.getElementById('cursor')?.hidden,
    allTypesFlag: document.documentElement.dataset.allTypes === '1',
    legend: legend,
    hasAllLegend: ['记下', '在想', '用上', '放一放'].every((s) =>
      legend.includes(s),
    ),
    zh: text.includes('四态') && text.includes('均可吸附'),
    en: /All four status rings attract/i.test(text),
    yuzhou: /语宙|Writing OS/i.test(text),
  }
})

if (
  !probe.versionBadge ||
  !probe.canvas ||
  !probe.cursor ||
  !probe.allTypesFlag ||
  !probe.hasAllLegend ||
  !probe.zh ||
  probe.yuzhou
) {
  console.error('probe failed', probe)
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-feeling-attract-all-types.png')
await page.screenshot({ path: out, type: 'png' })
await copyFile(
  out,
  path.join(ARTIFACTS, 'fo-obsidian-feeling-attract-all-types.png'),
)
await browser.close()
server.close()
await access(out)
console.log(JSON.stringify({ wrote: out, probe }, null, 2))
