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
const NAME = 'OneBreath·OS'

const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)
const enSrc = await readFile(path.join(PLUGIN_ROOT, 'src/i18n/en.ts'), 'utf8')
if (manifest.name !== NAME) {
  console.error(JSON.stringify({ error: 'manifest.name mismatch', got: manifest.name }))
  process.exit(1)
}
if (
  !enSrc.includes(`brand: '${NAME}'`) ||
  !enSrc.includes(`brandFull: '${NAME}'`) ||
  !enSrc.includes(`label: '${NAME}'`)
) {
  console.error('EN pack missing OneBreath·OS brand/brandFull/settingsNav.label')
  process.exit(1)
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-onebreath-os.html'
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
  defaultViewport: { width: 1100, height: 780, deviceScaleFactor: 2 },
  args: ['--hide-scrollbars'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/capture-onebreath-os.html`, {
  waitUntil: 'networkidle0',
})
await page.waitForFunction(
  () => document.documentElement.dataset.foShotReady === '1',
)

const probe = await page.evaluate((name) => {
  const body = document.body.innerText
  const mark = document.querySelector('.fo-brand-mark')?.textContent || ''
  const h2 = document.querySelector('h2')?.textContent || ''
  return {
    dataName: document.documentElement.dataset.foName,
    mark,
    h2,
    hasName: body.includes(name),
    hasOldFull: body.includes('OneBreath · Freediving OS'),
    hasYiXi: body.includes('一息'),
  }
}, NAME)

const out = path.join(OUT_DIR, 'fo-obsidian-onebreath-os.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)

if (
  probe.dataName !== NAME ||
  probe.mark !== NAME ||
  probe.h2 !== NAME ||
  !probe.hasName ||
  probe.hasOldFull ||
  probe.hasYiXi
) {
  console.error(JSON.stringify({ error: 'OneBreath·OS display name not shown', probe }, null, 2))
  process.exit(1)
}
console.log(
  JSON.stringify(
    { wrote: out, probe, manifestName: manifest.name, version: manifest.version },
    null,
    2,
  ),
)
