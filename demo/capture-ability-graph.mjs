import { createRequire } from 'node:module'
import { mkdir, readFile, access, writeFile, unlink } from 'node:fs/promises'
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
const CHROME =
  process.env.CHROME_PATH ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const puppeteer = require(path.join(PLUGIN_ROOT, 'node_modules/puppeteer-core'))

const view = await readFile(path.join(PLUGIN_ROOT, 'src/view.ts'), 'utf8')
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
  [manifest.version === '0.5.32', `manifest ${manifest.version}`],
  [pkg.version === '0.5.32', `package ${pkg.version}`],
  [feed.version === '0.5.32', `feed ${feed.version}`],
  [graphSrc.includes('SEED_ABILITY_EDGES') && graphSrc.includes('abilityGraphSvg'), 'graph module'],
  [view.includes('mountAbilityGraph') && view.includes('data-fo-ability-graph'), 'view mount'],
  [zh.includes("graphTitle: '综合能力 · 关系图谱'"), 'zh'],
  [en.includes("graphTitle: 'Composite ability · relation graph'"), 'en'],
  [css.includes('.fo-ability-graph-svg') && css.includes('.fo-ag-edge'), 'css'],
]
for (const [ok, msg] of checks) {
  if (!ok) {
    console.error('check failed:', msg)
    process.exit(1)
  }
}

const tmpBundle = path.join(__dirname, '.ability-graph-bundle.cjs')
await esbuild.build({
  entryPoints: [path.join(__dirname, 'ability-graph-capture-entry.ts')],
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
      { ability_point_id: 'ap-skill-fin' },
      { ability_point_id: 'ap-assess-dyn' },
    ],
  },
  {
    status: 'active',
    date: '2026-12-03',
    sets: [
      { ability_point_id: 'ap-skill-breathe' },
      { ability_point_id: 'ap-assess-exit' },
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
<title>一息·OS · 综合能力图谱</title>
<link rel="stylesheet" href="/styles.css"/>
<style>
html,body{margin:0;height:100%}
body{font-family:"PingFang SC","Helvetica Neue",sans-serif;background:#9a9386;display:grid;place-items:center}
.shell{width:min(1180px,96vw);height:min(780px,94vh);display:grid;grid-template-columns:200px 1fr;border:1px solid #1c2420;box-shadow:10px 10px 0 rgb(28 36 32 / 18%);overflow:hidden;background:#f7f4ee}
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
    <div class="badge">v0.5.32 · 综合能力图谱</div>
    <div class="fo-main"><div class="fo-page" data-fo-room="ability">
      <header class="fo-page-header">
        <div class="fo-page-header-copy">
          <div class="fo-eyebrow">能力画像</div>
          <h1 class="fo-page-title">技巧 · 考核 · 双轨</h1>
          <p class="fo-lede fo-page-lede">综合能力关系图谱 · 已练到的点点亮。</p>
        </div>
        <div class="fo-page-header-meta">
          <div class="fo-page-stat"><strong class="fo-page-stat-val">${graph.attainedCount}</strong><small class="fo-page-stat-lbl">已达成</small></div>
          <div class="fo-page-stat"><strong class="fo-page-stat-val">${graph.activeEdgeCount}</strong><small class="fo-page-stat-lbl">点亮连线</small></div>
        </div>
      </header>
      <div class="fo-page-body">
        <div class="fo-dual-panel fo-ability-graph-panel" data-fo-ability-graph="1">
          <div class="fo-dual-panel-title">综合能力 · 关系图谱</div>
          <p class="fo-lede fo-ability-graph-lede">节点是技巧 / 考核点；连线是支撑 · 解锁 · 闸门关系。已练到的点会点亮，等级写在圆内。</p>
          <div class="fo-ability-graph-meta">已达成 ${graph.attainedCount} · 点亮连线 ${graph.activeEdgeCount}</div>
          <div class="fo-ability-graph-stage">${svg}</div>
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
<script>
const text=document.body.innerText;
const probe={
  versionBadge:!!document.querySelector('.badge')?.textContent.includes('0.5.32'),
  panel:!!document.querySelector('[data-fo-ability-graph]'),
  svg:!!document.querySelector('.fo-ability-graph-svg'),
  nodes:document.querySelectorAll('.fo-ag-node').length,
  attained:document.querySelectorAll('.fo-ag-node.is-attained').length,
  edges:document.querySelectorAll('.fo-ag-edge').length,
  activeEdges:document.querySelectorAll('.fo-ag-edge.is-active').length,
  motorAns:text.includes('运动神经')&&text.includes('自主神经'),
  title:text.includes('综合能力 · 关系图谱'),
  yuzhou:/语宙|Writing OS/i.test(text),
};
document.documentElement.dataset.probe=JSON.stringify(probe);
document.documentElement.dataset.ready='1';
</script>
</body></html>`

await writeFile(path.join(__dirname, 'capture-ability-graph.html'), html, 'utf8')

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/') rel = '/capture-ability-graph.html'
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
  defaultViewport: { width: 1200, height: 800, deviceScaleFactor: 2 },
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
  !probe.panel ||
  !probe.svg ||
  !(probe.nodes >= 6) ||
  !(probe.attained >= 3) ||
  !(probe.edges >= 5) ||
  !(probe.activeEdges >= 1) ||
  !probe.motorAns ||
  !probe.title ||
  probe.yuzhou
) {
  console.error('probe failed')
  process.exit(1)
}

const out = path.join(OUT_DIR, 'fo-obsidian-ability-graph.png')
await page.screenshot({ path: out, type: 'png' })
await browser.close()
server.close()
await access(out)
try {
  await unlink(tmpBundle)
} catch {
  /* ignore */
}
console.log('wrote', out)
console.log('version', manifest.version)
console.log('graph', {
  attained: graph.attainedCount,
  activeEdges: graph.activeEdgeCount,
  nodes: graph.nodes.length,
})
