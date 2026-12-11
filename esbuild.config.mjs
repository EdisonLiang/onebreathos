import esbuild from 'esbuild'
import process from 'process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(fileURLToPath(import.meta.url))
const prod = process.argv[2] === 'production'

/**
 * dist/styles.css = leaflet.css + 插件自己的 styles.css
 *
 * 为什么在构建期拼：Obsidian 的插件规范不允许插件运行时往 <head> 塞 <style>
 * （社区目录的自动审核会判 no-forbidden-elements）。Leaflet 的样式表是第三方
 * 必需品，跟着插件自己的 styles.css 一起分发才合规。
 *
 * 顺序：先 leaflet（基础样式），后插件自己的（覆盖）。
 */
function buildStyles() {
  const leafletCss = readFileSync(
    join(ROOT, 'node_modules/leaflet/dist/leaflet.css'),
    'utf8',
  )
  const own = readFileSync(join(ROOT, 'styles.css'), 'utf8')
  mkdirSync(join(ROOT, 'dist'), { recursive: true })
  writeFileSync(
    join(ROOT, 'dist/styles.css'),
    `/* Leaflet 1.9.4 (BSD-2-Clause) — 构建时并入 */\n${leafletCss}\n${own}`,
  )
}

const ctx = await esbuild.context({
  entryPoints: ['src/main.ts'],
  bundle: true,
  external: [
    'obsidian',
    'electron',
    'child_process',
    'fs',
    'path',
    'os',
    'process',
    'http',
    'https',
    'net',
    'stream',
    'events',
    'util',
    'buffer',
  ],
  format: 'cjs',
  target: 'es2020',
  logLevel: 'info',
  sourcemap: prod ? false : 'inline',
  treeShaking: true,
  outfile: 'dist/main.js',
  loader: {
    '.css': 'text',
  },
})

if (prod) {
  await ctx.rebuild()
  await ctx.dispose()
  buildStyles()
} else {
  await ctx.watch()
  buildStyles()
}
