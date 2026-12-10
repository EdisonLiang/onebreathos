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
const types = await readFile(path.join(PLUGIN_ROOT, 'src/types.ts'), 'utf8')
const board = await readFile(path.join(PLUGIN_ROOT, 'src/boardRoom.ts'), 'utf8')
const zh = await readFile(path.join(PLUGIN_ROOT, 'src/i18n/zh.ts'), 'utf8')
const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)
const feed = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'update-feed.json'), 'utf8'),
)
const pkg = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'package.json'), 'utf8'),
)

const cabinDef = types.match(/id: 'cabin'[\s\S]*?nav: '([^']+)'/)
const reviewDef = types.match(/id: 'review'[\s\S]*?nav: '([^']+)'/)
const checks = [
  [manifest.version === '0.5.38', `manifest ${manifest.version}`],
  [pkg.version === '0.5.38', `package ${pkg.version}`],
  [feed.version === '0.5.38', `feed ${feed.version}`],
  [types.includes('roomInNav'), 'roomInNav'],
  [cabinDef?.[1] === 'current', `cabin nav ${cabinDef?.[1]}`],
  [reviewDef?.[1] === 'current', `review nav ${reviewDef?.[1]}`],
  [view.includes('data-fo-overview-cycles') || view.includes('fo-overview-cycles'), 'cycles UI'],
  [view.includes("roomInNav(r, 'overview')"), 'overview filter'],
  [view.includes("roomInNav(r, 'current')"), 'current filter'],
  [view.includes("key: 'review'"), 'current tool review'],
  [board.includes('composeBoardCards'), 'composeBoardCards'],
  [/训练周期/.test(zh), 'zh cycles'],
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
    if (rel === '/') rel = '/capture-overview-restructure.html'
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
  defaultViewport: { width: 1220, height: 780, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })
await page.waitForFunction(() => document.documentElement.dataset.ready === '1')

const probe = await page.evaluate(() => {
  const overviewRooms = [
    ...document.querySelectorAll('[data-fo-nav-overview] [data-fo-room-nav]'),
  ].map((el) => el.getAttribute('data-fo-room-nav'))
  const homeTools = [
    ...document.querySelectorAll('[data-fo-home-tool]'),
  ].map((el) => el.getAttribute('data-fo-home-tool'))
  const currentRooms = [
    ...document.querySelectorAll('[data-fo-current-room]'),
  ].map((el) => el.getAttribute('data-fo-current-room'))
  const text = document.body.innerText
  return {
    versionBadge: !!document.querySelector('.badge')?.textContent.includes(
      '0.5.38',
    ),
    overviewRooms,
    homeTools,
    noCabinOverview: !overviewRooms.includes('cabin') && !homeTools.includes('cabin'),
    noReviewOverview: !overviewRooms.includes('review') && !homeTools.includes('review'),
    hasBoardOverview: overviewRooms.includes('board'),
    cycles: !!document.querySelector('[data-fo-overview-cycles]'),
    cycleProjects: document.querySelectorAll('[data-fo-cycle-project]').length,
    multiBoard: !!document.querySelector('[data-fo-multi-board]'),
    currentHasReview: currentRooms.includes('review'),
    currentHasCabin: currentRooms.includes('cabin'),
    zh: text.includes('训练周期') && text.includes('全部项目'),
    en: /All-project cycles|multi-project board/i.test(text),
    yuzhou: /语宙|Writing OS/i.test(text),
  }
})

if (
  !probe.versionBadge ||
  !probe.noCabinOverview ||
  !probe.noReviewOverview ||
  !probe.hasBoardOverview ||
  !probe.cycles ||
  probe.cycleProjects < 2 ||
  !probe.multiBoard ||
  !probe.currentHasReview ||
  !probe.currentHasCabin ||
  probe.yuzhou
) {
  console.error('probe failed', probe)
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-overview-restructure.png')
await page.screenshot({ path: out, type: 'png' })
await copyFile(out, path.join(ARTIFACTS, 'fo-obsidian-overview-restructure.png'))
await browser.close()
server.close()
await access(out)
console.log(JSON.stringify({ wrote: out, probe }, null, 2))
