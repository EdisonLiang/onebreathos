import { FO_SCHEMA, FO_SCHEMA_VERSION } from './types'

/**
 * frontmatter 的 schema 状态。
 *
 * - `current` 与当前版本一致，正常读
 * - `legacy`  没有 fo_schema（旧数据），照读不误，但要能被发现
 * - `future`  比当前版本新，读者不认 —— 一律跳过，绝不按旧语义硬解
 */
export type SchemaState = 'current' | 'legacy' | 'future'

/** 从 `freediving-os-v2` 这样的字符串里取版本号；认不出返回 null。 */
export function parseSchemaVersion(raw: unknown): number | null {
  if (typeof raw !== 'string') return null
  const m = /^freediving-os-v(\d+)$/.exec(raw.trim())
  return m ? Number(m[1]) : null
}

export function schemaStateOf(
  meta: Record<string, unknown> | undefined | null,
): SchemaState {
  if (!meta) return 'legacy'
  const raw = meta.fo_schema
  if (raw === undefined || raw === null || raw === '') return 'legacy'
  const version = parseSchemaVersion(raw)
  // 认不出的 schema 名 —— 当成更新的版本最安全，宁可少读不可读错
  if (version === null) return 'future'
  return version > FO_SCHEMA_VERSION ? 'future' : 'current'
}

/** 读端闸门：只有 future 不可读。 */
export function isReadableSchema(
  meta: Record<string, unknown> | undefined | null,
): boolean {
  return schemaStateOf(meta) !== 'future'
}

/** 供人看的 schema 标签。 */
export function schemaLabel(meta: Record<string, unknown> | undefined): string {
  const raw = meta?.fo_schema
  return typeof raw === 'string' && raw ? raw : FO_SCHEMA
}
