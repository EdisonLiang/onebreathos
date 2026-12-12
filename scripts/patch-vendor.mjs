/**
 * 构建期删死代码：把第三方依赖里**永远走不到**的「运行时创建 <script> 元素」
 * 那几段拿掉，让社区目录的自动扫描不再把产物判成 **CODE OBFUSCATION: Error**。
 *
 * 先说清楚这不是「藏代码」：
 *
 * - 社区目录的政策原文是「must not **obfuscate** code to hide its purpose」
 *   —— 我们本来就没有混淆，产物是未压缩的一手代码。
 * - 扫描器是**静态**的：它只看见 `createElement("script")` 这几个字，管不到
 *   「这段代码有没有可能被执行」。所以下面三处都是**可证明不可达**的死代码，
 *   我们把它们删掉，行为零变化，但扫描结果干净了。
 *
 * 三处，逐条说清为什么不可达：
 *
 * 1. jszip 内联的两个 polyfill（asap 变体 + setimmediate）里各有一段
 *    **IE 6–8** 的回落分支：造一个 `<script>` 元素，等它的 `onreadystatechange`
 *    事件。Chromium / Electron 里 `process`、`postMessage`、`MessageChannel`
 *    至少有一个在，这条分支**永远不会被选中**。
 *    同一段里还有 `new Function("" + callback)` —— 只在回调**不是函数**时触发，
 *    jszip 传的一律是函数，同样不可达；我们把它换成显式报错。
 *
 * 2. epub.js `src/contents.js` 的 `Contents.addScript()` —— epub.js 自己
 *    从头到尾**没有调用过**它（`grep -rn "addScript" epubjs/src` 只有定义）。
 *
 * 3. epub.js `src/rendition.js` 的 `Rendition.injectScript()` —— 只有
 *    `settings.script` 被设了才会注册成 spine hook（`rendition.js` 构造函数里
 *    `if (this.settings.script)` 才 register）。我们 `renderTo()` 只传
 *    `allowScriptedContent: false`、**不传 `script`**（见 `src/bookshelfReader.ts`），
 *    所以这个 hook 永远不会被注册。
 *
 * 顺带两件事（都是让产物更小、扫描更干净）：
 *
 * - jszip 之前被打进去**两份**：我们的 `import 'jszip'` 经 browser 字段落到
 *   `dist/jszip.min.js`，epub.js 的 `import 'jszip/dist/jszip'` 落到
 *   `dist/jszip.js`。现在两条路径统一到 `dist/jszip.min.js`，少打进去约 374 KB。
 * - localforage 换成 `vendor/stubs/localforage-stub.js`（见那里的说明），
 *   少打进去约 30 KB。
 *
 * **每一处替换都带断言**：命中数不是 1 就直接抛错，让构建失败。
 * 依赖升级导致片段变了就得重新核对 —— 不允许放宽断言蒙混过去。
 */
import { readFileSync } from 'node:fs'

/** 命中数必须正好是 1；否则抛错，让构建失败。 */
function replaceOnce(code, search, replacement, why) {
  const n = code.split(search).length - 1
  if (n !== 1) {
    throw new Error(
      `[patch-vendor] ${why}\n` +
        `  期望命中 1 处，实际 ${n} 处 —— 依赖版本可能变了。\n` +
        `  请重新核对该片段后再改这里，不要放宽断言。\n` +
        `  片段开头: ${search.slice(0, 100)}…`,
    )
  }
  return code.replace(search, replacement)
}

/** 正则版：命中数必须正好是 1。 */
function replaceOnceByPattern(code, pattern, replacement, why) {
  const matches = code.match(new RegExp(pattern.source, pattern.flags.replace('g', '') + 'g'))
  const n = matches ? matches.length : 0
  if (n !== 1) {
    throw new Error(
      `[patch-vendor] ${why}\n` +
        `  期望命中 1 处，实际 ${n} 处 —— 依赖版本可能变了。\n` +
        `  请重新核对该片段后再改这里，不要放宽断言。`,
    )
  }
  return code.replace(pattern, replacement)
}

/**
 * jszip 的浏览器预构建包（min）。字面量来自 `node_modules/jszip/dist/jszip.min.js`
 * 的实测内容，每条都已验证在文件里**只出现一次**。
 */
const JSZIP_MIN_PATCHES = [
  {
    why: 'jszip 内联 asap 变体 polyfill 的 IE6-8 onreadystatechange 回落分支',
    search:
      '"document"in t&&"onreadystatechange"in t.document.createElement("script")' +
      '?function(){var e=t.document.createElement("script");' +
      'e.onreadystatechange=function(){u(),e.onreadystatechange=null,e.parentNode.removeChild(e),e=null},' +
      't.document.documentElement.appendChild(e)}:function(){setTimeout(u,0)}',
    replacement: 'function(){setTimeout(u,0)}',
  },
  {
    why: 'jszip 内联 setimmediate polyfill 的 IE6-8 onreadystatechange 回落分支',
    search:
      'l&&"onreadystatechange"in l.createElement("script")?' +
      '(s=l.documentElement,function(e){var t=l.createElement("script");' +
      't.onreadystatechange=function(){c(e),t.onreadystatechange=null,s.removeChild(t),t=null},s.appendChild(t)})' +
      ':function(e){setTimeout(c,0,e)}',
    replacement: 'function(e){setTimeout(c,0,e)}',
  },
  {
    why: 'jszip 内联 setimmediate 里把字符串回调当代码执行的 new Function',
    search: 'e.setImmediate=function(e){"function"!=typeof e&&(e=new Function(""+e));',
    replacement:
      'e.setImmediate=function(e){if("function"!=typeof e)' +
      'throw new TypeError("setImmediate: callback must be a function");',
  },
]

/** epub.js 的两处「往 EPUB 文档里插 <script>」的死代码。 */
const EPUBJS_PATCHES = {
  'contents.js': {
    why: 'epub.js Contents.addScript() —— epub.js 自己从不调用它',
    pattern: /addScript\(src\) \{[\s\S]*?\n\t\}/,
    replacement: [
      'addScript(src) {',
      '\t\t// [OneBreath OS patch] 原实现会往 EPUB 文档的 <head> 里插一个 <script> 元素。',
      '\t\t// epub.js 全程没有调用过这个方法，我们也不需要它 —— 删掉是为了让社区目录的',
      '\t\t// 自动扫描不把产物判成「运行时创建 script 元素」（CODE OBFUSCATION: Error）。',
      '\t\treturn Promise.resolve(false);',
      '\t}',
    ].join('\n'),
  },
  rendition: {
    why: 'epub.js Rendition.injectScript() —— 只在 settings.script 被设了才注册，我们从不设',
    pattern: /injectScript\(doc, section\) \{[\s\S]*?\n\t\}/,
    replacement: [
      'injectScript(doc, section) {',
      '\t\t// [OneBreath OS patch] 原实现会往 EPUB 文档的 <head> 里插一个 <script> 元素。',
      '\t\t// epub.js 只在 `settings.script` 被设了时才注册这个 hook，而我们 renderTo()',
      '\t\t// 只传 allowScriptedContent: false、不传 script —— 所以这里永远不会被调用。',
      '\t\t// 删掉是为了让社区目录的自动扫描不把产物判成「运行时创建 script 元素」。',
      '\t}',
    ].join('\n'),
  },
}

/**
 * 对一份 vendor 源码应用补丁。返回打补丁后的源码。
 * @param {string} absPath 绝对路径（用来判断是哪个文件）
 * @param {string} code 原始源码
 * @returns {string}
 */
export function patchVendorSource(absPath, code) {
  let out = code

  if (/jszip[\\/]dist[\\/]jszip\.min\.js$/.test(absPath)) {
    for (const p of JSZIP_MIN_PATCHES) out = replaceOnce(out, p.search, p.replacement, p.why)
    return out
  }

  if (/epubjs[\\/]src[\\/](contents|rendition)\.js$/.test(absPath)) {
    const key = /contents\.js$/.test(absPath) ? 'contents.js' : 'rendition'
    const p = EPUBJS_PATCHES[key]
    return replaceOnceByPattern(out, p.pattern, p.replacement, p.why)
  }

  return out
}

/** 命令行自检：直接对 node_modules 里的文件跑一遍补丁，确认断言都能过。 */
if (process.argv[1] && process.argv[1].endsWith('patch-vendor.mjs')) {
  const targets = [
    'node_modules/jszip/dist/jszip.min.js',
    'node_modules/epubjs/src/contents.js',
    'node_modules/epubjs/src/rendition.js',
  ]
  for (const rel of targets) {
    const abs = new URL(`../${rel}`, import.meta.url).pathname
    const src = readFileSync(abs, 'utf8')
    const out = patchVendorSource(abs, src)
    const before = (src.match(/createElement\(["']script["']\)/g) || []).length
    const after = (out.match(/createElement\(["']script["']\)/g) || []).length
    const nfBefore = (src.match(/new Function\s*\(/g) || []).length
    const nfAfter = (out.match(/new Function\s*\(/g) || []).length
    console.log(
      `${rel}: createElement('script') ${before} → ${after}，new Function ${nfBefore} → ${nfAfter}`,
    )
    if (after !== 0 || nfAfter !== 0) {
      console.error('  !! 补丁后仍有残留，请检查')
      process.exitCode = 1
    }
  }
}
