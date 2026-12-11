#!/usr/bin/env node
/**
 * 准备 GitHub Release 要传的三个文件。
 *
 * 社区目录安装插件时，是从 **GitHub Release** 拉 `main.js` / `manifest.json` /
 * `styles.css` 三个**独立文件**（zip 不能替代它们），tag 必须与 manifest.version
 * 完全一致、不带 v 前缀。
 *
 * 这个脚本把三个文件从仓库根和 dist/ 收集到 `dist/release-<version>/`，
 * 校验一致性，并打印上传步骤。
 *
 * 用法：node scripts/release-assets.mjs
 */
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'))
const version = manifest.version
const outDir = join(ROOT, 'dist', `release-${version}`)

const sources = [
  ['dist/main.js', 'main.js'],
  ['manifest.json', 'manifest.json'],
  ['dist/styles.css', 'styles.css'],
]

// 产物是不是比源码旧？
// 只看**进 bundle 的东西**：src/ 与 esbuild 配置，以及 styles.css（构建时会拼进 dist）。
// README / scripts/ 不进产物，改了它们不需要重建 —— 把它们算进来会误报。
let newest = 0
for (const f of ['src', 'esbuild.config.mjs', 'styles.css']) {
  const p = join(ROOT, f)
  if (!existsSync(p)) continue
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const q = join(d, n)
      if (statSync(q).isDirectory()) walk(q)
      else newest = Math.max(newest, statSync(q).mtimeMs)
    }
  }
  if (statSync(p).isDirectory()) walk(p)
  else newest = Math.max(newest, statSync(p).mtimeMs)
}
for (const artifact of ['dist/main.js', 'dist/styles.css']) {
  if (!existsSync(join(ROOT, artifact))) {
    console.error(`✗ 缺少 ${artifact} —— 先跑 npm run build`)
    process.exit(1)
  }
  if (statSync(join(ROOT, artifact)).mtimeMs < newest) {
    console.error(`✗ ${artifact} 比源码旧 —— 先跑 npm run build`)
    process.exit(1)
  }
}

mkdirSync(outDir, { recursive: true })
const rows = []
for (const [from, to] of sources) {
  const src = join(ROOT, from)
  if (!existsSync(src)) {
    console.error(`✗ 缺少 ${from} —— 先跑 npm run build`)
    process.exit(1)
  }
  const buf = readFileSync(src)
  writeFileSync(join(outDir, to), buf)
  rows.push({
    文件: to,
    来源: from,
    KB: (buf.length / 1024).toFixed(1),
    sha256: createHash('sha256').update(buf).digest('hex').slice(0, 16),
  })
}

console.log(`✓ 发布文件已就位：dist/release-${version}/`)
for (const r of rows) {
  console.log(`  · ${r.文件.padEnd(14)} ${r.KB.padStart(8)} KB   ← ${r.来源}   ${r.sha256}`)
}

console.log('')
console.log('=== 在 GitHub 上怎么做 ===')
console.log('')
console.log(`1. 推送代码（tag 必须与版本号完全一致，不带 v）：`)
console.log('')
console.log(`   git add -A`)
console.log(`   git commit -m "release ${version}"`)
console.log(`   git tag ${version}`)
console.log(`   git push origin main`)
console.log(`   git push origin ${version}`)
console.log('')
console.log(`2. 建 Release（网页端更省事，不用装 gh）：`)
console.log(`   https://github.com/<你的账号>/<仓库名>/releases/new`)
console.log(`   · Tag: ${version}   · Title: ${version}`)
console.log(`   · 拖三个文件进去（必须是独立附件，不能只传 zip）：`)
for (const r of rows) console.log(`       dist/release-${version}/${r.文件}`)
console.log('')
console.log(`   有了 gh 的话一条命令也行：`)
console.log(
  `   gh release create ${version} \\`,
)
console.log(`     dist/release-${version}/main.js#main.js \\`)
console.log(`     dist/release-${version}/manifest.json#manifest.json \\`)
console.log(`     dist/release-${version}/styles.css#styles.css \\`)
console.log(`     --title "${version}" --notes-file <release notes>`)
console.log('')
console.log('3. 提交到社区目录（2026 起走这里，不再是给 obsidian-releases 提 PR）：')
console.log('   https://community.obsidian.md → 用 Obsidian 账号登录 → 绑定 GitHub 账号 → Add a plugin')
console.log('')
console.log('   填：')
console.log(
  JSON.stringify(
    {
      id: manifest.id,
      name: manifest.name,
      description: manifest.description,
      author: manifest.author,
      repo: '<你的账号>/<仓库名>',
    },
    null,
    2,
  ),
)
console.log('')
console.log('4. 发版前跑一次预检：npm run preflight')
