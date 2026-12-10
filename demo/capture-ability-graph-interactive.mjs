import { createRequire } from 'node:module'
import { mkdir, readFile, access, writeFile, unlink, copyFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import esbuild from 'esbuild'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(__dirname, '..')
const STORE_MEDIA =
  '/Users/edison/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9f38f022-117a-46d5-918c-e433895727f7/files/media'
const ART_MEDIA =
  '/Users/edison/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9f38f022-117a-46d5-918c-e433895727f7/files/artifacts/cursor/stores/bc-9f38f022-117a-46d5-918c-e433895727f7/media'
const CHROME =
  process.env.CHROME_PATH ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const puppeteer = require(path.join(PLUGIN_ROOT, 'node_modules/puppeteer-core'))

const view = await readFile(path.join(PLUGIN_ROOT, 'src/view.ts'), 'utf8')
const interactive = await readFile(
  path.join(PLUGIN_ROOT, 'src/abilityGraphInteractive.ts'),
  'utf8',
)
const graphSrc = await readFile(
  path.join(PLUGIN_ROOT, 'src/abilityGraph.ts'),
  'utf8',
)
const zh = await readFile(path.join(PLUGIN_ROOT, 'src/i18n/zh.ts'), 'utf8')
const en = await readFile(path.join(PLUGIN_ROOT, 'src/i18n/en.ts'), 'utf8')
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
  [manifest.version === '0.5.33', `manifest ${manifest.version}`],
  [pkg.version === '0.5.33', `package ${pkg.version}`],
  [feed.version === '0.5.33', `feed ${feed.version}`],
  [interactive.includes('bindAbilityGraphInteraction') && interactive.includes('requestAnimationFrame'), 'interactive'],
  [graphSrc.includes('fo-ag-world') && graphSrc.includes('data-from'), 'svg world'],
  [view.includes('bindAbilityGraphInteraction') && view.includes('data-fo-graph-zoom-in'), 'view tools'],
  [zh.includes("graphHint: '拖节点") && zh.includes("graphZoomIn: '放大'"), 'zh'],
  [en.includes('Drag nodes') && en.includes("graphZoomIn: 'Zoom in'"), 'en'],
  [css.includes('.fo-ability-graph-tools') && css.includes('touch-action: none'), 'css'],
]
for (const [ok, msg] of checks) {
  if (!ok) {
    console.error('check failed:', msg)
    process.exit(1)
  }
}

const tmpBundle = path.join(__dirname, '.ability-graph-interactive-bundle.cjs')
await esbuild.build({
  entryPoints: [path.join(__dirname, 'ability-graph-interactive-entry.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  outfile: tmpBundle,
  external: ['obsidian'],
})
const mod = require(tmpBundle)

const library = mod.SEED_ABILITY_POINTS.map((a) => ({ ...a }))
const fakeSessions = [
  {
    status: 'done',
    date: '2026-12-01',
    sets: [
      { ability_point_id: 'ap-skill-breathe' },
      { ability_point_id: 'ap-skill-eq' },
      { ability_point_id: 'ap-skill-fin' },
    ],
  },
  {
    status: 'done',
    date: '2026-12-02',
    sets: [
      { ability_point_id: 'ap-skill-eq' },
      { ability_point_id: 'ap-skill-glide' },
      { ability_point_id: 'ap-assess-cwt' },
      { ability_point_id: 'ap-assess-dyn' },
    ],
  },
]
const progress = mod.progressForAbilities(library, fakeSessions)
const graph = mod.buildAbilityGraph(library, progress, mod.SEED_ABILITY_EDGES)
const svg = mod.abilityGraphSvg(graph, {
  motor: '运动神经 / 动作',
  ans: '自主神经 / 状态',
  lv: (n) => `Lv ${n}`,
})

const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/>
<title>一息·OS · 交互图谱</title>
<link rel="stylesheet" href="/styles.css"/>
<style>
html,body{margin:0;height:100%}
body{font-family:"PingFang SC","Helvetica Neue",sans-serif;background:#9a9386;display:grid;place-items:center}
.shell{width:min(1180px,96vw);height:min(800px,94vh);display:grid;grid-template-columns:200px 1fr;border:1px solid #1c2420;box-shadow:10px 10px 0 rgb(28 36 32 / 18%);overflow:hidden;background:#f7f4ee}
.side{overflow:auto;border-right:1px solid rgb(28 36 32 / 18%)}
.main{overflow:auto;position:relative}
.badge{position:absolute;top:12px;right:14px;z-index:5;padding:6px 9px;border:1px solid #1c2420;background:#efe8da;font:650 11px/1.2 "PingFang SC",sans-serif}
.fake-ico{width:12px;height:12px;border:1.5px solid currentColor;border-radius:2px;display:inline-block;opacity:.7}
</style></head>
<body class="fo-theme-enabled" data-fo-desk="stack">
<div class="shell">
  <div class="side fo-os-root fo-native-sidebar"><aside class="fo-sidebar">
    <div class="fo-brand-block"><div class="fo-brand-mark">一息·OS</div></div>
    <div class="fo-side-body"><h3 class="fo-nav-heading">周期工具</h3>
      <div class="fo-room-nav">
        <button class="fo-room-btn is-active" type="button" data-fo-room-nav="ability">
          <span class="fo-room-icon"><span class="fake-ico"></span></span>
          <span class="fo-room-text"><span class="fo-room-label">能力画像</span></span>
        </button>
      </div>
    </div>
  </aside></div>
  <div class="main fo-os-root fo-native-main">
    <div class="badge">v0.5.33 · 图谱可交互</div>
    <div class="fo-main"><div class="fo-page" data-fo-room="ability">
      <header class="fo-page-header">
        <div class="fo-page-header-copy">
          <div class="fo-eyebrow">能力画像</div>
          <h1 class="fo-page-title">综合能力 · 交互图谱</h1>
          <p class="fo-lede fo-page-lede">节点漂移 · 拖拽 · 画布平移 · 缩放</p>
        </div>
      </header>
      <div class="fo-page-body">
        <div class="fo-dual-panel fo-ability-graph-panel" data-fo-ability-graph="1">
          <div class="fo-dual-panel-title">综合能力 · 关系图谱</div>
          <p class="fo-lede fo-ability-graph-lede">拖节点 · 拖动画布 · 滚轮缩放</p>
          <div class="fo-ability-graph-meta">已达成 ${graph.attainedCount} · 点亮连线 ${graph.activeEdgeCount} · 拖节点 · 拖动画布 · 滚轮缩放</div>
          <div class="fo-ability-graph-tools" data-fo-ability-graph-tools="1">
            <button class="fo-btn fo-btn-ghost" type="button" data-fo-graph-zoom-out="1">缩小</button>
            <span class="fo-ability-graph-zoom" data-fo-graph-zoom="1">100%</span>
            <button class="fo-btn fo-btn-ghost" type="button" data-fo-graph-zoom-in="1">放大</button>
            <button class="fo-btn fo-btn-ghost" type="button" data-fo-graph-reset="1">复位</button>
          </div>
          <div class="fo-ability-graph-stage" data-fo-ability-graph-stage="1">${svg}</div>
          <div class="fo-ability-graph-legend">
            <span class="fo-ag-leg fo-track--motor">动作</span>
            <span class="fo-ag-leg fo-track--ans">状态</span>
            <span class="fo-ag-leg is-attained">已练到</span>
            <span class="fo-ag-leg is-latent">尚未练</span>
          </div>
        </div>
      </div>
    </div></div>
  </div>
</div>
<script type="module">
  // interaction bound from puppeteer via window.__bind
</script>
</body></html>`

await writeFile(path.join(__dirname, 'capture-ability-graph-interactive.html'), html)

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-ability-graph-interactive.html'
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
await mkdir(STORE_MEDIA, { recursive: true })
await mkdir(ART_MEDIA, { recursive: true })

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  defaultViewport: { width: 1200, height: 820, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0' })

// Inject binder from bundled CJS via page.evaluate can't require — re-bind by evaluating inline from exposed API
// Instead: click zoom and drag in puppeteer after injecting a minimal script that duplicates bind via Function from bundle text
const bundleCode = await readFile(tmpBundle, 'utf8')
await page.addScriptTag({
  content: `
    ${bundleCode.replace(/module\.exports\s*=/, 'window.__AG =')}
  `,
})
// CJS assign might not work that way — use Function wrapper
await page.evaluate((code) => {
  const module = { exports: {} }
  const exports = module.exports
  // eslint-disable-next-line no-new-func
  const fn = new Function('module', 'exports', 'require', code + '\n;return module.exports;')
  const fakeRequire = (name) => {
    throw new Error('unexpected require ' + name)
  }
  window.__AG = fn(module, exports, fakeRequire)
}, bundleCode)

await page.evaluate(() => {
  const stage = document.querySelector('[data-fo-ability-graph-stage]')
  const svg = stage?.querySelector('.fo-ability-graph-svg')
  const w = Number(svg?.getAttribute('data-fo-graph-w') || 640)
  const h = Number(svg?.getAttribute('data-fo-graph-h') || 360)
  const graph = { width: w, height: h, nodes: [], edges: [] }
  window.__agHandle = window.__AG.bindAbilityGraphInteraction(stage, graph, {
    motionOff: () => false,
  })
})

// zoom in twice for visible proof
await page.click('[data-fo-graph-zoom-in]')
await page.click('[data-fo-graph-zoom-in]')
await new Promise((r) => setTimeout(r, 900))

// drag a node a bit
const node = await page.$('.fo-ag-node')
if (node) {
  const box = await node.boundingBox()
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 - 20, {
      steps: 8,
    })
    await page.mouse.up()
  }
}
await new Promise((r) => setTimeout(r, 400))

const probe = await page.evaluate(() => {
  const text = document.body.innerText
  const world = document.querySelector('.fo-ag-world')
  const zoom = document.querySelector('[data-fo-graph-zoom]')?.textContent || ''
  const transform = world?.getAttribute('transform') || ''
  return {
    tools: !!document.querySelector('[data-fo-ability-graph-tools]'),
    stage: !!document.querySelector('[data-fo-ability-graph-stage]'),
    world: !!world,
    zoom,
    transform,
    zoomed: /scale\(1\.[1-9]|scale\([2-9]/.test(transform) || zoom !== '100%',
    nodes: document.querySelectorAll('.fo-ag-node').length,
    hint: text.includes('拖节点') || text.includes('滚轮'),
    yuzhou: /语宙|Writing OS/i.test(text),
    badge: !!document.querySelector('.badge')?.textContent.includes('0.5.33'),
  }
})
console.log('probe', JSON.stringify(probe, null, 2))
if (
  !probe.tools ||
  !probe.stage ||
  !probe.world ||
  !probe.zoomed ||
  !(probe.nodes >= 6) ||
  !probe.hint ||
  !probe.badge ||
  probe.yuzhou
) {
  console.error('probe failed')
  process.exit(1)
}

const outName = 'fo-obsidian-ability-graph-interactive.png'
const out = path.join(STORE_MEDIA, outName)
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await copyFile(out, path.join(ART_MEDIA, outName))
await access(out)
await access(path.join(ART_MEDIA, outName))
try {
  await unlink(tmpBundle)
} catch {
  /* ignore */
}
console.log('wrote', out)
console.log('wrote', path.join(ART_MEDIA, outName))
console.log('version', manifest.version)
