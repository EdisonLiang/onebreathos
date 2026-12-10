import { createRequire } from 'node:module'
import { mkdir, readFile, access, unlink } from 'node:fs/promises'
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
const ZH = '一息·OS'
const EN = 'OneBreath·OS'

const enOut = path.join(__dirname, '.i18n-en.cjs')
const zhOut = path.join(__dirname, '.i18n-zh.cjs')
buildSync({
  entryPoints: [path.join(PLUGIN_ROOT, 'src/i18n/en.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  outfile: enOut,
})
buildSync({
  entryPoints: [path.join(PLUGIN_ROOT, 'src/i18n/zh.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  outfile: zhOut,
})
const { en } = require(enOut)
const { zh } = require(zhOut)

if (zh.brand !== ZH || zh.brandFull !== ZH || zh.settingsNav.label !== ZH) {
  console.error(JSON.stringify({ error: 'ZH brand mismatch', zh: { brand: zh.brand, brandFull: zh.brandFull, label: zh.settingsNav.label } }))
  process.exit(1)
}
if (en.brand !== EN || en.brandFull !== EN) {
  console.error(JSON.stringify({ error: 'EN brand changed', en: { brand: en.brand, brandFull: en.brandFull } }))
  process.exit(1)
}

const enJson = JSON.stringify(en)
const zhJson = JSON.stringify(zh)
const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-yixi-os-zh.html'
    if (rel === '/i18n-en.json') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(enJson)
      return
    }
    if (rel === '/i18n-zh.json') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(zhJson)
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
  defaultViewport: { width: 1100, height: 780, deviceScaleFactor: 2 },
  args: ['--hide-scrollbars'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/capture-yixi-os-zh.html`, {
  waitUntil: 'networkidle0',
})
await page.waitForFunction(
  () => document.documentElement.dataset.foShotReady === '1',
)

const probe = await page.evaluate((zhName, enName) => {
  const mark = document.querySelector('.fo-brand-mark')?.textContent || ''
  const h2 = document.querySelector('h2')?.textContent || ''
  const body = document.body.innerText
  return {
    zhBrand: document.documentElement.dataset.zhBrand,
    enBrand: document.documentElement.dataset.enBrand,
    mark,
    h2,
    hasZh: body.includes(zhName),
    hasEnNote: body.includes(enName),
    hasOldZhFull: body.includes('一息 · Freediving OS'),
  }
}, ZH, EN)

const out = path.join(OUT_DIR, 'fo-obsidian-yixi-os-zh.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
await unlink(enOut).catch(() => {})
await unlink(zhOut).catch(() => {})

if (
  probe.zhBrand !== ZH ||
  probe.enBrand !== EN ||
  probe.mark !== ZH ||
  probe.h2 !== ZH ||
  !probe.hasZh ||
  !probe.hasEnNote ||
  probe.hasOldZhFull
) {
  console.error(JSON.stringify({ error: '一息·OS ZH brand not shown', probe }, null, 2))
  process.exit(1)
}
console.log(
  JSON.stringify(
    { wrote: out, probe, version: manifest.version },
    null,
    2,
  ),
)
