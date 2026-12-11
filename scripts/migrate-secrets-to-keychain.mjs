#!/usr/bin/env node
/**
 * 把插件配置里的明文密钥搬进 macOS 钥匙串。
 *
 * 背景：插件配置（data.json）跟着 Obsidian 库一起被 iCloud 同步，
 * 明文 bearer 放在里面等于躺在云端。搬完之后 data.json 里只剩
 * `keychain://<service>/<account>` 引用，密钥本体留在 login.keychain，
 * 由插件在连接那一刻用 `security find-generic-password -w` 取出来。
 *
 * 密钥不会出现在终端输出、命令历史或聊天记录里 —— 它从 data.json 读进来，
 * 直接交给 `security` 子进程，不回显。
 *
 * 注意：插件现在的首选后端是 **Obsidian 自带钥匙串**（设置 → 钥匙串）。
 * 这个脚本跑在 Obsidian 之外，拿不到 `app.secretStorage`，只能写 macOS 钥匙串；
 * 写完的 `keychain://` 引用插件照样能读，下次插件启动时会自动升级成
 * `obsidian-secret://`（见 `src/secretMigration.ts`）。
 *
 * 用法：
 *   node scripts/migrate-secrets-to-keychain.mjs [--dry]
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { resolveVault, pluginDir } from './vault.mjs'

const KEYCHAIN_SCHEME = 'keychain://'
const SECURITY = '/usr/bin/security'
const dry = process.argv.includes('--dry')

/** 值看起来像密钥吗？（与插件里 src/keychain.ts 的规则一致） */
function looksLikeSecret(value) {
  const v = (value || '').trim()
  if (!v) return false
  if (v.startsWith(KEYCHAIN_SCHEME)) return false
  return (
    /^(bearer|basic|token)\s+\S/i.test(v) ||
    /^mcp_[A-Za-z0-9_-]{8,}$/.test(v)
  )
}

if (process.platform !== 'darwin' || !existsSync(SECURITY)) {
  console.error('✗ 只有 macOS 桌面端能用钥匙串。')
  process.exit(1)
}

const vault = resolveVault()
const dir = pluginDir(vault.path)
const dataPath = join(dir, 'data.json')

console.log(`vault  : ${vault.path}   (来源: ${vault.source})`)
console.log(`配置   : ${dataPath}`)

if (!existsSync(dataPath)) {
  console.error('✗ 找不到 data.json —— 插件还没在 Obsidian 里跑过？')
  process.exit(1)
}

const data = JSON.parse(readFileSync(dataPath, 'utf8'))
const servers = Array.isArray(data.mcpServers) ? data.mcpServers : []

let migrated = 0
let skipped = 0
const plan = []

for (const server of servers) {
  const headers = server.headers || {}
  for (const [name, value] of Object.entries(headers)) {
    if (!looksLikeSecret(value)) continue
    plan.push({ server, name, value })
  }
}

if (!plan.length) {
  console.log('\n✓ 配置里没有明文密钥，无需迁移。')
  process.exit(0)
}

console.log(`\n发现 ${plan.length} 处明文密钥：`)
for (const p of plan) {
  console.log(
    `  · ${p.server.name || p.server.id} → ${p.name}  (${p.value.length} 字符)`,
  )
}

if (dry) {
  console.log('\n--dry：只看计划，不写入。')
  process.exit(0)
}

for (const { server, name, value } of plan) {
  const service = server.id
  try {
    execFileSync(
      SECURITY,
      ['add-generic-password', '-U', '-s', service, '-a', name, '-w', value],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    )
    server.headers[name] = `${KEYCHAIN_SCHEME}${service}/${name}`
    migrated++
    console.log(`  ✓ 已存入钥匙串  ${service} / ${name}`)
  } catch (e) {
    skipped++
    const stderr = e.stderr ? String(e.stderr).trim() : e.message
    console.error(`  ✗ 写入失败 ${service} / ${name}: ${stderr.split('\n')[0]}`)
  }
}

if (migrated > 0) {
  writeFileSync(dataPath, JSON.stringify(data, null, 2) + '\n', 'utf8')
  console.log(`\n✓ 已把 ${migrated} 个密钥写进钥匙串，data.json 里只剩引用。`)
}
if (skipped > 0) {
  console.error(
    `✗ 有 ${skipped} 个没能写进钥匙串 —— 这些仍以明文留在 data.json 里。`,
  )
  process.exit(1)
}

console.log('接下来在 Obsidian 里重载插件（Cmd/Ctrl+P → Reload app）。')
