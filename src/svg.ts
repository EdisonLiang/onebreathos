/**
 * SVG 字符串 → 真实 DOM 节点。
 *
 * 为什么不用 innerHTML：Obsidian 的插件规范（也是社区目录自动审核用的
 * eslint-plugin-obsidianmd 规则）不允许直接写 innerHTML，会被
 * no-unsanitized/property 判为不安全赋值。
 *
 * DOMParser 以 image/svg+xml 解析的是**独立文档**：不会执行脚本、也不会去拉
 * 外部资源，解析结果再 importNode 进主文档 —— 结构和 innerHTML 产生的完全一致。
 */

/** 解析一段 SVG 字符串，返回可插入 DOM 的 SVG 根节点。 */
export function parseSvg(svg: string): SVGElement {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const root = doc.documentElement
  if (!root || root.nodeName === 'parsererror') {
    throw new Error('SVG 解析失败')
  }
  return activeDocument.importNode(root, true) as unknown as SVGElement
}
