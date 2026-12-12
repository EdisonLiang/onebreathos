import esbuild from 'esbuild'
import process from 'process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { patchVendorSource } from './scripts/patch-vendor.mjs'

const ROOT = dirname(fileURLToPath(import.meta.url))
const prod = process.argv[2] === 'production'
const require = createRequire(import.meta.url)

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

/**
 * 构建期删死代码 + 依赖归一。
 *
 * 背景：社区目录的自动扫描是**静态**的，它把产物里的 `createElement("script")`
 * 判成 **CODE OBFUSCATION: Error**（错误会挡住提交，警告不会）。
 * 我们的产物里有 12 处这个调用，全部来自第三方依赖里**可证明不可达**的死代码。
 *
 * 逐条说明、断言策略、以及「为什么不影响行为」都写在 `scripts/patch-vendor.mjs`
 * 的文件头注释里 —— 那是这件事的唯一事实来源。
 *
 * 这里还顺手归一了两条依赖解析路径：
 *
 * - jszip 之前被打进去**两份**（我们的 `import 'jszip'` 走 browser 字段落到
 *   `dist/jszip.min.js`，epub.js 的 `import 'jszip/dist/jszip'` 落到 `dist/jszip.js`），
 *   统一到 `dist/jszip.min.js` 后少打进去约 374 KB。
 * - localforage 换成 `vendor/stubs/localforage-stub.js`（epub.js 只有我们不用的
 *   `Book.store()` 会碰它），少打进去约 30 KB。
 */
const vendorPatch = {
  name: 'vendor-patch',
  setup(build) {
    // jszip：两条 import 路径（'jszip' 与 'jszip/dist/jszip'）指向同一个文件，
    // 避免打进两份 —— 后者还得注意**没有 .js 后缀**的那一种写法。
    build.onResolve({ filter: /^jszip(\/dist\/jszip(\.min)?(\.js)?)?$/ }, () => ({
      path: require.resolve('jszip/dist/jszip.min.js'),
    }))
    // localforage：替身，见 vendor/stubs/localforage-stub.js 的说明。
    build.onResolve({ filter: /^localforage$/ }, () => ({
      path: join(ROOT, 'vendor/stubs/localforage-stub.js'),
    }))
    // 删死代码：命中数不对就让构建失败，不静默放行。
    build.onLoad({ filter: /jszip[\\/]dist[\\/]jszip\.min\.js$/ }, async (args) => ({
      contents: patchVendorSource(args.path, await readFile(args.path, 'utf8')),
      loader: 'js',
    }))
    build.onLoad({ filter: /epubjs[\\/]src[\\/](contents|rendition)\.js$/ }, async (args) => ({
      contents: patchVendorSource(args.path, await readFile(args.path, 'utf8')),
      loader: 'js',
    }))
  },
}

const ctx = await esbuild.context({
  entryPoints: ['src/main.ts'],
  bundle: true,
  plugins: [vendorPatch],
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
