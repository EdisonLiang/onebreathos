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
const modals = await readFile(path.join(PLUGIN_ROOT, 'src/modals.ts'), 'utf8')
const diveLog = await readFile(path.join(PLUGIN_ROOT, 'src/diveLog.ts'), 'utf8')
const zh = await readFile(path.join(PLUGIN_ROOT, 'src/i18n/zh.ts'), 'utf8')
const css = await readFile(path.join(PLUGIN_ROOT, 'styles.css'), 'utf8')
const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)

if (!diveLog.includes('deleteDiveLogNote') || !diveLog.includes('vault.trash')) {
  console.error('deleteDiveLogNote missing')
  process.exit(1)
}
if (!modals.includes('DiveLogDeleteModal') || !view.includes('DiveLogDeleteModal')) {
  console.error('delete modal wiring missing')
  process.exit(1)
}
if (!zh.includes("delete: '删除日志'") || !zh.includes('deleteConfirm')) {
  console.error('i18n delete strings missing')
  process.exit(1)
}
if (!css.includes('fo-btn-danger') || !css.includes('fo-dive-row-delete')) {
  console.error('delete styles missing')
  process.exit(1)
}
if (manifest.version !== '0.5.23') {
  console.error('version', manifest.version)
  process.exit(1)
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-dive-log-delete.html'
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
  defaultViewport: { width: 1180, height: 780, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForFunction(() => document.documentElement.dataset.ready === '1')
await page.waitForSelector('[data-fo-dive-delete-confirm="1"]')

const probe = await page.evaluate(() => {
  const text = document.body.innerText
  return {
    confirm: !!document.querySelector('[data-fo-dive-delete-confirm="1"]'),
    deleteBtn: !!document.querySelector('[data-fo-dive-delete="1"]'),
    title: text.includes('删除潜水日志'),
    body: text.includes('移入回收站'),
    listDelete: text.includes('删除日志'),
    yuzhou: /语宙|Writing OS/i.test(text),
  }
})
console.log('probe', JSON.stringify(probe, null, 2))
if (
  !probe.confirm ||
  !probe.deleteBtn ||
  !probe.title ||
  !probe.body ||
  !probe.listDelete ||
  probe.yuzhou
) {
  console.error('probe failed')
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-dive-log-delete.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
console.log('wrote', out)
console.log('version', manifest.version)
