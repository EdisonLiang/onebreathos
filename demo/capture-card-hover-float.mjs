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

const css = await readFile(path.join(PLUGIN_ROOT, 'styles.css'), 'utf8')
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
  [manifest.version === '0.5.29', `manifest ${manifest.version}`],
  [pkg.version === '0.5.29', `package ${pkg.version}`],
  [feed.version === '0.5.29', `feed ${feed.version}`],
  [css.includes('In-page card hover float'), 'hover float comment'],
  [css.includes('translate(-2px, -2px)'), 'NW lift'],
  [css.includes('box-shadow: 6px 6px 0 var(--fo-ink-12)'), 'deeper hard shadow'],
  [css.includes('.fo-set-card') && css.includes('.fo-feeling-card') && css.includes('.fo-cycle-card'), 'desk/feeling/board'],
  [css.includes('.fo-resource-card') && css.includes('.fo-review-panel'), 'resources/review'],
  [css.includes('(hover: hover) and (pointer: fine)'), 'fine pointer gate'],
  [css.includes('prefers-reduced-motion'), 'reduced motion'],
  [!css.includes('Writing OS') && !/语宙/.test(css.split('In-page card hover float')[1]?.slice(0, 800) || ''), 'no product name in new block body'],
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
    if (rel === '/') rel = '/capture-card-hover-float.html'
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
  defaultViewport: { width: 1240, height: 860, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForFunction(() => document.documentElement.dataset.ready === '1')

const target = await page.$('[data-fo-hover-demo="desk"]')
if (!target) {
  console.error('hover target missing')
  process.exit(1)
}
await target.hover()
await new Promise((r) => setTimeout(r, 220))

const probe = await page.evaluate(() => {
  const el = document.querySelector('[data-fo-hover-demo="desk"]')
  const cs = getComputedStyle(el)
  const text = document.body.innerText
  const matrix = cs.transform
  let tx = 0
  let ty = 0
  if (matrix && matrix !== 'none') {
    const m = matrix.match(/matrix\(([^)]+)\)/)
    if (m) {
      const parts = m[1].split(',').map((x) => Number(x.trim()))
      tx = parts[4]
      ty = parts[5]
    }
  }
  return {
    versionBadge: !!document.querySelector('.badge')?.textContent.includes('0.5.29'),
    title: text.includes('悬停抬升'),
    hasDesk: !!document.querySelector('[data-fo-hover-demo="desk"]'),
    hasFeeling: !!document.querySelector('[data-fo-hover-demo="feeling"]'),
    hasBoard: !!document.querySelector('[data-fo-hover-demo="board"]'),
    hasResources: !!document.querySelector('[data-fo-hover-demo="resources"]'),
    hasReview: !!document.querySelector('[data-fo-hover-demo="review"]'),
    transform: cs.transform,
    tx,
    ty,
    shadow: cs.boxShadow,
    lifted: tx <= -1.5 && ty <= -1.5,
    shadowGrown: /6px/.test(cs.boxShadow) || /8px/.test(cs.boxShadow),
    yuzhou: /语宙|Writing OS/i.test(text),
  }
})
console.log('probe', JSON.stringify(probe, null, 2))
if (
  !probe.versionBadge ||
  !probe.title ||
  !probe.hasDesk ||
  !probe.hasFeeling ||
  !probe.hasBoard ||
  !probe.hasResources ||
  !probe.hasReview ||
  !probe.lifted ||
  !probe.shadowGrown ||
  probe.yuzhou
) {
  console.error('probe failed')
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-card-hover-float.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
console.log('wrote', out)
console.log('version', manifest.version)
