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
const notes = await readFile(path.join(PLUGIN_ROOT, 'src/notes.ts'), 'utf8')
const modals = await readFile(path.join(PLUGIN_ROOT, 'src/modals.ts'), 'utf8')
const css = await readFile(path.join(PLUGIN_ROOT, 'styles.css'), 'utf8')
const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)

const checks = [
  [view.includes('碎片会孵化') && view.includes('fo-pool-columns'), 'kanban title + board'],
  [view.includes('FeelingHatchModal') && view.includes('用上 · 破壳'), 'hatch wiring'],
  [notes.includes('hatchFeelingNote') && notes.includes('FEELING_COLUMNS'), 'notes hatch API'],
  [modals.includes('FeelingHatchModal') && modals.includes('破壳门禁'), 'hatch modal'],
  [css.includes('.fo-pool-columns') && css.includes('.fo-feeling-move.is-hatch'), 'pool styles'],
  [manifest.version === '0.5.25', `version ${manifest.version}`],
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
    if (rel === '/') rel = '/capture-feeling-pool-restored.html'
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
  defaultViewport: { width: 1220, height: 820, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForFunction(() => document.documentElement.dataset.ready === '1')

const probe = await page.evaluate(() =>
  JSON.parse(document.documentElement.dataset.probe || '{}'),
)
console.log('probe', JSON.stringify(probe, null, 2))
if (
  !probe.title ||
  !probe.board ||
  !probe.hatch ||
  !probe.cols ||
  !probe.ritual ||
  !probe.coldList ||
  probe.yuzhou ||
  !probe.poolNav
) {
  console.error('probe failed')
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-feeling-pool-restored.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
console.log('wrote', out)
console.log('version', manifest.version)
