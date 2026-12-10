/**
 * Open-Meteo weather + marine conditions for dive logs.
 * Free APIs — no key. Archive weather + marine hourly nearest dive time.
 */

import { requestUrl } from 'obsidian'

export type FoDiveWeather = {
  lat: number
  lon: number
  /** Air temp °C (2 m). */
  tempC: number | null
  /** Wind speed km/h (10 m). */
  windKmh: number | null
  /** WMO weather interpretation code. */
  weatherCode: number | null
  /** Significant wave height (m) when marine API allows. */
  waveHeightM: number | null
  wavePeriodS: number | null
  waveDirDeg: number | null
  seaTempC: number | null
  fetchedAt: string
  provider: 'open-meteo'
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function ymd(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

function hourKey(isoTimes: string[], targetMs: number): number {
  let best = 0
  let bestDiff = Infinity
  for (let i = 0; i < isoTimes.length; i++) {
    const t = Date.parse(isoTimes[i]!)
    if (!Number.isFinite(t)) continue
    const diff = Math.abs(t - targetMs)
    if (diff < bestDiff) {
      bestDiff = diff
      best = i
    }
  }
  return best
}

function atHour<T>(arr: T[] | undefined, i: number): T | null {
  if (!arr || i < 0 || i >= arr.length) return null
  const v = arr[i]
  return v == null ? null : v
}

function numOrNull(v: unknown): number | null {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

/** WMO weather code → short ZH / EN labels. */
export function weatherCodeLabel(
  code: number | null | undefined,
  lang: 'zh' | 'en' = 'zh',
): string {
  if (code == null || !Number.isFinite(code)) return lang === 'zh' ? '未知' : 'Unknown'
  const c = Math.round(code)
  const zh: Record<number, string> = {
    0: '晴',
    1: '大部晴朗',
    2: '少云',
    3: '阴',
    45: '雾',
    48: '雾凇',
    51: '小毛毛雨',
    53: '毛毛雨',
    55: '大毛毛雨',
    56: '冻毛毛雨',
    57: '强冻毛毛雨',
    61: '小雨',
    63: '中雨',
    65: '大雨',
    66: '冻雨',
    67: '强冻雨',
    71: '小雪',
    73: '中雪',
    75: '大雪',
    77: '雪粒',
    80: '阵雨',
    81: '中阵雨',
    82: '强阵雨',
    85: '阵雪',
    86: '强阵雪',
    95: '雷暴',
    96: '雷暴伴冰雹',
    99: '强雷暴伴冰雹',
  }
  const en: Record<number, string> = {
    0: 'Clear',
    1: 'Mainly clear',
    2: 'Partly cloudy',
    3: 'Overcast',
    45: 'Fog',
    48: 'Rime fog',
    51: 'Light drizzle',
    53: 'Drizzle',
    55: 'Dense drizzle',
    56: 'Freezing drizzle',
    57: 'Heavy freezing drizzle',
    61: 'Slight rain',
    63: 'Rain',
    65: 'Heavy rain',
    66: 'Freezing rain',
    67: 'Heavy freezing rain',
    71: 'Slight snow',
    73: 'Snow',
    75: 'Heavy snow',
    77: 'Snow grains',
    80: 'Rain showers',
    81: 'Moderate showers',
    82: 'Violent showers',
    85: 'Snow showers',
    86: 'Heavy snow showers',
    95: 'Thunderstorm',
    96: 'Thunderstorm · hail',
    99: 'Heavy thunderstorm · hail',
  }
  const table = lang === 'zh' ? zh : en
  if (table[c]) return table[c]!
  // nearest lower known bucket
  const keys = Object.keys(table)
    .map(Number)
    .sort((a, b) => a - b)
  let pick = keys[0]!
  for (const k of keys) {
    if (k <= c) pick = k
  }
  return table[pick] || (lang === 'zh' ? `天气码 ${c}` : `Code ${c}`)
}

/** Garmin FIT semicircles → degrees when |v| > 180. */
export function fitCoordToDeg(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v)) return null
  if (Math.abs(v) <= 180) return v
  return (v * 180) / 2 ** 31
}

/** Parse "lat, lon" site strings. */
export function parseLatLonText(text: string | null | undefined): {
  lat: number
  lon: number
} | null {
  if (!text) return null
  const m = /(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)/.exec(text.trim())
  if (!m) return null
  const lat = Number(m[1])
  const lon = Number(m[2])
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  return { lat, lon }
}

export async function geocodeSiteName(
  name: string,
): Promise<{ lat: number; lon: number; label: string } | null> {
  const q = name.trim()
  if (!q || parseLatLonText(q)) return null
  const url =
    'https://geocoding-api.open-meteo.com/v1/search?' +
    `name=${encodeURIComponent(q)}&count=1&language=zh&format=json`
  try {
    const res = await requestUrl({ url, method: 'GET' })
    const results = (res.json as { results?: { latitude: number; longitude: number; name: string; country?: string }[] })
      ?.results
    const hit = results?.[0]
    if (!hit) return null
    return {
      lat: hit.latitude,
      lon: hit.longitude,
      label: [hit.name, hit.country].filter(Boolean).join(', '),
    }
  } catch {
    return null
  }
}

async function fetchJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await requestUrl({ url, method: 'GET' })
    if (res.status >= 400) return null
    return res.json as Record<string, unknown>
  } catch {
    return null
  }
}

/**
 * Pull archive weather + marine (when available) nearest to dive datetime.
 */
export async function fetchOpenMeteoWeather(
  lat: number,
  lon: number,
  datetimeIso: string,
): Promise<FoDiveWeather | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const when = new Date(datetimeIso)
  if (Number.isNaN(when.getTime())) return null
  const day = ymd(when)
  const targetMs = when.getTime()

  const weatherUrl =
    'https://archive-api.open-meteo.com/v1/archive?' +
    `latitude=${lat.toFixed(5)}&longitude=${lon.toFixed(5)}` +
    `&start_date=${day}&end_date=${day}` +
    '&hourly=temperature_2m,weather_code,wind_speed_10m' +
    '&wind_speed_unit=kmh&timezone=UTC'

  const marineUrl =
    'https://marine-api.open-meteo.com/v1/marine?' +
    `latitude=${lat.toFixed(5)}&longitude=${lon.toFixed(5)}` +
    `&start_date=${day}&end_date=${day}` +
    '&hourly=wave_height,wave_direction,wave_period,sea_surface_temperature' +
    '&timezone=UTC'

  const [weatherJson, marineJson] = await Promise.all([
    fetchJson(weatherUrl),
    fetchJson(marineUrl),
  ])

  if (!weatherJson && !marineJson) return null

  const wh = (weatherJson?.hourly || {}) as {
    time?: string[]
    temperature_2m?: number[]
    weather_code?: number[]
    wind_speed_10m?: number[]
  }
  const mh = (marineJson?.hourly || {}) as {
    time?: string[]
    wave_height?: number[]
    wave_direction?: number[]
    wave_period?: number[]
    sea_surface_temperature?: number[]
  }

  const wi = wh.time?.length ? hourKey(wh.time, targetMs) : -1
  const mi = mh.time?.length ? hourKey(mh.time, targetMs) : -1

  const out: FoDiveWeather = {
    lat,
    lon,
    tempC: wi >= 0 ? numOrNull(atHour(wh.temperature_2m, wi)) : null,
    windKmh: wi >= 0 ? numOrNull(atHour(wh.wind_speed_10m, wi)) : null,
    weatherCode: wi >= 0 ? numOrNull(atHour(wh.weather_code, wi)) : null,
    waveHeightM: mi >= 0 ? numOrNull(atHour(mh.wave_height, mi)) : null,
    wavePeriodS: mi >= 0 ? numOrNull(atHour(mh.wave_period, mi)) : null,
    waveDirDeg: mi >= 0 ? numOrNull(atHour(mh.wave_direction, mi)) : null,
    seaTempC: mi >= 0 ? numOrNull(atHour(mh.sea_surface_temperature, mi)) : null,
    fetchedAt: new Date().toISOString(),
    provider: 'open-meteo',
  }

  const hasAny =
    out.tempC != null ||
    out.windKmh != null ||
    out.weatherCode != null ||
    out.waveHeightM != null ||
    out.seaTempC != null
  return hasAny ? out : null
}

/** Resolve coords from dive fields + optional site geocode. */
export async function resolveDiveCoords(opts: {
  lat: number | null
  lon: number | null
  site: string | null
}): Promise<{ lat: number; lon: number } | null> {
  if (
    opts.lat != null &&
    opts.lon != null &&
    Number.isFinite(opts.lat) &&
    Number.isFinite(opts.lon)
  ) {
    return { lat: opts.lat, lon: opts.lon }
  }
  const fromSite = parseLatLonText(opts.site)
  if (fromSite) return fromSite
  if (opts.site) {
    const geo = await geocodeSiteName(opts.site)
    if (geo) return { lat: geo.lat, lon: geo.lon }
  }
  return null
}
