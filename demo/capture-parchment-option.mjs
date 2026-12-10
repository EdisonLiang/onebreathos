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
const theme = await readFile(path.join(PLUGIN_ROOT, 'src/theme.ts'), 'utf8')
const settings = await readFile(path.join(PLUGIN_ROOT, 'src/settings.ts'), 'utf8')
const types = await readFile(path.join(PLUGIN_ROOT, 'src/types.ts'), 'utf8')
const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)

for (const [label, hay, needle] of [
  ['theme', theme, "this.skin() === 'parchment'"],
  ['theme', theme, 'PARCHMENT_SKIN_CLASS'],
  ['types', types, "themeSkin: 'default'"],
  ['settings', settings, "t('appearance.skin')"],
  ['css', css, '--fo-paper: #f7f4ee'],
  ['css', css, 'body.fo-skin-parchment .fo-os-root'],
  ['css', css, 'repeating-conic-gradient'],
]) {
  if (!hay.includes(needle)) {
    console.error('missing', label, needle)
    process.exit(1)
  }
}
if (theme.includes("body.classList.add('fo-skin-parchment')")) {
  console.error('parchment still forced via classList.add')
  process.exit(1)
}
if (manifest.version !== '0.5.14') {
  console.error('manifest version', manifest.version)
  process.exit(1)
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-parchment-option.html'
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
  defaultViewport: { width: 1280, height: 820, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForSelector('[data-fo-setting="skin"]')
await page.waitForSelector('.fo-page-title')

const probe = await page.evaluate(() => {
  const root = document.querySelector('.fo-os-root')
  const title = document.querySelector('.fo-page-title')
  const skinRow = document.querySelector('[data-fo-setting="skin"]')
  const cs = getComputedStyle(root)
  const bodyHas = document.body.classList.contains('fo-skin-parchment')
  const text = document.body.innerText
  return {
    paper: cs.getPropertyValue('--fo-paper').trim(),
    accent: cs.getPropertyValue('--fo-accent').trim(),
    crimson: cs.getPropertyValue('--fo-crimson').trim(),
    copper: cs.getPropertyValue('--fo-copper').trim(),
    titleColor: getComputedStyle(title).color,
    titleSize: getComputedStyle(title).fontSize,
    bodyHas,
    skinLabel: skinRow?.textContent?.includes('视觉风格') || false,
    skinValue: skinRow?.textContent?.includes('羊皮纸') || false,
    yuzhou: /语宙|Writing OS/i.test(text),
    hasSunburst:
      getComputedStyle(document.querySelector('.fo-page-header'), '::before')
        .content !== 'none',
  }
})
console.log('probe', JSON.stringify(probe, null, 2))

if (probe.yuzhou) {
  console.error('user-facing 语宙 / Writing OS copy')
  process.exit(1)
}
if (!probe.bodyHas || !probe.skinLabel || !probe.skinValue) {
  console.error('skin option / parchment class missing', probe)
  process.exit(1)
}
if (probe.paper !== '#e8d5a8' && !probe.paper.includes('232')) {
  console.warn('parchment paper unexpected', probe.paper)
}

const out = path.join(OUT_DIR, 'fo-obsidian-parchment-option.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
console.log('wrote', out)
console.log('version', manifest.version)
