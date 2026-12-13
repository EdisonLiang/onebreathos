/**
 * pako 的类型声明。
 *
 * 我们只引 inflate 那个构建（`dist/pako_inflate.min.js`），不引整包 ——
 * 压缩功能用不上，带进来只会让产物大 22 KB。
 *
 * pako 1.x 的 `to` 选项决定返回类型：默认 `'string'`（按 UTF-8 解），
 * `'uint8array'` 才是二进制。我们所有调用都显式传 `'uint8array'`。
 */
declare module 'pako/dist/pako_inflate.min.js' {
  export interface PakoInflateOptions {
    to?: 'string' | 'arraybuffer' | 'uint8array'
  }

  /** raw DEFLATE。 */
  export function inflateRaw(
    data: Uint8Array | ArrayBuffer,
    options: { to: 'uint8array' },
  ): Uint8Array
  export function inflateRaw(
    data: Uint8Array | ArrayBuffer,
    options?: { to?: 'string' },
  ): string

  /** zlib 包裹的 DEFLATE。 */
  export function inflate(
    data: Uint8Array | ArrayBuffer,
    options: { to: 'uint8array' },
  ): Uint8Array
  export function inflate(
    data: Uint8Array | ArrayBuffer,
    options?: { to?: 'string' },
  ): string
}
