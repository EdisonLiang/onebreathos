#!/usr/bin/env node
/**
 * 书架 PDF 文本抽取的离线验证。
 *
 * 背景：早期版本在整份文件的 latin1 串上扫 `(...)` 字面量，真实 PDF 抽出来
 * 60% 是二进制垃圾 —— 而插件自带的 4 个占位 PDF 恰好是最容易的那种，
 * 所以问题一直没被发现。这里拿真实 PDF 跑一遍，用「可读字符占比」当指标。
 *
 * 用法：
 *   node scripts/verify-pdf-extract.mjs <pdf 路径或目录> [...]
 *   node scripts/verify-pdf-extract.mjs --sample <目录> <个数>
 */
import * as esbuild from 'esbuild'
import { createRequire } from 'node:module'
import { readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs'
import { join, extname, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = dirname(dirname(fileURLToPath(import.meta.url)))
const OUT = join(REPO, 'dist', 'verify-pdf-extract.cjs')

/** 'obsidian' 的最小运行时桩 —— 只为把纯解析函数拿到 node 里测。 */
const OBSIDIAN_STUB = `
export class Modal { constructor(app){ this.app = app } open(){} close(){} onOpen(){} onClose(){} }
export class Notice { constructor(){} hide(){} }
export class TFile {}
export class TFolder {}
export class Vault {}
export class WorkspaceLeaf {}
export class ItemView {}
export class Component {}
export class Plugin {}
export class MarkdownRenderer {}
export function setIcon(){}
export function getLanguage(){ return 'zh' }
export function normalizePath(p){ return p }
`

const stubPlugin = {
  name: 'obsidian-stub',
  setup(build) {
    build.onResolve({ filter: /^obsidian$/ }, () => ({
      path: 'obsidian',
      namespace: 'fo-stub',
    }))
    build.onLoad({ filter: /.*/, namespace: 'fo-stub' }, () => ({
      contents: OBSIDIAN_STUB,
      loader: 'ts',
    }))
  },
}

await esbuild.build({
  stdin: {
    contents: `export { extractPdfText } from './src/bookshelfImport'`,
    resolveDir: REPO,
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: OUT,
  plugins: [stubPlugin],
  logLevel: 'error',
})

// 插件里 getNodeRequire() 走 window.require —— 在 node 里补一个等价物
globalThis.window = globalThis.window || {}
globalThis.window.require = (id) => require(id)

const require = createRequire(import.meta.url)
const { extractPdfText } = require(OUT)

/** 可读字符占比：ASCII 可见 + 空白 + 常用中文。 */
function readableRatio(text) {
  if (!text.length) return 0
  let good = 0
  for (const ch of text) {
    const c = ch.codePointAt(0)
    if (
      (c >= 0x20 && c <= 0x7e) ||
      c === 0x0a ||
      c === 0x0d ||
      c === 0x09 ||
      (c >= 0x4e00 && c <= 0x9fff) ||
      (c >= 0x3000 && c <= 0x303f) ||
      (c >= 0xff00 && c <= 0xffef)
    ) {
      good++
    }
  }
  return good / text.length
}

function collect(dir, out = []) {
  let names = []
  try {
    names = readdirSync(dir)
  } catch {
    return out
  }
  for (const n of names) {
    const p = join(dir, n)
    let st
    try {
      st = statSync(p)
    } catch {
      continue
    }
    if (st.isDirectory()) collect(p, out)
    else if (extname(n).toLowerCase() === '.pdf') out.push(p)
  }
  return out
}

const args = process.argv.slice(2)
let files = []
if (args[0] === '--sample') {
  const dir = args[1]
  const n = Number(args[2] || 20)
  files = collect(dir).slice(0, n)
} else {
  for (const a of args) {
    let st
    try {
      st = statSync(a)
    } catch {
      console.error(`跳过（不存在）: ${a}`)
      continue
    }
    files = files.concat(st.isDirectory() ? collect(a) : [a])
  }
}

if (!files.length) {
  console.error('没有可测的 PDF。用法：node scripts/verify-pdf-extract.mjs <pdf 或目录>')
  process.exit(1)
}

const rows = []
for (const p of files) {
  const buf = readFileSync(p)
  let text = ''
  try {
    text = extractPdfText(
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    )
  } catch (e) {
    rows.push({ p, ratio: 0, len: 0, err: String(e).slice(0, 50) })
    continue
  }
  rows.push({ p, ratio: readableRatio(text), len: text.length, err: '' })
}
rows.sort((a, b) => b.ratio - a.ratio)

console.log(`PDF 样本 ${rows.length} 个`)
for (const r of rows) {
  console.log(
    `  可读 ${(r.ratio * 100).toFixed(1).padStart(5)}%  长度 ${String(r.len).padStart(8)}  ${r.err ? 'ERR ' + r.err : ''}${r.p}`,
  )
}
const good = rows.filter((r) => r.ratio >= 0.9).length
const mid = rows[Math.floor(rows.length / 2)]
console.log('')
console.log(`  可读率 >=90%: ${good}/${rows.length}`)
console.log(`  中位可读率: ${(mid.ratio * 100).toFixed(1)}%`)
console.log(
  '  低于 90% 的通常是扫描件（没有文字层）—— 那种要 OCR，不是抽取器的问题',
)
if (good < rows.length * 0.8) {
  console.log('  ⚠ 低于 80% 达标率，建议回看抽取逻辑')
  process.exitCode = 1
}
