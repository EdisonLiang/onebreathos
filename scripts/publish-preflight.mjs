#!/usr/bin/env node
/**
 * 提交社区市场前的预检：把 Obsidian 官方要求逐条机械核对一遍。
 *
 * 依据（2026-12 现行）：
 * - 提交入口 https://docs.obsidian.md/plugins/releasing/submit-plugin
 * - 提交要求 https://docs.obsidian.md/community-directory/submission-requirements-for-plugins
 * - 清单字段 https://docs.obsidian.md/manifest
 * - 代码规范 https://docs.obsidian.md/plugins/releasing/guidelines
 *
 * 用法：node scripts/publish-preflight.mjs
 * 退出码 0 = 硬门槛全过；1 = 有硬门槛没过。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const FAIL = []
const WARN = []
const OK = []

const ok = (m) => OK.push(m)
const warn = (m) => WARN.push(m)
const fail = (m) => FAIL.push(m)

const read = (p) => readFileSync(join(ROOT, p), 'utf8')
const has = (p) => existsSync(join(ROOT, p))

/* ---------------------------------------------------------------- 根目录必备 */

for (const f of ['README.md', 'LICENSE', 'manifest.json']) {
  if (has(f)) ok(`根目录有 ${f}`)
  else fail(`根目录缺 ${f}（社区目录硬性要求）`)
}

/* ---------------------------------------------------------------- manifest */

let manifest = {}
try {
  manifest = JSON.parse(read('manifest.json'))
  ok('manifest.json 可解析')
} catch (e) {
  fail(`manifest.json 解析失败：${e.message}`)
}

const id = manifest.id || ''
const name = manifest.name || ''
const desc = manifest.description || ''

if (id) {
  if (!/^[a-z0-9-]+$/.test(id)) fail(`id "${id}" 含非法字符（只允许小写字母、数字、连字符）`)
  else if (id.includes('obsidian')) fail(`id "${id}" 不能含 "obsidian"`)
  else if (id.endsWith('plugin')) fail(`id "${id}" 不能以 "plugin" 结尾`)
  else ok(`id "${id}" 合法`)
} else {
  fail('manifest 缺 id')
}

if (name) {
  const bad = name.match(/[^\x20-\x7E]/)
  if (bad) fail(`name "${name}" 含非 Basic Latin 字符（${bad[0]}）—— 清单要求纯 ASCII，无特殊符号/emoji`)
  else if (!/^[A-Za-z0-9 +()-]+$/.test(name)) fail(`name "${name}" 含不允许的标点`)
  else if (/obsidian/i.test(name)) fail(`name "${name}" 不能含 "Obsidian"`)
  else if (/plugin/i.test(name)) fail(`name "${name}" 不能含 "Plugin"`)
  else ok(`name "${name}" 合法`)
} else {
  fail('manifest 缺 name')
}

if (desc) {
  if (desc.length > 250) fail(`description 长度 ${desc.length} > 250`)
  else ok(`description 长度 ${desc.length} ≤ 250`)
  if (!/\.$/.test(desc.trim())) fail('description 必须以英文句号 . 结尾')
  if (/this is a plugin/i.test(desc)) fail('description 不能以 "This is a plugin" 开头')
  if (/obsidian/i.test(desc)) warn('description 含 "Obsidian"（目录校验通常会挑出来，建议改掉）')
  const sym = desc.match(/[^\x20-\x7E\u4e00-\u9fff]/g)
  if (sym) warn(`description 含特殊字符：${[...new Set(sym)].join(' ')}（清单建议避免）`)
} else {
  fail('manifest 缺 description')
}

if (manifest.author && manifest.author.trim()) ok(`author "${manifest.author}"`)
else fail('manifest 缺 author')

if (manifest.minAppVersion && /^\d+\.\d+\.\d+$/.test(manifest.minAppVersion))
  ok(`minAppVersion ${manifest.minAppVersion}`)
else fail('manifest 缺 minAppVersion（或不是 x.y.z）')

if (typeof manifest.isDesktopOnly === 'boolean') {
  if (manifest.isDesktopOnly) ok('isDesktopOnly: true')
  else
    warn(
      'isDesktopOnly: false —— 移动端也会装这份插件。所有 Node 调用必须收口在 src/nodeBridge.ts 并有 Platform 守卫（下面那道闸门会查）',
    )
} else {
  fail('manifest 缺 isDesktopOnly')
}

if (manifest.fundingUrl) warn('有 fundingUrl —— 只能指向捐赠/赞助服务，不能当官网链接用')

/* ---------------------------------------------------------------- 版本一致 */

const pkg = has('package.json') ? JSON.parse(read('package.json')) : {}
if (pkg.version && manifest.version && pkg.version !== manifest.version)
  fail(`package.json 版本 ${pkg.version} ≠ manifest 版本 ${manifest.version}`)
else if (manifest.version) ok(`版本一致：${manifest.version}`)

if (has('versions.json')) {
  try {
    const v = JSON.parse(read('versions.json'))
    if (v[manifest.version]) ok(`versions.json 收录了 ${manifest.version} → min ${v[manifest.version]}`)
    else warn(`versions.json 里没有 ${manifest.version}（旧版 Obsidian 装不了最新版）`)
  } catch {
    fail('versions.json 解析失败')
  }
} else {
  warn('缺 versions.json（旧版 Obsidian 兼容回退要用，建议补）')
}

/* ---------------------------------------------------------------- 源码卫生 */

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.ts')) out.push(p)
  }
  return out
}

const srcFiles = walk(join(ROOT, 'src'))
const srcText = srcFiles.map((f) => readFileSync(f, 'utf8')).join('\n')
const count = (re) => (srcText.match(re) || []).length

const logs = count(/console\.log\s*\(/g)
if (logs === 0) ok('没有 console.log（开发者控制台保持干净）')
else warn(`有 ${logs} 处 console.log —— 官方规范要求别打调试日志`)

const inner = count(/\.innerHTML\s*=/g)
if (inner === 0) ok('没有 innerHTML')
else warn(`有 ${inner} 处 innerHTML —— 确认插进去的值都已转义`)

// 社区目录明确禁止动态代码执行（eval / new Function）。
if (/\beval\s*\(/.test(srcText) || /new\s+Function\s*\(/.test(srcText))
  fail('有 eval / new Function —— 社区目录禁止动态代码执行')
else ok('没有 eval / new Function')

/* ------------------------------------------------------------------ */
/* 产物侧的动态代码 / script 注入检查                                  */
/*                                                                     */
/* 上面那条只查 src/。第三方依赖会带进 src/ 之外的东西，所以还要查    */
/* **构建产物**：社区目录的扫描器是静态的，看见 createElement("script") */
/* 就判 **CODE OBFUSCATION: Error**（错误会挡住提交，警告不会）。     */
/*                                                                     */
/* 我们靠 scripts/patch-vendor.mjs 把那几处可证明不可达的死代码删掉    */
/* —— 见那里的说明。这道闸门是为了防止将来升级依赖时它悄悄回来。      */
/* ------------------------------------------------------------------ */
if (has('dist/main.js')) {
  const bundle = read('dist/main.js')
  const scriptEls = (bundle.match(/createElement\(\s*["'`]script["'`]/g) || []).length
  const dynCode = (bundle.match(/new\s+Function\s*\(/g) || []).length
  const evals = (bundle.match(/\beval\s*\(/g) || []).length
  if (scriptEls === 0) ok('产物里没有 createElement("script")（社区目录 CODE OBFUSCATION 闸门）')
  else
    fail(
      `产物里有 ${scriptEls} 处 createElement("script") —— 会被社区目录判成 CODE OBFUSCATION: Error。` +
        `多半是依赖升级带进来的，查 scripts/patch-vendor.mjs。`,
    )
  if (dynCode === 0 && evals === 0) ok('产物里没有 eval / new Function')
  else fail(`产物里有 ${dynCode} 处 new Function / ${evals} 处 eval —— 社区目录禁止动态代码执行`)
} else {
  warn('dist/main.js 不存在，跳过产物侧检查（先 npm run build）')
}

/* ------------------------------------------------------------------ */
/* 外联域名盘点 —— 提交社区目录时要披露「插件跟哪些服务器通信」        */
/* ------------------------------------------------------------------ */
const domains = new Set()
{
  const re = /https?:\/\/([A-Za-z0-9.{}~-]+)/g
  let m
  while ((m = re.exec(srcText)) !== null) {
    const host = m[1].toLowerCase()
    // XML 命名空间不是网络请求
    if (
      host === 'www.w3.org' ||
      host === 'purl.org' ||
      host === 'www.daisy.org' ||
      host === 'www.idpf.org'
    )
      continue
    domains.add(host)
  }
}
/** 本机地址 —— 合法（stdio MCP 常跑在 localhost），但不进对外披露清单。 */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
/** UI 占位符 —— 不是真的外联目标。 */
const PLACEHOLDER_HOSTS = new Set([
  'your-host',
  'example.com',
  'example.test',
  'example.org',
])
const PUBLISHED_DOMAINS = new Set([
  'archive-api.open-meteo.com',
  'geocoding-api.open-meteo.com',
  'marine-api.open-meteo.com',
  'nominatim.openstreetmap.org',
  'unpkg.com',
  '{s}.tile.openstreetmap.org',
  'kb.divebuddy.fun',
])
const externalDomains = [...domains].filter(
  (d) => !LOCAL_HOSTS.has(d) && !PLACEHOLDER_HOSTS.has(d),
)
const unknownDomains = externalDomains.filter((d) => !PUBLISHED_DOMAINS.has(d))
if (unknownDomains.length)
  warn(
    `源码里有 ${unknownDomains.length} 个未登记的外联域名：${unknownDomains.join(', ')} —— 确认是公开服务，并同步更新 README 的「网络请求」清单与 scripts/publish-preflight.mjs 的 PUBLISHED_DOMAINS`,
  )
else
  ok(
    `外联域名已登记（${externalDomains.length} 个公开第三方服务；本机地址与占位符不计）`,
  )

if (/\baddHotkey\s*\(/.test(srcText)) fail('有 addHotkey —— 命令不要设默认快捷键')
else ok('命令没有默认快捷键')

// 只认真正注册的命令 —— 别把源码里任何 `id: '...'` 都当成命令 id
// （钥匙串项 id、MCP 服务器 id 等等都长那样，误报会淹没真问题）。
const cmdIds = []
{
  const re = /addCommand\s*\(\s*\{/g
  let m
  while ((m = re.exec(srcText)) !== null) {
    const chunk = srcText.slice(m.index, m.index + 400)
    const idm = chunk.match(/id:\s*'([a-z0-9-]+)'/)
    if (idm) cmdIds.push(idm[1])
  }
}
const idInCmd = cmdIds.filter((c) => id && c.includes(id))
if (idInCmd.length)
  fail(`命令 id 里有插件 id：${idInCmd.join(', ')} —— Obsidian 会自动加前缀，去掉重复的`)
else ok('命令 id 没有重复插件 id')

if (/\bwindow\.app\b/.test(srcText)) fail('用了全局 window.app —— 官方规范要求用 this.app')
else ok('没有用全局 app')

/* ------------------------------------------------- Node API 与 isDesktopOnly */

/**
 * 移动端没有 Node：
 * "The Node.js API, and the Electron API aren't available on mobile devices.
 *  Any calls to these libraries made by your plugin or it's dependencies can cause
 *  your plugin to crash." —— docs.obsidian.md/Plugins/Getting started/Mobile development
 *
 * 所以规则不是「不许用 Node」，而是「**用 Node 的地方必须能被证明在移动端不可达**」。
 * 具体做法：所有 Node 调用集中在唯一的 src/nodeBridge.ts，那里的每个入口都先问
 * Platform.isDesktopApp，不是桌面端就返回 null。散落在别处的 Node 调用一律失败。
 *
 * 这道闸门比「isDesktopOnly 为 true 就放行」更严：isDesktopOnly 可以是 false，
 * 但只要 Node 调用越过了 nodeBridge 这个收口，移动端就会崩。
 */
const NODE_MODULE_NAMES = [
  'fs',
  'child_process',
  'os',
  'crypto',
  'path',
  'process',
  'http',
  'https',
  'zlib',
  'buffer',
]
const NODE_BRIDGE = 'src/nodeBridge.ts'
/**
 * 扫源码前先把注释剥掉 —— 注释里写「原来用的是 Node 的 zlib 模块」这种说明，
 * 不该被当成代码里的 Node 调用。
 *
 * 剥的时候要护住两种东西：字符串里的 `//`（'a//b'）和 URL（https://…）。
 * 所以逐字符走一遍，跟踪引号状态；`//` 前一个字符是 `:` 时当作 URL 不动。
 */
function stripComments(text) {
  const noBlock = text.replace(/\/\*[\s\S]*?\*\//g, ' ')
  return noBlock
    .split('\n')
    .map((line) => {
      let quote = null
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i]
        if (quote) {
          if (ch === quote) quote = null
          continue
        }
        if (ch === '"' || ch === "'" || ch === '`') {
          quote = ch
          continue
        }
        if (ch === '/' && line[i + 1] === '/') {
          if (line[i - 1] === ':') continue
          return line.slice(0, i)
        }
      }
      return line
    })
    .join('\n')
}
const nodeHits = []
{
  const re = new RegExp(
    `\\b(?:desktopRequire|nodeRequire)\\(\\s*['"](${NODE_MODULE_NAMES.join('|')})['"]`,
    'g',
  )
  for (const f of srcFiles) {
    const text = stripComments(readFileSync(f, 'utf8'))
    for (const m of text.matchAll(re)) {
      const rel = f.slice(ROOT.length + 1).split('\\').join('/')
      nodeHits.push({ file: rel, id: m[1] })
    }
  }
}
{
  // 直接 import 内置模块也算
  const re = new RegExp(
    `from\\s+['"](${NODE_MODULE_NAMES.join('|')})['"]|require\\(\\s*['"](${NODE_MODULE_NAMES.join('|')})['"]\\s*\\)`,
    'g',
  )
  for (const f of srcFiles) {
    const text = stripComments(readFileSync(f, 'utf8'))
    for (const m of text.matchAll(re)) {
      const rel = f.slice(ROOT.length + 1).split('\\').join('/')
      if (rel === NODE_BRIDGE) continue
      nodeHits.push({ file: rel, id: m[1] || m[2] })
    }
  }
}
{
  const outside = [...new Set(nodeHits.filter((h) => h.file !== NODE_BRIDGE).map((h) => h.file))]
  if (outside.length === 0) {
    ok(`Node 调用全部收口在 ${NODE_BRIDGE}`)
  } else {
    fail(
      `这些文件里出现了 Node 调用：${outside.join(', ')} —— ` +
        `移动端没有 Node，调用到就会崩。Node 能力只能从 ${NODE_BRIDGE} 取（那里有 Platform.isDesktopApp 守卫）。`,
    )
  }
}
{
  const bridgePath = join(ROOT, NODE_BRIDGE)
  if (!existsSync(bridgePath)) {
    fail(`缺 ${NODE_BRIDGE} —— Node 能力的收口模块不见了`)
  } else {
    const bridge = readFileSync(bridgePath, 'utf8')
    if (!/Platform\.isDesktopApp/.test(bridge)) {
      fail(`${NODE_BRIDGE} 里没有 Platform.isDesktopApp 守卫 —— 移动端会直接拿到 Node 能力`)
    } else {
      ok(`${NODE_BRIDGE} 有 Platform.isDesktopApp 守卫`)
    }
  }
}
{
  const uniq = [...new Set(nodeHits.map((h) => h.id))]
  if (uniq.length === 0) ok('源码没有 Node/Electron API 调用')
  else if (manifest.isDesktopOnly === true)
    warn(`用了 ${uniq.length} 种 Node API（${uniq.join(', ')}）—— isDesktopOnly 是 true，符合要求`)
  else
    ok(
      `用了 ${uniq.length} 种 Node API（${uniq.join(', ')}），但都收口在 ${NODE_BRIDGE} 的 Platform 守卫后面 —— isDesktopOnly 可以是 false`,
    )
}

/* ---------------------------------------------------------------- 产物就绪 */

for (const f of ['dist/main.js', 'dist/styles.css', 'styles.css']) {
  if (has(f)) ok(`产物就绪：${f}`)
  else fail(`缺产物 ${f}（先跑 npm run build）`)
}

/* ---------------------------------------------------------------- 隐私 */

// 官方知识库地址 —— 所有用户连的是同一个知识库（端点里的 uuid 是**知识库 id**，
// 不是用户 id），所以它是**公开的产品地址**，可以进发布产物。
// README 的「网络请求」章节与社区目录的披露里都要如实写明它。
const OFFICIAL_ENDPOINT =
  'https://kb.divebuddy.fun/mcp/f110ab66-6d9f-40e7-a016-d178cf248577'
const OFFICIAL_UUID = 'f110ab66-6d9f-40e7-a016-d178cf248577'

/** 去掉 URL 后面粘着的标点。 */
function trimUrlTail(s) {
  return s.replace(/[\s)\]}'"`;,.，。、；：！？（）【】《》]+$/g, '')
}

// 1) 私有端点 / 私有标识：发布产物与 README 里只允许出现**官方知识库地址**，
//    作者自己的私有工作区（别的 divebuddy 地址、别的 uuid）一律拦下。
const privatePatterns = [
  {
    name: '作者自有服务的域名（官方知识库地址除外）',
    // 按完整 URL 匹配（只取 URL 合法字符，中文正文不会被吞进来）。
    re: /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&()*+,;=%]+/gi,
    allow: (m) => {
      const url = trimUrlTail(m)
      // 不是 divebuddy 的地址 —— 与本规则无关，放行。
      if (!/divebuddy/i.test(url)) return true
      return url === OFFICIAL_ENDPOINT
    },
  },
  {
    name: '硬编码的 UUID 端点标识（官方知识库 id 除外）',
    re: /['"][0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}['"]/gi,
    allow: (m) => m.replace(/['"]/g, '') === OFFICIAL_UUID,
  },
  {
    name: '写死的 MCP 服务器 id',
    re: /MCP_ID\s*=\s*['"][a-z]+-[0-9a-f]{6,}['"]/gi,
  },
  {
    name: '作者私有服务器 id',
    re: /divebuddy-[0-9a-f]{6,}/gi,
  },
  {
    name: '内部知识库文件名',
    re: /['"][a-z]{1,3}\d{4,}[a-z0-9-]*\.(pdf|epub|md)['"]/gi,
  },
]

// 要扫的面：会进仓库、也会被社区目录展示的文件
function walkAll(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walkAll(p, out)
    else out.push(p)
  }
  return out
}

const scanTargets = [
  ...walkAll(join(ROOT, 'src')).filter((f) => f.endsWith('.ts')),
  ...walkAll(join(ROOT, 'scripts')).filter((f) => f.endsWith('.mjs')),
  join(ROOT, 'styles.css'),
  join(ROOT, 'dist/styles.css'),
  join(ROOT, 'README.md'),
  join(ROOT, 'manifest.json'),
  join(ROOT, 'update-feed.json'),
].filter((f) => existsSync(f))

let privacyHits = 0
for (const p of privatePatterns) {
  for (const f of scanTargets) {
    if (!existsSync(f)) continue
    const s = readFileSync(f, 'utf8')
    const m = s.match(p.re)
    if (!m) continue
    const hits = p.allow ? m.filter((x) => !p.allow(x)) : m
    if (hits.length) {
      privacyHits += hits.length
      fail(
        `${p.name} 出现在 ${f.replace(ROOT, '.')}（${hits.length} 处）—— 私有端点不能进发布产物/文档`,
      )
    }
  }
}
if (privacyHits === 0) ok('发布文件里没有私有端点 / 私有标识（官方知识库地址除外）')

// 2) 默认配置里不能写死某个人的显示名
const typesSrc = has('src/types.ts') ? read('src/types.ts') : ''
const defBlock = /export function defaultPluginData\(\)[\s\S]*?\n}/.exec(typesSrc)
if (defBlock && /displayName:\s*'[^']+'/i.test(defBlock[0])) {
  fail('defaultPluginData() 里写死了显示名 —— 新用户的库里会带上维护者的个人信息')
} else if (defBlock) {
  ok('默认配置没有写死个人显示名')
}

// 3) 根目录不能有运行时状态 / 密钥
const suspects = ['data.json', 'secrets.json', '.env']
const leaked = suspects.filter((f) => has(f))
if (leaked.length) fail(`仓库根目录有 ${leaked.join(', ')} —— 别把运行时状态/密钥提交上去`)
else ok('仓库根目录没有 data.json / 密钥文件')

if (/\/Users\/[a-z]+/.test(srcText))
  warn('源码里出现了本机绝对路径（发布前最好清掉）')

/* --------------------------------------------- 第三方库版本：README 说的 == 装的 */

/**
 * README「第三方代码」表格里写的版本，必须跟真正打进产物的版本一致。
 *
 * 为什么要有这道闸门：0.5.121 把 @xmldom/xmldom 升到了 0.8.15，README 却还写着
 * 0.7.13，还留着整段「已知漏洞但保留未升级」的说明。目录一旦公开，这种话会直接
 * 误导使用者与审核的人 —— 而且没人会因为「升级了个依赖」想起来去改 README。
 */
const THIRD_PARTY = [
  { readme: 'epub.js', pkg: 'epubjs' },
  { readme: 'JSZip', pkg: 'jszip' },
  { readme: '@xmldom/xmldom', pkg: '@xmldom/xmldom' },
  { readme: 'pako', pkg: 'pako' },
  { readme: 'Leaflet', pkg: 'leaflet' },
  { readme: 'Chart.js', pkg: 'chart.js' },
  { readme: 'fit-file-parser', pkg: 'fit-file-parser' },
]

if (has('README.md')) {
  const readme = read('README.md')
  let drift = 0
  for (const lib of THIRD_PARTY) {
    const escaped = lib.readme.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const row = new RegExp(
      `^\\|\\s*\\[${escaped}\\]\\([^)]*\\)\\s*\\|\\s*([^|]+?)\\s*\\|`,
      'm',
    ).exec(readme)
    if (!row) {
      warn(`README 的第三方表格里没有 ${lib.readme} —— 目录要求如实列出打包的第三方库`)
      continue
    }
    const stated = row[1].trim()
    const pkgJson = join(ROOT, 'node_modules', lib.pkg, 'package.json')
    if (!existsSync(pkgJson)) {
      warn(`node_modules 里没有 ${lib.pkg} —— 跳过版本比对`)
      continue
    }
    let installed = ''
    try {
      installed = JSON.parse(readFileSync(pkgJson, 'utf8')).version || ''
    } catch {
      warn(`${lib.pkg}/package.json 读不出来 —— 跳过版本比对`)
      continue
    }
    if (stated !== installed) {
      drift++
      fail(
        `README 说 ${lib.readme} 是 ${stated}，实际打进产物的是 ${installed} —— 把 README 改对（条目已公开，这段是对外披露）`,
      )
    }
  }
  if (drift === 0) ok(`README 的第三方库版本与实际打包一致（${THIRD_PARTY.length} 个）`)
}

/* ------------------------------- @xmldom/xmldom：必须高于所有已知受影响版本 */

/**
 * 已知 advisory 对 @xmldom/xmldom 0.8.x 线的受影响上限是 0.8.14
 * （GHSA-c7q8-3ch8-vqpv / CVE-2026-83616、GHSA-93r5-fhx6-vmg9 / CVE-2026-83614
 *   等都写作 `>= 0.7.0, <= 0.8.14`），0.8.15 在全部区间之外。
 * 依据核对于 2026-12-13：GitHub Advisory API 与 OSV，两者都报 0.8.15 无已知漏洞。
 *
 * 这道闸门守两件事：
 *   1) 真正打进产物的版本不低于 0.8.15；
 *   2) package.json 里 overrides 的下限也不低于 0.8.15 —— 只守第 1 条的话，
 *      一次全新安装仍可能解析到 0.8.12 / 0.8.13 / 0.8.14 这些仍受影响的版本。
 */
const XMLDOM_SAFE_FLOOR = '0.8.15'

function cmpVer(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0)
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

{
  const installedPath = join(ROOT, 'node_modules', '@xmldom/xmldom', 'package.json')
  if (!existsSync(installedPath)) {
    warn('node_modules 里没有 @xmldom/xmldom —— 跳过版本下限比对')
  } else {
    let installed = ''
    try {
      installed = JSON.parse(readFileSync(installedPath, 'utf8')).version || ''
    } catch {
      installed = ''
    }
    if (!installed) {
      warn('@xmldom/xmldom/package.json 读不出来 —— 跳过版本下限比对')
    } else if (cmpVer(installed, XMLDOM_SAFE_FLOOR) < 0) {
      fail(
        `打进产物的 @xmldom/xmldom 是 ${installed}，低于安全下限 ${XMLDOM_SAFE_FLOOR} —— 0.8.14 及更早都在已知 advisory 的受影响区间内`,
      )
    } else {
      ok(`@xmldom/xmldom ${installed} 不在任何已知受影响区间内（下限 ${XMLDOM_SAFE_FLOOR}）`)
    }
  }

  let override = ''
  try {
    override = JSON.parse(read('package.json')).overrides?.['@xmldom/xmldom'] ?? ''
  } catch {
    override = ''
  }
  if (!override) {
    fail('package.json 里没有 @xmldom/xmldom 的 overrides —— 全新安装会跟着 epub.js 解析到 ^0.7.5')
  } else {
    const floor = override.replace(/^[\^~>=<\s]+/, '')
    if (cmpVer(floor, XMLDOM_SAFE_FLOOR) < 0) {
      fail(
        `package.json 的 overrides 下限是 ${override}，低于 ${XMLDOM_SAFE_FLOOR} —— 全新安装可能解析到仍受影响的版本`,
      )
    } else {
      ok(`package.json 的 overrides 下限是 ${override}（≥ ${XMLDOM_SAFE_FLOOR}）`)
    }
  }
}

/* ---------------------------------------------------------------- 输出 */

const line = (s) => console.log(s)
console.log('')
console.log('=== 硬门槛 ===')
if (FAIL.length === 0) line('✓ 全部通过')
else FAIL.forEach((m) => line(`✗ ${m}`))
console.log('')
console.log('=== 建议处理 ===')
if (WARN.length === 0) line('（无）')
else WARN.forEach((m) => line(`⚠ ${m}`))
console.log('')
console.log('=== 已通过 ===')
OK.forEach((m) => line(`· ${m}`))

console.log('')
console.log('=== 外联域名（提交社区目录时如实披露）===')
if (externalDomains.length === 0) line('（无）')
else {
  for (const d of [...externalDomains].sort()) line(`· ${d}`)
  line(
    '（kb.divebuddy.fun 是插件内置的 DiveBuddy 知识库 —— 所有用户连同一个知识库，激活握手、词典与随波都打它）',
  )
}
console.log('')
console.log('=== 提交时填这段（community.obsidian.md → Add a plugin）===')

// repo 填法固定为 <GitHub 用户名>/<仓库名>，直接从 origin 远端推导，避免手抄错
let repoSlug = ''
try {
  const remote = execFileSync('git', ['config', '--get', 'remote.origin.url'], {
    cwd: ROOT,
    encoding: 'utf8',
  }).trim()
  const m = remote.match(/github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?$/)
  if (m) repoSlug = `${m[1]}/${m[2]}`
} catch {
  /* 没有 git 或没有 origin —— 留给下面的兜底提示 */
}
if (repoSlug) ok(`仓库 slug：${repoSlug}`)
else warn('推不出 origin 远端的仓库 slug，提交时手动填 <GitHub 用户名>/<仓库名>')

console.log(
  JSON.stringify(
    {
      id: manifest.id || '<id>',
      name: manifest.name || '<name>',
      description: manifest.description || '<description>',
      author: manifest.author || '<author>',
      repo: repoSlug || '<GitHub 用户名>/<仓库名>',
      // 付费档位：Obsidian 自己不收款，这一栏只告诉用户「要不要花钱、钱在哪花」。
      // 本插件自身免费；激活码来自 DiveBuddy —— 免费也能拿到，另有付费订阅，
      // 订阅与否不影响功能。口径见 README 的「披露」章节。
      paymentTier: 'Optional payments',
    },
    null,
    2,
  ),
)

process.exit(FAIL.length ? 1 : 0)
