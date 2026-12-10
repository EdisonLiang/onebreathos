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
const types = await readFile(path.join(PLUGIN_ROOT, 'src/types.ts'), 'utf8')
const zh = await readFile(path.join(PLUGIN_ROOT, 'src/i18n/zh.ts'), 'utf8')
const en = await readFile(path.join(PLUGIN_ROOT, 'src/i18n/en.ts'), 'utf8')
const css = await readFile(path.join(PLUGIN_ROOT, 'styles.css'), 'utf8')
const portrait = await readFile(
  path.join(PLUGIN_ROOT, 'src/abilityPortrait.ts'),
  'utf8',
)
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
  [manifest.version === '0.5.30', `manifest ${manifest.version}`],
  [pkg.version === '0.5.30', `package ${pkg.version}`],
  [feed.version === '0.5.30', `feed ${feed.version}`],
  [types.includes("| 'ability'") && types.includes("id: 'ability'"), 'room ability'],
  [view.includes('renderAbilityPortrait') && view.includes("openRoom('ability')"), 'view'],
  [portrait.includes('progressForAbilities') && portrait.includes('partitionAbilities'), 'helpers'],
  [zh.includes("ability: '能力画像'") && zh.includes("title: '技巧 · 考核 · 双轨'"), 'zh'],
  [en.includes("ability: 'Ability portrait'") && en.includes("title: 'Skills · gates · dual tracks'"), 'en'],
  [css.includes('.fo-ability-portrait') && css.includes('.fo-ability-point-card'), 'css'],
  [!/语宙|Writing OS/.test(zh.slice(zh.indexOf('ability: {'), zh.indexOf('ability: {') + 900)), 'no product copy in ability i18n'],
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
    if (rel === '/') rel = '/capture-ability-portrait-detail.html'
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
  defaultViewport: { width: 1260, height: 900, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForFunction(() => document.documentElement.dataset.ready === '1')

const probe = await page.evaluate(() => {
  const raw = document.documentElement.dataset.probe
  return raw ? JSON.parse(raw) : {}
})
console.log('probe', JSON.stringify(probe, null, 2))
if (
  !probe.versionBadge ||
  !probe.room ||
  !probe.nav ||
  !probe.portrait ||
  !probe.skills ||
  !probe.assess ||
  !probe.motorAns ||
  !probe.progress ||
  probe.yuzhou
) {
  console.error('probe failed')
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-ability-portrait-detail.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
console.log('wrote', out)
console.log('version', manifest.version)
