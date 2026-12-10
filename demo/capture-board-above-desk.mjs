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

const types = await readFile(path.join(PLUGIN_ROOT, 'src/types.ts'), 'utf8')
const view = await readFile(path.join(PLUGIN_ROOT, 'src/view.ts'), 'utf8')
const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)
const feed = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'update-feed.json'), 'utf8'),
)
const pkg = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'package.json'), 'utf8'),
)

const boardIdx = types.indexOf("id: 'board'")
const deskIdx = types.indexOf("id: 'desk'")
const boardSection = /id: 'board',\s*section: 'daily'/.test(types)
const stripOrder =
  view.indexOf("roomLabel('board')") < view.indexOf("roomLabel('desk')") &&
  view.includes("key: 'board', room: 'board'")

const checks = [
  [manifest.version === '0.5.34', `manifest ${manifest.version}`],
  [pkg.version === '0.5.34', `package ${pkg.version}`],
  [feed.version === '0.5.34', `feed ${feed.version}`],
  [boardIdx > -1 && deskIdx > -1 && boardIdx < deskIdx, 'ROOM_DEFS board before desk'],
  [boardSection, 'board in daily section'],
  [stripOrder, 'home/current tools board before desk'],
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
    if (rel === '/') rel = '/capture-board-above-desk.html'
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
  const daily = [
    ...document.querySelectorAll('[data-fo-nav-daily] [data-fo-room-nav]'),
  ].map((el) => el.getAttribute('data-fo-room-nav'))
  const tools = [
    ...document.querySelectorAll('[data-fo-nav-tools] [data-fo-room-nav]'),
  ].map((el) => el.getAttribute('data-fo-room-nav'))
  const boardI = daily.indexOf('board')
  const deskI = daily.indexOf('desk')
  const text = document.body.innerText
  return {
    daily,
    tools,
    boardAboveDesk: boardI > -1 && deskI > -1 && boardI < deskI,
    boardActive: !!document.querySelector(
      '[data-fo-room-nav="board"].is-active',
    ),
    boardNotInTools: !tools.includes('board'),
    versionBadge: !!document.querySelector('.badge')?.textContent.includes(
      '0.5.34',
    ),
    zh: text.includes('周期白板') && text.includes('今日训练台'),
    en: /Cycle board|board sits above/i.test(text),
    yuzhou: /语宙|Writing OS/i.test(text),
  }
})

if (
  !probe.boardAboveDesk ||
  !probe.boardNotInTools ||
  !probe.versionBadge ||
  probe.yuzhou
) {
  console.error('probe failed', probe)
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-board-above-desk.png')
await page.screenshot({ path: out, type: 'png' })
await copyFile(out, path.join(ARTIFACTS, 'fo-obsidian-board-above-desk.png'))
await browser.close()
server.close()
await access(out)
console.log(JSON.stringify({ wrote: out, probe }, null, 2))
