/**
 * 解压 —— 纯 JS 实现，桌面端与移动端走**同一条**代码路径。
 *
 * 为什么不用 Node 的 zlib：移动端没有 Node（官方文档：「The Node.js API, and the
 * Electron API aren't available on mobile devices」）。之前这里取的是
 * `window.require('zlib')`，在移动端拿不到 → EPUB / DOCX / PDF 的导入会**静默**
 * 变成空内容（用户看到"导入成功但正文是空的"）。
 *
 * pako 是 zlib 的 JS 移植，MIT 许可，纯 JS，移动端照样跑。
 * 只引 inflate 部分（22 KB），不做压缩 —— 我们只需要解压。
 */
import {
  inflate as pakoInflate,
  inflateRaw as pakoInflateRaw,
} from 'pako/dist/pako_inflate.min.js'

/**
 * raw DEFLATE —— ZIP 里的条目、PDF 的 FlateDecode 内容流都是这种。
 * 失败返回 null（调用方决定是跳过还是报错）。
 */
export function inflateRawBytes(data: Uint8Array): Uint8Array | null {
  try {
    return pakoInflateRaw(data, { to: 'uint8array' })
  } catch {
    return null
  }
}

/**
 * zlib 包裹的 DEFLATE（2 字节头 + deflate + adler32）。
 * 失败返回 null。
 */
export function inflateBytes(data: Uint8Array): Uint8Array | null {
  try {
    return pakoInflate(data, { to: 'uint8array' })
  } catch {
    return null
  }
}
