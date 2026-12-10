#!/usr/bin/env node
/**
 * 把构建产物装进 Obsidian vault 的插件目录。
 *
 * vault 路径不硬编码：优先读环境变量 FO_VAULT_PATH，
 * 否则解析 obsidian.json 的 vaults 映射，按目录名匹配「一息OS」。
 *
 * 只覆盖 main.js / styles.css / manifest.json —— data.json 是运行时状态，不碰。
 */
import { readFileSync, existsSync, mkdirSync, copyFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const PLUGIN_ID = 'freediving-os'
const VAULT_NAME_HINT = '一息OS'

/** 解析目标 vault 路径。返回 null 表示未找到。 */
function resolveVault() {
  const override = process.env.FO_VAULT_PATH?.trim()
  if (override) {
    if (!existsSync(override)) {
      throw new Error(`FO_VAULT_PATH 指向的目录不存在: ${override}`)
    }
    return { path: override, source: 'FO_VAULT_PATH' }
  }

  const cfgPath = join(
    homedir(),
    'Library/Application Support/obsidian/obsidian.json',
  )
  if (!existsSync(cfgPath)) {
    throw new Error(
      `找不到 Obsidian 配置: ${cfgPath}\n` +
        '请先在 Obsidian 里打开该 vault，或用 FO_VAULT_PATH 指定路径。',
    )
  }

  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'))
  const vaults = Object.values(cfg.vaults || {})
  const hit =
    vaults.find((v) => basename(v.path || '') === VAULT_NAME_HINT) ||
    vaults.find((v) => (v.path || '').includes(VAULT_NAME_HINT))
  if (!hit) {
    const names = vaults.map((v) => basename(v.path || '')).join(', ')
    throw new Error(
      `在 obsidian.json 里找不到名为「${VAULT_NAME_HINT}」的 vault。` +
        `已登记的 vault: ${names}`,
    )
  }
  return { path: hit.path, source: 'obsidian.json' }
}

const vault = resolveVault()
const pluginDir = join(vault.path, '.obsidian', 'plugins', PLUGIN_ID)
mkdirSync(pluginDir, { recursive: true })

const files = [
  ['dist/main.js', 'main.js'],
  ['styles.css', 'styles.css'],
  ['manifest.json', 'manifest.json'],
]

console.log(`vault   : ${vault.path}   (来源: ${vault.source})`)
console.log(`plugin  : ${pluginDir}`)

let failed = false
for (const [from, to] of files) {
  const src = join(ROOT, from)
  const dst = join(pluginDir, to)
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
const dataPath = join(pluginDir, 'data.json')
console.log(
  existsSync(dataPath)
    ? `  · data.json 保持原样（运行时状态，未覆盖）`
    : `  ! data.json 不存在，插件会以默认设置启动`,
)
console.log('安装完成。在 Obsidian 里重载插件（Ctrl/Cmd+P → Reload app）即可生效。')
