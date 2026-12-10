import { createRequire } from 'node:module'
import { mkdir, readFile, access, writeFile } from 'node:fs/promises'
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
const css = await readFile(path.join(PLUGIN_ROOT, 'styles.css'), 'utf8')
const manifest = JSON.parse(
  await readFile(path.join(PLUGIN_ROOT, 'manifest.json'), 'utf8'),
)

const checks = [
  [view.includes('拖拽课次，连线看负荷') && view.includes('fo-board-canvas'), 'board'],
  [view.includes('检索，也可偶遇') && view.includes('随波抽取'), 'resources'],
  [view.includes('轨迹成星') && view.includes('fo-planet-layout'), 'planet'],
  [css.includes('.fo-board-columns--week') && css.includes('.fo-dict-split') && css.includes('.fo-planet-layout'), 'css'],
  [manifest.version === '0.5.26', `version ${manifest.version}`],
  [!view.includes("title: '负荷 · 连线'"), 'old board title gone'],
  [!view.includes("title: '词典 · 锦囊'"), 'old resources title gone'],
  [!view.includes("title: '轨迹 · 成就'"), 'old planet title gone'],
]
for (const [ok, msg] of checks) {
  if (!ok) {
    console.error('check failed:', msg)
    process.exit(1)
  }
}

const shellChrome = (activeLabel, badge, mainInner) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/>
<title>一息·OS · ${activeLabel}</title>
<link rel="stylesheet" href="/styles.css"/>
<style>
html,body{margin:0;height:100%}
body{font-family:"PingFang SC","Helvetica Neue",sans-serif;background:#9a9386;display:grid;place-items:center}
.shell{width:min(1220px,97vw);height:min(820px,95vh);display:grid;grid-template-columns:220px 1fr;border:1px solid #1c2420;box-shadow:10px 10px 0 rgb(28 36 32 / 18%);overflow:hidden;background:#f7f4ee}
.side{overflow:auto;border-right:1px solid rgb(28 36 32 / 18%)}
.main{overflow:auto;position:relative}
.fake-ico{width:12px;height:12px;border:1.5px solid currentColor;border-radius:2px;display:inline-block;opacity:.7}
.badge{position:absolute;top:12px;right:14px;z-index:5;padding:6px 9px;border:1px solid #1c2420;background:#efe8da;font:650 11px/1.2 "PingFang SC",sans-serif}
.fo-page-actions{display:flex;gap:.4rem;flex-wrap:wrap}
</style></head>
<body class="fo-theme-enabled" data-fo-desk="stack">
<div class="shell">
  <div class="side fo-os-root fo-native-sidebar"><aside class="fo-sidebar">
    <div class="fo-brand-block"><div class="fo-brand-mark">一息·OS</div></div>
    <div class="fo-side-tabs"><button class="fo-side-tab is-active" type="button">总览</button></div>
    <div class="fo-side-body"><h3 class="fo-nav-heading">计划与资源</h3>
      <div class="fo-room-nav">
        <button class="fo-room-btn${activeLabel === '周期白板' ? ' is-active' : ''}" type="button" data-nav="board"><span class="fo-room-icon"><span class="fake-ico"></span></span><span class="fo-room-text"><span class="fo-room-label">周期白板</span></span></button>
        <button class="fo-room-btn${activeLabel === '资源馆' ? ' is-active' : ''}" type="button" data-nav="resources"><span class="fo-room-icon"><span class="fake-ico"></span></span><span class="fo-room-text"><span class="fo-room-label">资源馆</span></span></button>
        <button class="fo-room-btn${activeLabel === '深度仪' ? ' is-active' : ''}" type="button" data-nav="planet"><span class="fo-room-icon"><span class="fake-ico"></span></span><span class="fo-room-text"><span class="fo-room-label">深度仪</span></span></button>
      </div>
    </div>
  </aside></div>
  <div class="main fo-os-root fo-native-main">
    <div class="badge">${badge}</div>
    <div class="fo-main">${mainInner}</div>
  </div>
</div>
<script>
const text=document.body.innerText;
const probe={
  yuzhou:/语宙|Writing OS/i.test(text),
  title:true
};
document.documentElement.dataset.probe=JSON.stringify(probe);
document.documentElement.dataset.ready='1';
</script>
</body></html>`

const boardHtml = shellChrome(
  '周期白板',
  'v0.5.26 · 周期白板恢复',
  `<div class="fo-page" data-fo-room="board">
    <header class="fo-page-header">
      <div class="fo-page-header-copy">
        <div class="fo-eyebrow">周期白板</div>
        <h1 class="fo-page-title">拖拽课次，连线看负荷</h1>
        <p class="fo-lede fo-page-lede">比训练台更密的计划面——周/月列排布，连线标出热身→加重→恢复。</p>
      </div>
      <div class="fo-page-header-meta">
        <div class="fo-page-stat"><strong class="fo-page-stat-val">AIDA3</strong><small class="fo-page-stat-lbl">项目</small></div>
        <div class="fo-page-stat"><strong class="fo-page-stat-val">6</strong><small class="fo-page-stat-lbl">本面卡片</small></div>
      </div>
      <div class="fo-page-actions"><div class="fo-board-tools">
        <div class="fo-density-toggle" role="group"><button type="button" class="is-active" aria-pressed="true">周</button><button type="button" aria-pressed="false">月</button></div>
        <button class="fo-btn fo-btn-ghost" type="button" data-fo-board-link="1">负荷连线</button>
      </div></div>
    </header>
    <div class="fo-page-body">
      <div class="fo-board-canvas" data-fo-board-canvas="1">
        <div class="fo-board-link-chips">
          <span class="fo-board-link-chip">热身 → 负荷</span>
          <span class="fo-board-link-chip">递进加重</span>
          <span class="fo-board-link-chip">重后恢复</span>
        </div>
        <div class="fo-board-columns fo-board-columns--week" data-span="week">
          ${['MON|一|Easy DYN|距离|轻|找节奏 · 均衡',
            'TUE|二',
            'WED|三|CO₂ Table|耐受|中|短休递进',
            'THU|四|Technique|技术|轻|转身 · 配重',
            'FRI|五|CO₂ 加重|耐受|重|峰值负荷',
            'SAT|六|水域轻松|恢复|轻|漂浮 · 复盘',
            'SUN|日|静息日|休|轻|陆上拉伸即可']
            .map((raw) => {
              const [en, label, title, kind, load, note] = raw.split('|')
              const loadCls = load === '重' ? 'load-heavy' : load === '中' ? 'load-mid' : 'load-light'
              return `<div class="fo-board-col"><div class="fo-board-col-head"><span class="en">${en}</span><span class="label">${label}</span><span class="count">${title ? 1 : 0}</span></div><div class="fo-board-col-body">${
                title
                  ? `<div class="fo-cycle-card ${loadCls}"><div class="fo-cycle-card-top"><span class="kind">${kind}</span><span class="load-pill ${loadCls}">${load}</span></div><h3>${title}</h3><p>${note}</p></div>`
                  : `<div class="fo-board-empty">拖入课次</div>`
              }</div></div>`
            })
            .join('')}
        </div>
      </div>
      <div class="fo-pool-footnote"><div class="fo-pool-footnote-box">白板是计划密度；训练台是执行留白。连线看负荷节奏，不是甘特装饰。</div></div>
    </div>
  </div>`,
)

const resourcesHtml = shellChrome(
  '资源馆',
  'v0.5.26 · 资源馆恢复',
  `<div class="fo-dict" data-fo-resources="1"><div class="fo-dict-main">
    <div class="fo-page" data-fo-room="resources">
      <header class="fo-page-header">
        <div class="fo-page-header-copy">
          <div class="fo-eyebrow">资源馆 · 词典抽屉</div>
          <h1 class="fo-page-title">检索，也可偶遇</h1>
          <p class="fo-lede fo-page-lede">按场景 / 症状找均衡、CO₂、LMC、救援。教练锦囊可侧抽，或点「随波」碰一条。</p>
        </div>
        <div class="fo-page-header-meta">
          <div class="fo-page-stat"><strong class="fo-page-stat-val">12</strong><small class="fo-page-stat-lbl">词条</small></div>
          <div class="fo-page-stat"><strong class="fo-page-stat-val">8</strong><small class="fo-page-stat-lbl">锦囊</small></div>
        </div>
        <div class="fo-page-actions">
          <button class="fo-btn fo-btn-ghost is-accent" type="button">教练锦囊</button>
          <button class="fo-btn fo-btn-primary" type="button" data-fo-suibo="1">随波抽取</button>
        </div>
      </header>
      <div class="fo-page-body">
        <div class="fo-dict-search-row"><input class="fo-field-input fo-dict-search" placeholder="搜：均衡、耳痛、LMC、救援…"/><span class="fo-dict-count">12 条</span></div>
        <div class="fo-dict-cats" role="tablist">
          <button type="button" class="is-active">全部</button>
          <button type="button">均衡</button><button type="button">CO₂ / O₂</button>
          <button type="button">LMC / BO</button><button type="button">救援</button>
          <button type="button">技术</button><button type="button">装备</button>
        </div>
        <div class="fo-dict-split">
          <ul class="fo-dict-list">
            <li><button type="button" class="is-current"><span class="en">FRENZEL</span><span class="title">Frenzel 均衡</span><span class="meta">均衡 · 耳闷 / 刺痛</span></button></li>
            <li><button type="button"><span class="en">VALSALVA</span><span class="title">Valsalva</span><span class="meta">均衡 · 压不平</span></button></li>
            <li><button type="button"><span class="en">CO₂ TOLERANCE</span><span class="title">CO₂ 耐受</span><span class="meta">CO₂ / O₂</span></button></li>
            <li><button type="button"><span class="en">HYPOXIA CUES</span><span class="title">O₂ 缺氧感</span><span class="meta">CO₂ / O₂</span></button></li>
          </ul>
          <article class="fo-dict-detail">
            <div class="fo-dict-detail-top"><span class="en">FRENZEL</span><span class="cat">均衡</span></div>
            <h2>Frenzel 均衡</h2>
            <dl class="fo-dict-meta"><div><dt>场景</dt><dd>下潜途中</dd></div><div><dt>症状线索</dt><dd>耳闷 / 刺痛</dd></div></dl>
            <p class="fo-dict-body">舌根上提、软腭关闭，用舌作活塞把空气压入咽鼓管。动作小、频次够；不要等痛了再补。</p>
            <ul class="fo-dict-tags"><li>耳压</li><li>下潜</li><li>深度</li></ul>
          </article>
        </div>
        <div class="fo-pool-footnote"><div class="fo-pool-footnote-box">词典是结构化高密房间；锦囊用偶遇，不代替系统检索。</div></div>
      </div>
    </div>
  </div>
  <button class="fo-dict-drawer-tab" type="button">打开锦囊</button>
  </div>`,
)

const planetHtml = shellChrome(
  '深度仪',
  'v0.5.26 · 深度仪恢复',
  `<div class="fo-page" data-fo-room="planet">
    <header class="fo-page-header">
      <div class="fo-page-header-copy">
        <div class="fo-eyebrow">深度仪 · 轨迹</div>
        <h1 class="fo-page-title">轨迹成星</h1>
        <p class="fo-lede fo-page-lede">累计天数、最大深度、专注时长、完课数——写在纸面上，不是仪表盘。</p>
      </div>
      <div class="fo-page-header-meta">
        <div class="fo-page-stat"><strong class="fo-page-stat-val">47</strong><small class="fo-page-stat-lbl">天数</small></div>
        <div class="fo-page-stat"><strong class="fo-page-stat-val">28m</strong><small class="fo-page-stat-lbl">最深</small></div>
      </div>
    </header>
    <div class="fo-page-body">
      <p class="fo-planet-blurb">深度仪记的是轨迹，不是排行榜。星球上每一圈，是你回来的次数。</p>
      <div class="fo-planet-layout" data-fo-planet="1">
        <section class="fo-planet-stage">
          <div class="fo-planet-svg-wrap">
            <svg class="fo-planet-svg" viewBox="0 0 320 320">
              <circle cx="160" cy="160" r="148" fill="none" stroke="rgba(28,36,32,0.12)"/>
              <circle cx="160" cy="160" r="118" fill="none" stroke="#2a4a55" stroke-width="1.2" stroke-dasharray="530 200" transform="rotate(-90 160 160)"/>
              <circle cx="160" cy="160" r="90" fill="none" stroke="#1a1a1a" stroke-width="1.2" stroke-dasharray="310 250" transform="rotate(-90 160 160)"/>
              <circle cx="160" cy="160" r="62" fill="none" stroke="#8b2e2e" stroke-width="1.6" stroke-dasharray="148 240" transform="rotate(-90 160 160)"/>
              <circle cx="160" cy="160" r="42" fill="#f7f4ee" stroke="#1c2420"/>
              <text x="160" y="156" text-anchor="middle" font-size="18" font-weight="700">水</text>
              <text x="160" y="176" text-anchor="middle" font-size="14" fill="#5c6b64">灵</text>
            </svg>
          </div>
          <ul class="fo-planet-ring-legend">
            <li data-tone="sea"><span class="dot"></span>下水节律</li>
            <li data-tone="ink"><span class="dot"></span>专注舱</li>
            <li data-tone="accent"><span class="dot"></span>水灵用上</li>
          </ul>
        </section>
        <section class="fo-planet-stats">
          <article class="fo-planet-stat"><span class="en">DAYS IN WATER</span><div class="fo-planet-stat-row"><span class="label">累计天数</span><span class="value">47 <small>天</small></span></div><p>下水打卡累计</p></article>
          <article class="fo-planet-stat"><span class="en">MAX DEPTH</span><div class="fo-planet-stat-row"><span class="label">最大深度</span><span class="value">28 <small>m</small></span></div><p>本季个人最深</p></article>
          <article class="fo-planet-stat"><span class="en">FOCUS TIME</span><div class="fo-planet-stat-row"><span class="label">专注时长</span><span class="value">18.5 <small>h</small></span></div><p>专注舱累计</p></article>
          <article class="fo-planet-stat"><span class="en">SESSIONS DONE</span><div class="fo-planet-stat-row"><span class="label">完课数</span><span class="value">62 <small>课</small></span></div><p>完整课次闭环</p></article>
        </section>
        <section class="fo-planet-depth">
          <div class="fo-timer-label">深度柱 · 本季</div>
          <div class="fo-depth-column">
            <div class="fo-depth-track"><div class="fo-depth-fill" style="height:70%"></div><span class="fo-depth-now" style="bottom:70%">28m</span></div>
            <ol class="fo-depth-milestones">
              <li class="" style="bottom:100%"><span class="mark"></span><span class="d">40m</span><span class="name">远星</span></li>
              <li style="bottom:75%"><span class="mark"></span><span class="d">30m</span><span class="name">三十星</span></li>
              <li class="is-reached" style="bottom:62.5%"><span class="mark"></span><span class="d">25m</span><span class="name">深区门口</span></li>
              <li class="is-reached" style="bottom:50%"><span class="mark"></span><span class="d">20m</span><span class="name">第一次二十</span></li>
              <li class="is-reached" style="bottom:40%"><span class="mark"></span><span class="d">16m</span><span class="name">均衡稳了</span></li>
              <li class="is-reached" style="bottom:25%"><span class="mark"></span><span class="d">10m</span><span class="name">浅水自在</span></li>
            </ol>
          </div>
        </section>
      </div>
      <div class="fo-pool-footnote"><div class="fo-pool-footnote-box">星球中心是水灵——用上的感觉会点亮一圈，不是积分皮肤。</div></div>
    </div>
  </div>`,
)

await writeFile(path.join(__dirname, 'capture-board-restored.html'), boardHtml)
await writeFile(path.join(__dirname, 'capture-resources-restored.html'), resourcesHtml)
await writeFile(path.join(__dirname, 'capture-depth-restored.html'), planetHtml)

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let rel = decodeURIComponent(url.pathname)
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
  defaultViewport: { width: 1240, height: 860, deviceScaleFactor: 2 },
  args: ['--no-sandbox', '--disable-gpu'],
})

const shots = [
  ['/capture-board-restored.html', 'fo-obsidian-board-restored.png', ['拖拽课次', '负荷连线', 'Easy DYN']],
  ['/capture-resources-restored.html', 'fo-obsidian-resources-restored.png', ['检索，也可偶遇', 'Frenzel', '随波抽取']],
  ['/capture-depth-restored.html', 'fo-obsidian-depth-restored.png', ['轨迹成星', '水灵', '深度柱']],
]

for (const [route, name, must] of shots) {
  const page = await browser.newPage()
  await page.goto(`http://127.0.0.1:${port}${route}`, { waitUntil: 'networkidle0' })
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1')
  const text = await page.evaluate(() => document.body.innerText)
  const yuzhou = /语宙|Writing OS/i.test(text)
  for (const m of must) {
    if (!text.includes(m)) {
      console.error('missing', m, 'in', name)
      process.exit(1)
    }
  }
  if (yuzhou) {
    console.error('yuzhou in', name)
    process.exit(1)
  }
  const out = path.join(OUT_DIR, name)
  await page.screenshot({ path: out, type: 'png' })
  await access(out)
  console.log('wrote', out)
  await page.close()
}

await browser.close()
server.close()
console.log('version', manifest.version)
