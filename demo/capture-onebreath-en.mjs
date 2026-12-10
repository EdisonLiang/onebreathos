import { createRequire } from 'node:module'
import { mkdir, readFile, access } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire as cr } from 'node:module'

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

// Unit-check locale resolver without Obsidian runtime
const i18nSrc = await readFile(
  path.join(PLUGIN_ROOT, 'src/i18n/index.ts'),
  'utf8',
)
const enSrc = await readFile(path.join(PLUGIN_ROOT, 'src/i18n/en.ts'), 'utf8')
if (!i18nSrc.includes('getLanguage') || !i18nSrc.includes('resolveObsidianLocale')) {
  console.error('i18n missing Obsidian language binding')
  process.exit(1)
}
if (!enSrc.includes("brand: 'OneBreath'") || enSrc.includes("brand: '一息'") || enSrc.includes("'一息 ·")) {
  console.error('EN pack still has 一息 brand (want OneBreath)')
  process.exit(1)
}
if (!enSrc.includes("overview: 'Overview'")) {
  console.error('English pack missing Overview')
  process.exit(1)
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-onebreath-en.html'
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
await page.goto(`http://127.0.0.1:${port}/capture-onebreath-en.html`, {
  waitUntil: 'networkidle0',
})
await page.waitForFunction(
  () => document.documentElement.dataset.foShotReady === '1',
)

const probe = await page.evaluate(() => {
  const body = document.body.innerText
  return {
    locale: document.documentElement.dataset.foLocale,
    hasOverview: body.includes('Overview'),
    hasOneBreath: body.includes('OneBreath'),
    hasBrandMark: !!document.querySelector('.fo-brand-mark') && document.querySelector('.fo-brand-mark').textContent === 'OneBreath',
    hasYiXiBrand: body.includes('一息'),
    hasFollows: body.includes('Follows Obsidian'),
  }
})

const out = path.join(OUT_DIR, 'fo-obsidian-onebreath-en.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)

if (
  probe.locale !== 'en' ||
  !probe.hasOverview ||
  !probe.hasOneBreath ||
  !probe.hasBrandMark ||
  probe.hasYiXiBrand ||
  !probe.hasFollows
) {
  console.error(JSON.stringify({ error: 'OneBreath brand missing or 一息 still present', probe }, null, 2))
  process.exit(1)
}
console.log(JSON.stringify({ wrote: out, probe, version: '0.5.7' }, null, 2))
