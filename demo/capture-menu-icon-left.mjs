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

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-menu-icon-left.html'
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
  defaultViewport: { width: 360, height: 760, deviceScaleFactor: 2 },
  args: ['--hide-scrollbars'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/capture-menu-icon-left.html`, {
  waitUntil: 'networkidle0',
})
await page.waitForFunction(
  () => document.documentElement.dataset.foShotReady === '1',
)

const probe = await page.evaluate(() => {
  const btns = [...document.querySelectorAll('.fo-room-btn')]
  const rows = btns.map((btn) => {
    const icon = btn.querySelector('.fo-room-icon')
    const label = btn.querySelector('.fo-room-label')
    const br = btn.getBoundingClientRect()
    const ir = icon.getBoundingClientRect()
    const lr = label.getBoundingClientRect()
    const cs = getComputedStyle(btn)
    return {
      justify: cs.justifyContent,
      iconInset: Math.round(ir.left - br.left),
      labelAfterIcon: Math.round(lr.left - ir.right),
      rightSlack: Math.round(br.right - lr.right),
      leftSlack: Math.round(ir.left - br.left),
    }
  })
  const nav = document.querySelector('.fo-room-nav')
  const navPad = nav ? getComputedStyle(nav).paddingLeft : ''
  // Group is left-aligned when icon sits near left padding and right slack >> left slack
  const leftAligned = rows.every(
    (r) =>
      (r.justify === 'flex-start' || r.justify === 'flow-start') &&
      r.iconInset <= 20 &&
      r.rightSlack > r.leftSlack + 20,
  )
  return { leftAligned, navPad, rows }
})

const out = path.join(OUT_DIR, 'fo-obsidian-menu-icon-left.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
if (!probe.leftAligned) {
  console.error(JSON.stringify({ error: 'icon+label still centered', probe }, null, 2))
  process.exit(1)
}
console.log(JSON.stringify({ wrote: out, probe }, null, 2))
