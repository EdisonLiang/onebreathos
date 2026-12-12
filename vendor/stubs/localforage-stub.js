/**
 * localforage 的替身（构建期通过 esbuild 的 onResolve 顶替 `import 'localforage'`）。
 *
 * 为什么可以换掉：
 *
 * epub.js 只有 `Book.store()` 会用到 localforage —— 那是「把 EPUB 内容缓存在
 * localStorage / IndexedDB」的**可选**功能。我们调用 `ePub(bytes)` 与
 * `renderTo(...)` 时从不设 `settings.store`（见 `src/bookshelfReader.ts`），
 * 所以这段代码在本插件里永远不会被执行。
 *
 * 留着真身有两个代价：
 *
 *  1. 多打进去约 30 KB（localforage 带 IndexedDB / WebSQL / localStorage 三套驱动）；
 *  2. 它的老式回落分支里有 `createElement('script')` —— 社区目录的自动扫描会因此
 *     把产物判成「运行时创建 script 元素」（**CODE OBFUSCATION: Error**，会挡住提交）。
 *
 * 行为是否变了：没有。epub.js 的 `Store.checkRequirements()` 本来就有个反向判断
 * （`typeof localforage === "undefined'` 时才赋值 `store`），所以**真** localforage
 * 走到那里同样会抛 `localForage lib not loaded`。这个替身保持完全一样的结果。
 */
export default {}
