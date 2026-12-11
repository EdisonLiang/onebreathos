#!/usr/bin/env node
/**
 * 把构建产物装进 Obsidian vault 的插件目录。
 *
 * vault 路径不硬编码：优先读环境变量 FO_VAULT_PATH，
 * 否则解析 obsidian.json 的 vaults 映射，按目录名匹配「一息OS」。
 *
 * 只覆盖 main.js / styles.css / manifest.json / update-feed.json —— data.json 是运行时状态，不碰。
 */
import { existsSync, mkdirSync, copyFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveVault, pluginDir } from './vault.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

const vault = resolveVault()
const dir = pluginDir(vault.path)
mkdirSync(dir, { recursive: true })

const files = [
  ['dist/main.js', 'main.js'],
  ['dist/styles.css', 'styles.css'],
  ['manifest.json', 'manifest.json'],
  ['update-feed.json', 'update-feed.json'],
]

console.log(`vault   : ${vault.path}   (来源: ${vault.source})`)
console.log(`plugin  : ${dir}`)

let failed = false
for (const [from, to] of files) {
  const src = join(ROOT, from)
  const dst = join(dir, to)
  if (!existsSync(src)) {
    console.error(`  ✗ 缺少 ${from} —— 先跑 npm run build`)
    failed = true
    continue
  }
  copyFileSync(src, dst)
  console.log(
    `  ✓ ${to.padEnd(14)} ${(statSync(dst).size / 1024).toFixed(1)} KB`,
  )
}

if (failed) process.exit(1)

// data.json 是运行时状态，确认没被动过
const dataPath = join(dir, 'data.json')
console.log(
  existsSync(dataPath)
    ? `  · data.json 保持原样（运行时状态，未覆盖）`
    : `  ! data.json 不存在，插件会以默认设置启动`,
)
console.log('安装完成。在 Obsidian 里重载插件（Ctrl/Cmd+P → Reload app）即可生效。')
