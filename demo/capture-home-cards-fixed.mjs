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
  [manifest.version === '0.5.31', `manifest ${manifest.version}`],
  [pkg.version === '0.5.31', `package ${pkg.version}`],
  [feed.version === '0.5.31', `feed ${feed.version}`],
  [css.includes('.fo-home-cta,') && css.includes('fo-page-hero > .fo-home-cta'), 'hero css'],
  [css.includes('.fo-home-cta,\n  .fo-set-card') || css.includes('.fo-home-cta,\n    .fo-set-card') || /\.fo-home-tile,\n\s*\.fo-home-cta,/.test(css), 'hover includes home-cta'],
  [view.includes("cls: 'fo-capability-card'") && view.includes("role: 'button'"), 'capability div card'],
  [!view.includes("createEl('button', {\n      cls: 'fo-capability-card'"), 'no button capability'],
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
    if (rel === '/') rel = '/capture-home-cards-fixed.html'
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
  defaultViewport: { width: 1200, height: 740, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForFunction(() => document.documentElement.dataset.ready === '1')

const cta = await page.$('[data-fo-hover-demo="cta"]')
await cta.hover()
await new Promise((r) => setTimeout(r, 220))

const probe = await page.evaluate(() => {
  const ctaEl = document.querySelector('[data-fo-hover-demo="cta"]')
  const abEl = document.querySelector('[data-fo-hover-demo="ability"]')
  const cs = getComputedStyle(ctaEl)
  const abs = getComputedStyle(abEl)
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
  const text = document.body.innerText
  const abBox = abEl.getBoundingClientRect()
  const h3 = abEl.querySelector('h3')
  const h3Box = h3.getBoundingClientRect()
  const titleInside =
    h3Box.left >= abBox.left - 1 &&
    h3Box.right <= abBox.right + 1 &&
    h3Box.top >= abBox.top - 1
  return {
    versionBadge: !!document.querySelector('.badge')?.textContent.includes('0.5.31'),
    lifted: tx <= -1.5 && ty <= -1.5,
    shadowGrown: /6px/.test(cs.boxShadow),
    abilityTag: abEl.tagName.toLowerCase(),
    abilityBg: abs.backgroundColor,
    abilityDisplay: abs.display,
    titleInside,
    hasFill: abs.backgroundColor !== 'rgba(0, 0, 0, 0)' && abs.backgroundColor !== 'transparent',
    nextGroup: text.includes('下一组') && text.includes('蹼频与踝柔'),
    abilityTitle: text.includes('能力画像'),
    yuzhou: /语宙|Writing OS/i.test(text),
    heroKids: document.querySelectorAll('[data-fo-home-hero] > *').length,
  }
})
console.log('probe', JSON.stringify(probe, null, 2))
if (
  !probe.versionBadge ||
  !probe.lifted ||
  !probe.shadowGrown ||
  probe.abilityTag !== 'div' ||
  !probe.titleInside ||
  !probe.hasFill ||
  !probe.nextGroup ||
  !probe.abilityTitle ||
  probe.heroKids !== 2 ||
  probe.yuzhou
) {
  console.error('probe failed')
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-home-cards-fixed.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
console.log('wrote', out)
console.log('version', manifest.version)
