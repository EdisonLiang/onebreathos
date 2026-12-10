/**
 * Screenshot plugin create-UI demo → Project store media/
 */
import { createRequire } from 'node:module'
import { access, mkdir, copyFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(__dirname, '..')
const OUT_DIR =
  process.env.SHOT_OUT ||
  '/Users/edison/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9f38f022-117a-46d5-918c-e433895727f7/files/media'
const OUT_FILE = path.join(OUT_DIR, 'fo-obsidian-lesson-card-plugin.png')
const CHROME =
  process.env.CHROME_PATH ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

async function loadPuppeteer() {
  try {
    return require(path.join(PLUGIN_ROOT, 'node_modules/puppeteer-core'))
  } catch {
    const { execSync } = await import('node:child_process')
    execSync(
      'npm install --no-audit --no-fund --legacy-peer-deps puppeteer-core@23.11.1',
      { stdio: 'inherit', cwd: PLUGIN_ROOT },
    )
    return require(path.join(PLUGIN_ROOT, 'node_modules/puppeteer-core'))
  }
}

function contentType(p) {
  if (p.endsWith('.css')) return 'text/css; charset=utf-8'
  if (p.endsWith('.js')) return 'text/javascript; charset=utf-8'
  if (p.endsWith('.png')) return 'image/png'
  return 'text/html; charset=utf-8'
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture.html'
    const filePath = path.normalize(path.join(__dirname, rel))
    if (!filePath.startsWith(__dirname) && !filePath.startsWith(PLUGIN_ROOT)) {
      res.writeHead(403)
      res.end('forbidden')
      return
    }
    // Allow ../styles.css via /styles.css rewrite
    let target = filePath
    if (rel === '/styles.css' || rel.endsWith('/styles.css')) {
      target = path.join(PLUGIN_ROOT, 'styles.css')
    }
    const buf = await readFile(target)
    res.writeHead(200, { 'Content-Type': contentType(target) })
    res.end(buf)
  } catch (e) {
    res.writeHead(404)
    res.end(String(e))
  }
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address()
const puppeteer = await loadPuppeteer()
await mkdir(OUT_DIR, { recursive: true })

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 2 },
  args: ['--hide-scrollbars'],
})

const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/capture.html`, {
  waitUntil: 'networkidle0',
})
await page.waitForSelector('[data-ability-compose]')
await page.screenshot({ path: OUT_FILE, type: 'png' })
await browser.close()
server.close()

await access(OUT_FILE)
console.log('wrote', OUT_FILE)
