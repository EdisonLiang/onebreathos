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
if (!enSrc.includes("home: 'Home map'") || !enSrc.includes("overview: 'Overview'")) {
  console.error('English pack missing expected chrome strings')
  process.exit(1)
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-i18n-en.html'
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
await page.goto(`http://127.0.0.1:${port}/capture-i18n-en.html`, {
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
    hasHomeMap: body.includes('Home map'),
    hasFollows: body.includes('Follows Obsidian'),
    hasZhDaily: body.includes('总览与日常'),
    hasZhHome: body.includes('总主页'),
  }
})

const out = path.join(OUT_DIR, 'fo-obsidian-i18n-en.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)

if (
  probe.locale !== 'en' ||
  !probe.hasOverview ||
  !probe.hasHomeMap ||
  !probe.hasFollows ||
  probe.hasZhDaily ||
  probe.hasZhHome
) {
  console.error(JSON.stringify({ error: 'English UI not shown', probe }, null, 2))
  process.exit(1)
}
console.log(JSON.stringify({ wrote: out, probe, version: '0.5.6' }, null, 2))
