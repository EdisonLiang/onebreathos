#!/usr/bin/env node
/**
 * 打分发包：给别人的 Obsidian 装。
 *
 * 产物 = 一个 zip，解压到对方的 `.obsidian/plugins/freediving-os/` 即可。
 * 里面只放运行时真正需要的文件：
 *   main.js / manifest.json / styles.css / vendor/（第三方许可证）/ README.md
 *
 * 刻意**不含** data.json —— 那是每个 vault 自己的运行时状态
 * （MCP 配置、密钥引用），带着走等于把个人配置塞给别人。
 *
 * 用法：
 *   node scripts/package-release.mjs [--stage-dir <目录>]
 *
 * --stage-dir 用来指定打包的临时目录。默认用系统临时目录；
 * 在受限环境里（禁止在目标目录内做 rename 的沙箱）可以指到可写的工作区。
 */
import {
  existsSync,
  mkdirSync,
  rmSync,
  readFileSync,
  copyFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'))
const version = manifest.version
const name = manifest.id

const stageDirIdx = process.argv.indexOf('--stage-dir')
const stageDir =
  stageDirIdx >= 0 && process.argv[stageDirIdx + 1]
    ? process.argv[stageDirIdx + 1]
    : tmpdir()

const outDir = join(ROOT, 'dist')
const stage = join(stageDir, `fo-release-${name}-${version}`)
const zipName = `${name}-${version}.zip`
const zipInStage = join(stageDir, zipName)
const zipOut = join(outDir, zipName)

const files = [
  ['dist/main.js', 'main.js'],
  ['manifest.json', 'manifest.json'],
  ['dist/styles.css', 'styles.css'],
]

for (const [from] of files) {
  if (!existsSync(join(ROOT, from))) {
    console.error(`✗ 缺少 ${from} —— 先跑 npm run build`)
    process.exit(1)
  }
}

rmSync(stage, { recursive: true, force: true })
rmSync(zipInStage, { force: true })
mkdirSync(join(stage, name), { recursive: true })

for (const [from, to] of files) {
  copyFileSync(join(ROOT, from), join(stage, name, to))
}

// 第三方许可证：main.js 里打包了 JSZip / epub.js / chart.js / leaflet 等
if (existsSync(join(ROOT, 'vendor'))) {
  execFileSync('cp', ['-R', join(ROOT, 'vendor'), join(stage, name, 'vendor')])
}

if (existsSync(join(ROOT, 'README.md'))) {
  copyFileSync(join(ROOT, 'README.md'), join(stage, name, 'README.md'))
}

// 在 stage 里打包（cwd 必须是 stage，zip 才会找到 freediving-os/ 这层）
execFileSync('zip', ['-r', '-q', '-X', zipInStage, name], { cwd: stage })

mkdirSync(outDir, { recursive: true })
// 直接覆写，不先删（copyFileSync 是原地 truncate+write，不需要 unlink）
copyFileSync(zipInStage, zipOut)

rmSync(stage, { recursive: true, force: true })
rmSync(zipInStage, { force: true })

const size = readFileSync(zipOut).length
console.log(`✓ 分发包: ${zipOut}`)
console.log(`  ${(size / 1024).toFixed(0)} KB · v${version}`)
console.log()
console.log('  对方怎么装：')
console.log(`   1. 解压到 <他的库>/.obsidian/plugins/${name}/`)
console.log('   2. Obsidian → 设置 → 第三方插件 → 关闭安全模式 → 启用 OneBreath·OS')
console.log('   3. 命令面板执行「Open OneBreath·OS」')
console.log()
console.log('  包里没有 data.json —— 激活授权后，插件会自动写入一条 DiveBuddy MCP 条目。')
