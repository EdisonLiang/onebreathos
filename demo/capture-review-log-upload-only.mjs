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
const ARTIFACTS =
  '/Users/edison/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9f38f022-117a-46d5-918c-e433895727f7/files/artifacts'
const CHROME =
  process.env.CHROME_PATH ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const puppeteer = require(path.join(PLUGIN_ROOT, 'node_modules/puppeteer-core'))

const view = await readFile(path.join(PLUGIN_ROOT, 'src/view.ts'), 'utf8')
const settings = await readFile(
  path.join(PLUGIN_ROOT, 'src/settings.ts'),
  'utf8',
)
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

const importCallSites = [...view.matchAll(/pickAndImportDiveLogs/g)].length
const checks = [
  [manifest.version === '0.5.35', `manifest ${manifest.version}`],
  [pkg.version === '0.5.35', `package ${pkg.version}`],
  [feed.version === '0.5.35', `feed ${feed.version}`],
  [!view.includes('fo-foot-action--import'), 'no sidebar import foot'],
  [!settings.includes("t('journal.openLogs')"), 'no settings openLogs upload entry'],
  [view.includes("data-fo-dive-import': '1'") || view.includes('data-fo-dive-import'), 'review import marked'],
  [importCallSites === 2, `pickAndImport sites ${importCallSites} (def+call)`],
  [/仅在此上传/.test(zh), 'zh lede upload-only'],
  [/Upload .* only here/i.test(en), 'en lede upload-only'],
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
    if (rel === '/') rel = '/capture-review-log-upload-only.html'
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
await mkdir(ARTIFACTS, { recursive: true })

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  defaultViewport: { width: 1200, height: 740, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForFunction(() => document.documentElement.dataset.ready === '1')

const probe = await page.evaluate(() => {
  const text = document.body.innerText
  const imports = [
    ...document.querySelectorAll('[data-fo-dive-import]'),
  ]
  const footImport = document.querySelector('.fo-foot-action--import')
  const footText = [
    ...document.querySelectorAll('.fo-foot-action'),
  ].map((el) => el.textContent || '')
  return {
    versionBadge: !!document.querySelector('.badge')?.textContent.includes(
      '0.5.35',
    ),
    reviewActive: !!document.querySelector(
      '[data-fo-room-nav="review"].is-active',
    ),
    divesTab: !!document.querySelector(
      '[data-fo-review-tab="dives"].is-active',
    ),
    importCount: imports.length,
    importLabel: imports[0]?.textContent?.includes('.fit'),
    noFootImport: !footImport && !footText.some((t) => /导入(?!\s*\.fit)/.test(t) && t.trim() === '导入'),
    onlyNewProjectFoot: footText.every((t) => t.includes('新建项目')),
    zhUploadHere: text.includes('仅在此上传'),
    enNote: /Upload only here/i.test(text),
    listDelete: text.includes('删除日志') && text.includes('潜水日志'),
    noStandaloneLogsRoom: ![...document.querySelectorAll('.fo-room-label')].some(
      (el) => el.textContent === '潜水日志',
    ),
    yuzhou: /语宙|Writing OS/i.test(text),
  }
})

if (
  !probe.versionBadge ||
  !probe.reviewActive ||
  !probe.divesTab ||
  probe.importCount !== 1 ||
  !probe.importLabel ||
  !probe.noFootImport ||
  !probe.zhUploadHere ||
  probe.yuzhou
) {
  console.error('probe failed', probe)
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-review-log-upload-only.png')
await page.screenshot({ path: out, type: 'png' })
await copyFile(
  out,
  path.join(ARTIFACTS, 'fo-obsidian-review-log-upload-only.png'),
)
await browser.close()
server.close()
await access(out)
console.log(JSON.stringify({ wrote: out, probe }, null, 2))
