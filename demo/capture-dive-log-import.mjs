import { createRequire } from 'node:module'
import { mkdir, readFile, access, copyFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(__dirname, '..')
const OUT_DIR =
  process.env.SHOT_OUT ||
  '/Users/edison/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9f38f022-117a-46d5-918c-e433895727f7/files/media'
const FIX_DIR = path.join(PLUGIN_ROOT, 'demo', 'fixtures')
const CHROME =
  process.env.CHROME_PATH ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const puppeteer = require(path.join(PLUGIN_ROOT, 'node_modules/puppeteer-core'))

const zh = await readFile(path.join(PLUGIN_ROOT, 'src/i18n/zh.ts'), 'utf8')
const en = await readFile(path.join(PLUGIN_ROOT, 'src/i18n/en.ts'), 'utf8')
const diveLog = await readFile(path.join(PLUGIN_ROOT, 'src/diveLog.ts'), 'utf8')
const pkg = JSON.parse(await readFile(path.join(PLUGIN_ROOT, 'package.json'), 'utf8'))
const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)

if (!zh.includes("logs: '潜水日志'") || !en.includes("logs: 'Dive logs'")) {
  console.error('missing room labels')
  process.exit(1)
}
if (!diveLog.includes('fit-file-parser') || !diveLog.includes('parseUddf')) {
  console.error('diveLog missing parsers')
  process.exit(1)
}
if (!pkg.dependencies?.['fit-file-parser']) {
  console.error('package.json missing fit-file-parser dependency')
  process.exit(1)
}
if (manifest.version !== '0.5.17') {
  console.error('version', manifest.version)
  process.exit(1)
}

// Copy real samples into fixtures for reproducibility
await mkdir(FIX_DIR, { recursive: true })
const samples = [
  [
    '/Users/edison/Desktop/潜水日志/Teric[45D824B2]#4214 2025-4-26 13-40-20.uddf',
    'sample-teric.uddf',
  ],
  ['/Users/edison/Desktop/潜水日志/Dahab 自由潜水.fit', 'sample-dahab.fit'],
]
for (const [src, name] of samples) {
  try {
    await copyFile(src, path.join(FIX_DIR, name))
  } catch (e) {
    console.warn('sample copy skipped', name, e.message)
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-dive-log-import.html'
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
  defaultViewport: { width: 1240, height: 820, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForSelector('.fo-dive-list')

const probe = await page.evaluate(() => {
  const text = document.body.innerText
  return {
    hasLogs: text.includes('潜水日志'),
    hasImport: text.includes('导入 .fit / .uddf'),
    hasFit: text.includes('FIT'),
    hasUddf: text.includes('UDDF'),
    hasSamples: text.includes('关键采样'),
    yuzhou: /语宙|Writing OS/i.test(text),
    paper: getComputedStyle(document.querySelector('.fo-os-root'))
      .getPropertyValue('--fo-paper')
      .trim(),
  }
})
console.log('probe', JSON.stringify(probe, null, 2))
if (
  !probe.hasLogs ||
  !probe.hasImport ||
  !probe.hasFit ||
  !probe.hasUddf ||
  !probe.hasSamples ||
  probe.yuzhou
) {
  console.error('probe failed')
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-dive-log-import.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
console.log('wrote', out)
console.log('version', manifest.version)
console.log('dep fit-file-parser', pkg.dependencies['fit-file-parser'])
