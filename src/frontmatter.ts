/**
 * frontmatter 取值的统一入口。
 *
 * Obsidian 的 frontmatter 是 any 形状：值可能是 string / number / boolean / Date，
 * 也可能是嵌套对象或数组。直接 String() 会把对象变成 "[object Object]"、
 * 把数组变成 "a,b"，再写回 YAML 就会得到一份无法解析的数据。这里统一只取标量：
 * - string / number / boolean 原样转字符串
 * - Date 走 Date.prototype.toString()，和原来的 String(date) 完全一致
 * - 其他（对象 / 数组）一律当空值，不再把内部结构泄漏到笔记里
 */
export function fmStr(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return String(value)
  }
  if (value instanceof Date) return value.toString()
  return ''
}

/**
 * 日期标量 → `YYYY-MM-DD`。
 *
 * YAML 会把 `2026-01-05` 这种写法读成 Date 对象 —— 直接走 fmStr 会拿到
 * "Mon Jan 05 2026 …" 这种字符串，排序和显示都跟着错。按 UTC 取年月日，
 * 免得时区把它挪到前一天。
 */
export function fmDate(value: unknown): string {
  if (value instanceof Date) {
    const y = value.getUTCFullYear()
    const m = String(value.getUTCMonth() + 1).padStart(2, '0')
    const d = String(value.getUTCDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  return fmStr(value)
}

/**
 * 日期标量 → 带引号的 YAML 值。
 *
 * 裸的 `2026-01-05` 会被 YAML 读成 Date 对象 —— 写的时候加引号，
 * 读回来才是字符串，排序和显示都对。
 */
export function yamlDate(value: string): string {
  return JSON.stringify(value)
}
