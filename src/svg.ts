/**
 * SVG 字符串 → 真实 DOM 节点。
 *
 * 为什么不用 innerHTML：Obsidian 的插件规范（也是社区目录自动审核用的
 * eslint-plugin-obsidianmd 规则）不允许直接写 innerHTML，会被
 * no-unsanitized/property 判为不安全赋值。
 *
 * DOMParser 以 image/svg+xml 解析的是**独立文档**：不会执行脚本、也不会去拉
 * 外部资源，解析结果再 importNode 进主文档 —— 结构和 innerHTML 产生的完全一致。
 *
 * ⚠️ 但有一个容易忽略的地方：**XML 解析器不会像 HTML 解析器那样自动给 <svg> 补命名空间。**
 * 字符串里没有 xmlns 时，解析出来的元素 `namespaceURI === null`，浏览器不把它们
 * 当 SVG 画 —— 表现是：整张图只剩几个文字，圈、弧、路径全都不见了
 * （实测：星球台的三条轨道弧和核心圆全没了，只剩「水 灵」两个字）。
 * innerHTML 那条老路没这个问题，因为 HTML 解析器有 foreign content 规则。
 * 所以这里统一把命名空间补上，谁调用都不用自己记得写。
 */

/** SVG 命名空间 */
const SVG_NS = 'http://www.w3.org/2000/svg'

/**
 * 根 <svg> 上没有 xmlns 就补一个（只看第一个 <svg 标签，即根标签）。
 *
 * 调用方要传**完整的** `<svg …>…</svg>`：没有根标签的片段不在本函数职责内，
 * 那样补出来的命名空间会挂在错的层级上。
 */
function withSvgNamespace(svg: string): string {
  const head = svg.slice(0, 600)
  if (/\sxmlns\s*=/.test(head)) return svg
  return svg.replace(/<svg(\s|>)/, `<svg xmlns="${SVG_NS}"$1`)
}

/** 解析一段 SVG 字符串，返回可插入 DOM 的 SVG 根节点。 */
export function parseSvg(svg: string): SVGElement {
  const doc = new DOMParser().parseFromString(
    withSvgNamespace(svg),
    'image/svg+xml',
  )
  const root = doc.documentElement
  if (!root || root.nodeName === 'parsererror') {
    throw new Error('SVG 解析失败')
  }
  return activeDocument.importNode(root, true) as unknown as SVGElement
}
