import { createRequire } from 'node:module'
import { mkdir, readFile, access, copyFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import esbuild from 'esbuild'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(__dirname, '..')
const OUT_DIR =
  process.env.SHOT_OUT ||
  '/Users/edison/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9f38f022-117a-46d5-918c-e433895727f7/files/media'
const ARTIFACTS =
  '/Users/edison/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9f38f022-117a-46d5-918c-e433895727f7/files/artifacts'
const CHROME =
  process.env.CHROME_PATH ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const puppeteer = require(path.join(PLUGIN_ROOT, 'node_modules/puppeteer-core'))

const view = await readFile(path.join(PLUGIN_ROOT, 'src/view.ts'), 'utf8')
const fieldSrc = await readFile(
  path.join(PLUGIN_ROOT, 'src/feelingPoolField.ts'),
  'utf8',
)
const css = await readFile(path.join(PLUGIN_ROOT, 'styles.css'), 'utf8')
const zh = await readFile(path.join(PLUGIN_ROOT, 'src/i18n/zh.ts'), 'utf8')
const en = await readFile(path.join(PLUGIN_ROOT, 'src/i18n/en.ts'), 'utf8')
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
  [manifest.version === '0.5.36', `manifest ${manifest.version}`],
  [pkg.version === '0.5.36', `package ${pkg.version}`],
  [feed.version === '0.5.36', `feed ${feed.version}`],
  [view.includes('bindFeelingPoolField'), 'view binds field'],
  [view.includes('fo-pool-capture'), 'capture bar'],
  [view.includes("t('pool.record')"), 'record i18n'],
  [fieldSrc.includes('drawRing') && fieldSrc.includes('dust'), 'field dust+rings'],
  [css.includes('.fo-pool-field') && css.includes('.fo-pool-capture'), 'css'],
  [/记下感觉，按回车保存/.test(zh), 'zh placeholder'],
  [/Note a feeling, press Enter/.test(en), 'en placeholder'],
  [
    !/语宙|Writing OS/.test(
      zh.slice(zh.indexOf('pool:')) + en.slice(en.indexOf('pool:')),
    ),
    'no 语宙 in pool i18n',
  ],
]
for (const [ok, msg] of checks) {
  if (!ok) {
    console.error('check failed:', msg)
    process.exit(1)
  }
}

const bundled = await esbuild.build({
  entryPoints: [path.join(PLUGIN_ROOT, 'src/feelingPoolField.ts')],
  bundle: true,
  write: false,
  format: 'iife',
  globalName: 'FoFeelingPoolField',
  platform: 'browser',
  target: ['es2020'],
})
const iife =
  bundled.outputFiles[0].text +
  '\nwindow.bindFeelingPoolField = FoFeelingPoolField.bindFeelingPoolField;\n'
const bundlePath = path.join(__dirname, 'feeling-pool-field.bundle.js')
await writeFile(bundlePath, iife)

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-feeling-pool-particles.html'
    let target = path.normalize(path.join(__dirname, rel))
    if (rel === '/styles.css') target = path.join(PLUGIN_ROOT, 'styles.css')
    if (rel === '/feeling-pool-field.bundle.js') target = bundlePath
    const buf = await readFile(target)
    res.writeHead(200, {
      'Content-Type': target.endsWith('.css')
        ? 'text/css; charset=utf-8'
        : target.endsWith('.js')
          ? 'text/javascript; charset=utf-8'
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
await mkdir(ARTIFACTS, { recursive: true })

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  defaultViewport: { width: 1200, height: 760, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForFunction(() => document.documentElement.dataset.ready === '1')
await new Promise((r) => setTimeout(r, 500))

const probe = await page.evaluate(() => {
  const canvas = document.querySelector('.fo-pool-field-canvas')
  const text = document.body.innerText
  return {
    versionBadge: !!document.querySelector('.badge')?.textContent.includes(
      '0.5.36',
    ),
    capture: !!document.querySelector('[data-fo-pool-capture]'),
    record: !!document.querySelector('[data-fo-pool-record]'),
    placeholder: document
      .querySelector('.fo-pool-capture-input')
      ?.getAttribute('placeholder')
      ?.includes('回车'),
    field: !!document.querySelector('[data-fo-pool-field]'),
    canvas: !!canvas && canvas.width > 100 && canvas.height > 50,
    legend: !!document.querySelector('[data-fo-pool-legend]'),
    board: !!document.querySelector('[data-fo-feeling-board]'),
    hatch: !!document.querySelector('.fo-feeling-card.is-hatched'),
    zhStages:
      text.includes('记下') &&
      text.includes('在想') &&
      text.includes('用上') &&
      text.includes('放一放'),
    en: /star field|floating stages|hatch/i.test(text),
    yuzhou: /\b语宙\b|Writing OS/i.test(text.replace(/No 语宙[^.]*\./g, '')),
  }
})

if (
  !probe.versionBadge ||
  !probe.capture ||
  !probe.record ||
  !probe.placeholder ||
  !probe.canvas ||
  !probe.legend ||
  !probe.board ||
  !probe.hatch ||
  probe.yuzhou
) {
  console.error('probe failed', probe)
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-feeling-pool-particles.png')
await page.screenshot({ path: out, type: 'png' })
await copyFile(
  out,
  path.join(ARTIFACTS, 'fo-obsidian-feeling-pool-particles.png'),
)
await browser.close()
server.close()
await access(out)
console.log(JSON.stringify({ wrote: out, probe }, null, 2))
