import { getLanguage } from 'obsidian'
import { en, type FoMessages } from './en'
import { zh } from './zh'

export type FoLocale = 'en' | 'zh'
export type { FoMessages }

const PACKS: Record<FoLocale, FoMessages> = { en, zh }

let active: FoLocale = 'en'
let pack: FoMessages = en

/** Map Obsidian `getLanguage()` (e.g. en, zh, zh-cn) → FO locale. */
export function resolveObsidianLocale(lang?: string): FoLocale {
  const raw = (lang ?? safeGetLanguage()).toLowerCase()
  if (raw === 'zh' || raw.startsWith('zh-') || raw.startsWith('zh_')) return 'zh'
  // English pack first: any non-Chinese Obsidian language uses English UI.
  return 'en'
}

function safeGetLanguage(): string {
  // getLanguage() 是 Obsidian 1.8.7 才有的 API；更老的版本上它根本不存在，
  // 直接调用会抛 TypeError，所以先做特性检测再兜底。
  if (typeof getLanguage !== 'function') return 'en'
  try {
    return getLanguage() || 'en'
  } catch {
    return 'en'
  }
}

/** Bind FO UI locale to current Obsidian app language. */
export function syncLocaleFromObsidian(): FoLocale {
  active = resolveObsidianLocale()
  pack = PACKS[active]
  return active
}

/** Demo / tests — pin locale without Obsidian getLanguage(). */
export function setFoLocale(locale: FoLocale): FoLocale {
  active = locale
  pack = PACKS[active]
  return active
}

export function getFoLocale(): FoLocale {
  return active
}

export function getFoMessages(): FoMessages {
  return pack
}

/** Dot-path lookup with `{name}` interpolation. Missing → key. */
export function t(
  path: string,
  vars?: Record<string, string | number>,
): string {
  const parts = path.split('.')
  let cur: unknown = pack
  for (const p of parts) {
    if (cur && typeof cur === 'object' && p in (cur)) {
      cur = (cur as Record<string, unknown>)[p]
    } else {
      return path
    }
  }
  if (typeof cur !== 'string') return path
  if (!vars) return cur
  return cur.replace(/\{(\w+)\}/g, (_, k: string) =>
    vars[k] !== undefined ? String(vars[k]) : `{${k}}`,
  )
}

export function roomLabel(id: keyof FoMessages['rooms']): string {
  return pack.rooms[id]
}

export function settingsPageLabel(
  id: keyof FoMessages['settingsPages'],
): string {
  return pack.settingsPages[id]
}

export { en, zh }
