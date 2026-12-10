import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile, access, unlink } from 'node:fs/promises'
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

const banned = [/语宙/, /Writing OS/i, /writing os/i]
const scan = (obj, pathAcc = '') => {
  const hits = []
  if (typeof obj === 'string') {
    for (const re of banned) {
      if (re.test(obj)) hits.push({ path: pathAcc, text: obj })
    }
    return hits
  }
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      hits.push(...scan(v, pathAcc ? `${pathAcc}.${k}` : k))
    }
  }
  return hits
}
const hits = [...scan(en, 'en'), ...scan(zh, 'zh')]
if (hits.length) {
  console.error(JSON.stringify({ error: 'banned copy still in i18n', hits }, null, 2))
  process.exit(1)
}

const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)
if (/语宙|Writing OS/i.test(manifest.description || '')) {
  console.error('manifest.description still has banned copy')
  process.exit(1)
}

const enJson = JSON.stringify(en)
const zhJson = JSON.stringify(zh)

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-no-yuzhou-copy.html'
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
  defaultViewport: { width: 900, height: 720, deviceScaleFactor: 2 },
  args: ['--hide-scrollbars'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/capture-no-yuzhou-copy.html`, {
  waitUntil: 'networkidle0',
})
await page.waitForFunction(
  () => document.documentElement.dataset.foShotReady === '1',
)

const probe = await page.evaluate(() => {
  const body = document.body.innerText
  return {
    clean: document.documentElement.dataset.foClean === '1',
    hits: document.documentElement.dataset.foHits || '',
    hasYuzhou: /语宙/.test(body),
    hasWritingOs: /Writing OS/i.test(body),
    // The chip may mention banned terms as labels of what was removed — exclude chip
    bodySansChip: body.replace(/User-facing copy check[\s\S]*?(PASS|FAIL)[^\n]*/, ''),
  }
})

const out = path.join(OUT_DIR, 'fo-obsidian-no-yuzhou-copy.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
await unlink(enOut).catch(() => {})
await unlink(zhOut).catch(() => {})

const bodyBanned =
  /语宙/.test(probe.bodySansChip) || /Writing OS/i.test(probe.bodySansChip)
if (!probe.clean || bodyBanned) {
  console.error(JSON.stringify({ error: 'banned copy visible', probe }, null, 2))
  process.exit(1)
}
console.log(
  JSON.stringify(
    { wrote: out, probe: { clean: probe.clean }, version: manifest.version },
    null,
    2,
  ),
)
