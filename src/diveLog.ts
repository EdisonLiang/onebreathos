/**
 * Dive log import — .uddf (XML) + .fit (Garmin FIT).
 *
 * UDDF: zero-dep regex parser adapted from divebuddy.fun webapp
 *   (`webapp/src/utils/dive/uddf.ts`) — Shearwater Cloud Desktop exports.
 * FIT: `fit-file-parser` (npm) — ArrayBuffer in Obsidian/Electron.
 */

import { TFile, type App } from 'obsidian'
import FitParser from 'fit-file-parser'
import {
  fetchOpenMeteoWeather,
  fitCoordToDeg,
  parseLatLonText,
  resolveDiveCoords,
  type FoDiveWeather,
} from './openMeteo'
import { FOLDERS, newId, sanitizeFileName } from './paths'
import { fmDate, fmStr, yamlDate } from './frontmatter'
import { filesUnder } from './vaultScan'
import { isReadableSchema } from './schema'
import { licenseGate } from './license'
import { withCacheSettled, withDeleteSettled } from './cacheSettle'
import { FO_SCHEMA } from './types'

export type { FoDiveWeather } from './openMeteo'

/** 1 gauge pressure unit ≈ 0.0102 m seawater (Shearwater UDDF waypoint depths). */
const UDDF_PRESSURE_UNIT_TO_M = 0.0102
const KELVIN_OFFSET = 273.15

export type DiveSample = {
  timeSec: number
  depthM: number
  tempC: number | null
  /** Horizontal speed (m/s) when FIT/UDDF provide it. */
  speedMps: number | null
  /** Vertical / ascent rate (m/s); FIT `ascent_rate` (signed as stored). */
  ascentRateMps: number | null
  /** Heart rate (bpm) when present on the record. */
  heartRateBpm: number | null
  /** Δt to previous kept sample (s); used to derive sample rate. */
  sampleDtSec: number | null
}

export type FoDiveLog = {
  id: string
  source: 'fit' | 'uddf'
  sourceFile: string
  title: string
  datetime: string
  date: string
  durationSec: number
  maxDepthM: number
  avgDepthM: number | null
  site: string | null
  /** Dive start latitude (°); FIT/UDDF or geocoded site. */
  lat: number | null
  /** Dive start longitude (°). */
  lon: number | null
  mode: string | null
  device: string | null
  /** Median 1/Δt across samples (Hz); null if unknown. */
  sampleRateHz: number | null
  avgSpeedMps: number | null
  maxSpeedMps: number | null
  avgTempC: number | null
  minTempC: number | null
  maxTempC: number | null
  /** FIT dive_summary.surface_interval (s). */
  surfaceIntervalSec: number | null
  /** Open-Meteo air + marine snapshot for dive time / place. */
  weather: FoDiveWeather | null
  samples: DiveSample[]
  path: string
  projectId: string | null
  /** Linked training session / plan day (vault frontmatter `session_id`). */
  sessionId: string | null
  importedAt: string
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  if (h > 0) return `${h}:${pad(m)}:${pad(r)}`
  return `${m}:${pad(r)}`
}

function localDateFromIso(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function yamlEscape(value: string): string {
  if (/[:#{}[\],&*?|>!%@`'"\\]/.test(value) || /^\s|\s$/.test(value)) {
    return JSON.stringify(value)
  }
  return value
}

/**
 * frontmatter 里的数字与目标值是不是同一个。
 *
 * 缺键、空串都当「没有值」；目标是 null 时只有「没有值」才算一致。
 */
function sameNumber(current: unknown, next: number | null): boolean {
  if (next == null) return current == null || current === ''
  return Number(current) === next
}

function tagAll(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g')
  const out: string[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) !== null) out.push(m[1].trim())
  return out
}

function tagOne(xml: string, tag: string): string | null {
  return tagAll(xml, tag)[0] ?? null
}

function attrOf(xml: string, tag: string, attr: string): string | null {
  const re = new RegExp(`<${tag}\\s[^>]*${attr}="([^"]*)"`, 'i')
  const m = re.exec(xml)
  return m ? m[1] : null
}

function parseDurationMaybe(raw: string | null): number | null {
  if (!raw) return null
  if (/^\d+(\.\d+)?$/.test(raw)) return Number(raw)
  const m = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(raw.trim())
  if (!m) return null
  if (m[3] != null) {
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
  }
  return Number(m[1]) * 60 + Number(m[2])
}

/**
 * Optional thin sparkline helper — NOT used for chart/table persistence.
 * Dive profiles keep full native cadence (see `persistDiveSamples`).
 */
export function keySamples(
  samples: DiveSample[],
  maxPoints = 200,
): DiveSample[] {
  if (samples.length <= maxPoints) return samples
  const out: DiveSample[] = []
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.round((i * (samples.length - 1)) / (maxPoints - 1))
    out.push(samples[idx])
  }
  return out
}

/** Soft ceiling only for pathological files — never sparsify a normal dive. */
const MAX_PERSIST_SAMPLES = 20_000

/** Keep every sample at recorded cadence (no keySamples sparsify). */
export function persistDiveSamples(samples: DiveSample[]): DiveSample[] {
  const timed = annotateSampleTiming(samples)
  if (timed.length <= MAX_PERSIST_SAMPLES) return timed
  // Extreme files only: keep ends + stride (still denser than old 200-cap).
  return keySamples(timed, MAX_PERSIST_SAMPLES)
}

/**
 * Prefer the deepest contiguous underwater segment (apnea FIT sessions often
 * include long surface time). Returns original samples if nothing deeper.
 * When `targetDurationSec` (e.g. FIT bottom_time) is longer than the deep
 * segment, expand the window around max depth so native 1 Hz points are kept.
 */
export function primaryDiveSamples(
  samples: DiveSample[],
  minDepthM = 1.2,
  opts?: { targetDurationSec?: number | null },
): DiveSample[] {
  if (samples.length < 3) return samples
  type Seg = { max: number; pts: DiveSample[] }
  const segs: Seg[] = []
  let cur: Seg | null = null
  for (const s of samples) {
    if (s.depthM >= minDepthM) {
      if (!cur) cur = { max: s.depthM, pts: [] }
      cur.max = Math.max(cur.max, s.depthM)
      cur.pts.push(s)
    } else if (cur) {
      segs.push(cur)
      cur = null
    }
  }
  if (cur) segs.push(cur)
  if (!segs.length) return samples
  segs.sort((a, b) => b.max - a.max)
  const main = segs[0]
  let i0 = samples.indexOf(main.pts[0])
  let i1 = samples.indexOf(main.pts[main.pts.length - 1])
  if (i0 < 0 || i1 < 0) return main.pts
  while (i0 > 0 && samples[i0 - 1].depthM >= 0.4) i0--
  while (i1 < samples.length - 1 && samples[i1 + 1].depthM >= 0.4) i1++
  if (i0 > 0) i0--
  if (i1 < samples.length - 1) i1++

  const target = opts?.targetDurationSec
  if (target != null && target > 0) {
    let maxIdx = i0
    for (let i = i0; i <= i1; i++) {
      if (samples[i].depthM > samples[maxIdx].depthM) maxIdx = i
    }
    const maxT = samples[maxIdx].timeSec
    // Expand until span covers bottom_time (native cadence, no sparsify).
    while (
      i0 > 0 &&
      samples[i1].timeSec - samples[i0].timeSec < target
    ) {
      i0--
    }
    while (
      i1 < samples.length - 1 &&
      samples[i1].timeSec - samples[i0].timeSec < target
    ) {
      i1++
    }
    // Prefer centering on max depth if still short on one side.
    const span = samples[i1].timeSec - samples[i0].timeSec
    if (span + 1 < target) {
      const half = target / 2
      while (i0 > 0 && maxT - samples[i0].timeSec < half) i0--
      while (i1 < samples.length - 1 && samples[i1].timeSec - maxT < half) i1++
    }
  }

  const slice = samples.slice(i0, i1 + 1)
  const t0 = slice[0]?.timeSec ?? 0
  const remapped = slice.map((s) => ({
    ...s,
    timeSec: Math.max(0, s.timeSec - t0),
  }))
  return annotateSampleTiming(remapped)
}

/** Attach sampleDtSec from adjacent timeSec; returns copy. */
export function annotateSampleTiming(samples: DiveSample[]): DiveSample[] {
  return samples.map((s, i, arr) => {
    if (i === 0) return { ...s, sampleDtSec: s.sampleDtSec }
    const dt = s.timeSec - arr[i - 1].timeSec
    return {
      ...s,
      sampleDtSec: Number.isFinite(dt) && dt > 0 ? dt : s.sampleDtSec,
    }
  })
}

/** Median sample rate (Hz) from positive sampleDtSec values. */
export function deriveSampleRateHz(samples: DiveSample[]): number | null {
  const dts = samples
    .map((s) => s.sampleDtSec)
    .filter((d): d is number => d != null && d > 0)
  if (!dts.length) return null
  const sorted = [...dts].sort((a, b) => a - b)
  const mid = sorted[Math.floor(sorted.length / 2)]
  if (!(mid > 0)) return null
  return Number((1 / mid).toFixed(3))
}

function statsFromSamples(samples: DiveSample[]): {
  avgSpeedMps: number | null
  maxSpeedMps: number | null
  avgTempC: number | null
  minTempC: number | null
  maxTempC: number | null
  sampleRateHz: number | null
} {
  const speeds = samples
    .map((s) => s.speedMps)
    .filter((v): v is number => v != null && Number.isFinite(v))
  const temps = samples
    .map((s) => s.tempC)
    .filter((v): v is number => v != null && Number.isFinite(v))
  const avg = (xs: number[]) =>
    xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null
  return {
    avgSpeedMps: avg(speeds),
    maxSpeedMps: speeds.length ? Math.max(...speeds) : null,
    avgTempC: avg(temps),
    minTempC: temps.length ? Math.min(...temps) : null,
    maxTempC: temps.length ? Math.max(...temps) : null,
    sampleRateHz: deriveSampleRateHz(samples),
  }
}

function emptySampleExtras(): Pick<
  DiveSample,
  'speedMps' | 'ascentRateMps' | 'heartRateBpm' | 'sampleDtSec'
> {
  return {
    speedMps: null,
    ascentRateMps: null,
    heartRateBpm: null,
    sampleDtSec: null,
  }
}

export type ParseResult = {
  dives: Omit<FoDiveLog, 'path' | 'projectId' | 'importedAt'>[]
  warnings: string[]
}

/**
 * Parse Shearwater / UDDF 3.2 XML.
 * Depth in waypoints is gauge pressure units with surface offset ≈ min(raw).
 * `informationafterdive/greatestdepth` is usually already metres when present.
 */
export function parseUddf(xml: string, sourceFile: string): ParseResult {
  const warnings: string[] = []
  const dives: ParseResult['dives'] = []
  const model = tagOne(xml, 'model')
  const serial = tagOne(xml, 'serialnumber')
  const device = [model, serial].filter(Boolean).join(' · ') || null
  const siteBlock = tagOne(xml, 'divesite') || ''
  const site =
    tagOne(siteBlock, 'placename') ||
    tagOne(siteBlock, 'sitename') ||
    tagOne(xml, 'placename') ||
    null
  const geoBlock =
    tagOne(siteBlock, 'geography') || tagOne(xml, 'geography') || ''
  const siteLatRaw = tagOne(geoBlock, 'latitude')
  const siteLonRaw = tagOne(geoBlock, 'longitude')
  const siteLatN = siteLatRaw != null ? Number(siteLatRaw) : NaN
  const siteLonN = siteLonRaw != null ? Number(siteLonRaw) : NaN
  const siteLat = Number.isFinite(siteLatN) ? siteLatN : null
  const siteLon = Number.isFinite(siteLonN) ? siteLonN : null

  const diveSpans: { id: string; body: string }[] = []
  const re = /<dive\s+([^>]*)>([\s\S]*?)<\/dive>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) !== null) {
    const attrs = m[1] || ''
    if (/\btype="/i.test(attrs) && !/\bid="/i.test(attrs)) continue // skip divemode-like
    const idMatch = /\bid="([^"]*)"/.exec(attrs)
    diveSpans.push({ id: idMatch?.[1] || `dive-${diveSpans.length}`, body: m[2] })
  }

  // Fallback: some stubs omit id=
  if (!diveSpans.length) {
    const loose = /<dive(?:\s[^>]*)?>([\s\S]*?)<\/dive>/gi
    let lm: RegExpExecArray | null
    while ((lm = loose.exec(xml)) !== null) {
      diveSpans.push({ id: `dive-${diveSpans.length}`, body: lm[1] })
    }
  }

  if (!diveSpans.length) {
    return { dives: [], warnings: [`${sourceFile}: no <dive> nodes`] }
  }

  diveSpans.forEach((span, idx) => {
    const body = span.body
    const waypoints = tagAll(body, 'waypoint')
    const rawDepth: number[] = []
    const samples: DiveSample[] = []
    for (const wp of waypoints) {
      const depthRaw = tagOne(wp, 'depth')
      const timeRaw = tagOne(wp, 'divetime')
      const tempRaw = tagOne(wp, 'temperature')
      if (depthRaw == null || timeRaw == null) continue
      rawDepth.push(Number(depthRaw))
      const tempN = tempRaw != null ? Number(tempRaw) : NaN
      samples.push({
        timeSec: Math.round(Number(timeRaw)),
        depthM: 0, // filled after base offset
        tempC: Number.isFinite(tempN)
          ? tempN > 200
            ? tempN - KELVIN_OFFSET
            : tempN
          : null,
        ...emptySampleExtras(),
      })
    }

    const afterBlock = tagOne(body, 'informationafterdive') || ''
    const beforeBlock = tagOne(body, 'informationbeforedive') || ''
    const afterDepth = tagOne(afterBlock, 'greatestdepth')
    const afterTime = parseDurationMaybe(
      tagOne(afterBlock, 'diveduration') || tagOne(afterBlock, 'divetime'),
    )
    const dtText =
      tagOne(beforeBlock, 'datetime') || tagOne(body, 'datetime')
    const mode = attrOf(body, 'divemode', 'type')
    const number = tagOne(beforeBlock, 'divenumber') || tagOne(body, 'divenumber')

    let maxDepthM = 0
    let avgDepthM: number | null = null
    let diveSamples: DiveSample[] = []

    if (rawDepth.length) {
      const base = Math.min(...rawDepth)
      // Heuristic: if greatestdepth looks like metres and raw max is huge, use pressure unit
      const rawSpan = Math.max(...rawDepth) - base
      const usePressure =
        afterDepth != null
          ? Number(afterDepth) < 200 && rawSpan > 50
          : rawSpan > 50
      diveSamples = annotateSampleTiming(
        samples.map((s, i) => ({
          ...s,
          depthM: Math.max(
            0,
            usePressure
              ? (rawDepth[i] - base) * UDDF_PRESSURE_UNIT_TO_M
              : rawDepth[i] > 200
                ? rawDepth[i] / 1000
                : rawDepth[i],
          ),
        })),
      )
      // Approximate vertical speed from depth Δ / time Δ when UDDF has no speed tag.
      for (let i = 1; i < diveSamples.length; i++) {
        const a = diveSamples[i - 1]
        const b = diveSamples[i]
        const dt = b.timeSec - a.timeSec
        if (dt > 0 && b.ascentRateMps == null) {
          // depth increasing = descent; store signed m/s (positive = deeper)
          b.ascentRateMps = Number(((b.depthM - a.depthM) / dt).toFixed(3))
        }
      }
      const depths = diveSamples.map((s) => s.depthM)
      maxDepthM = Math.max(...depths)
      avgDepthM = depths.reduce((a, b) => a + b, 0) / depths.length
    }

    if (afterDepth != null && Number(afterDepth) > maxDepthM) {
      maxDepthM = Number(afterDepth)
    }

    const sampleDur = diveSamples.length
      ? diveSamples.reduce((mx, s) => Math.max(mx, s.timeSec), 0)
      : 0
    const durationSec =
      afterTime && afterTime > 0 ? afterTime : sampleDur

    if (!dtText && !diveSamples.length && !maxDepthM) {
      warnings.push(`${sourceFile}: skipped empty dive ${span.id}`)
      return
    }

    const datetime = dtText
      ? new Date(dtText).toISOString()
      : new Date().toISOString()
    const date = localDateFromIso(datetime)
    const id = newId('dive')
    const title = [
      number ? `#${number}` : null,
      site,
      maxDepthM ? `${maxDepthM.toFixed(1)}m` : null,
      date,
    ]
      .filter(Boolean)
      .join(' · ')

    // Full waypoint cadence — do not sparsify with keySamples.
    const timed = persistDiveSamples(diveSamples)
    const extras = statsFromSamples(timed)

    dives.push({
      id,
      source: 'uddf',
      sourceFile,
      title: title || `UDDF · ${date}`,
      datetime,
      date,
      durationSec,
      maxDepthM,
      avgDepthM,
      site,
      lat: siteLat,
      lon: siteLon,
      mode,
      device,
      sampleRateHz: extras.sampleRateHz,
      avgSpeedMps: extras.avgSpeedMps,
      maxSpeedMps: extras.maxSpeedMps,
      avgTempC: extras.avgTempC,
      minTempC: extras.minTempC,
      maxTempC: extras.maxTempC,
      surfaceIntervalSec: null,
      weather: null,
      samples: timed,
      sessionId: null,
    })
  })

  return { dives, warnings }
}

function asIso(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString()
  if (typeof v === 'string' || typeof v === 'number') {
    const d = new Date(v)
    if (!Number.isNaN(d.getTime())) return d.toISOString()
  }
  return null
}

function num(v: unknown): number | null {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

/** FIT 解析结果里我们真正用到的字段 —— 全部按 unknown 收，再逐个取标量。 */
type FitRecord = Record<string, unknown>
type FitPayload = {
  sessions?: FitRecord[]
  dive_summary?: FitRecord | FitRecord[]
  sports?: FitRecord | FitRecord[]
  records?: FitRecord[]
  device_infos?: FitRecord[]
}

/** Parse Garmin / Shearwater-compatible FIT (via fit-file-parser). */
export async function parseFit(
  buffer: ArrayBuffer,
  sourceFile: string,
): Promise<ParseResult> {
  const warnings: string[] = []
  const parser = new FitParser({
    force: true,
    lengthUnit: 'm',
    temperatureUnit: 'celsius',
  })
  // Obsidian Electron: ArrayBuffer ok; Node Buffer also accepted by lib
  const data = (await parser.parseAsync(buffer)) as FitPayload

  const session = (data.sessions && data.sessions[0]) || null
  const summary = Array.isArray(data.dive_summary)
    ? data.dive_summary[0]
    : data.dive_summary
  const sport = Array.isArray(data.sports) ? data.sports[0] : data.sports
  const records = Array.isArray(data.records) ? data.records : []

  const samples: DiveSample[] = []
  let t0: number | null = null
  let prevT: number | null = null
  for (const rec of records) {
    const depth = num(rec.depth)
    if (depth == null) continue
    const ts = asIso(rec.timestamp)
    const tMs = ts ? Date.parse(ts) : NaN
    if (t0 == null && Number.isFinite(tMs)) t0 = tMs
    const timeSec =
      t0 != null && Number.isFinite(tMs)
        ? Math.max(0, Math.round((tMs - t0) / 1000))
        : samples.length
    const dt =
      prevT != null && timeSec > prevT ? timeSec - prevT : null
    prevT = timeSec
    const speed =
      num(rec.speed) ??
      num(rec.enhanced_speed) ??
      num(rec.enhancedSpeed)
    const ascent =
      num(rec.ascent_rate) ??
      num(rec.vertical_speed) ??
      num(rec.verticalSpeed)
    const hr = num(rec.heart_rate) ?? num(rec.heartRate)
    samples.push({
      timeSec,
      depthM: Math.max(0, depth),
      tempC: num(rec.temperature),
      speedMps: speed,
      ascentRateMps: ascent,
      heartRateBpm: hr != null ? Math.round(hr) : null,
      sampleDtSec: dt,
    })
  }

  const depths = samples.map((s) => s.depthM)
  const maxFromSamples = depths.length ? Math.max(...depths) : 0
  const avgFromSamples = depths.length
    ? depths.reduce((a, b) => a + b, 0) / depths.length
    : null

  const maxDepthM =
    num(summary?.max_depth) ??
    num(session?.max_depth) ??
    maxFromSamples
  const avgDepthM =
    num(summary?.avg_depth) ??
    num(session?.avg_depth) ??
    avgFromSamples

  const startIso =
    asIso(session?.start_time) ||
    asIso(records[0]?.timestamp) ||
    asIso(summary?.timestamp) ||
    new Date().toISOString()
  const durationSec =
    num(summary?.bottom_time) ??
    num(session?.total_timer_time) ??
    num(session?.total_elapsed_time) ??
    (samples.length
      ? samples.reduce((mx, s) => Math.max(mx, s.timeSec), 0)
      : 0)

  const lat = fitCoordToDeg(num(session?.start_position_lat))
  const lon = fitCoordToDeg(num(session?.start_position_long))
  const site =
    (typeof sport?.name === 'string' && sport.name) ||
    (typeof session?.sport_profile_name === 'string' &&
      session.sport_profile_name) ||
    (lat != null && lon != null
      ? `${lat.toFixed(4)}, ${lon.toFixed(4)}`
      : null)

  const mode =
    (typeof sport?.sub_sport === 'string' && sport.sub_sport) ||
    (typeof sport?.sport === 'string' && sport.sport) ||
    null

  const deviceInfos = Array.isArray(data.device_infos) ? data.device_infos : []
  const device =
    (deviceInfos[0] &&
      [deviceInfos[0].manufacturer, deviceInfos[0].product_name || deviceInfos[0].product]
        .filter(Boolean)
        .join(' ')) ||
    null

  if (!samples.length && !maxDepthM) {
    warnings.push(`${sourceFile}: FIT had no depth samples`)
  }

  // Full native FIT cadence for the dive segment (e.g. ~1 Hz) — no keySamples.
  const profileSamples = primaryDiveSamples(samples, 1.2, {
    targetDurationSec: durationSec > 0 ? durationSec : null,
  })
  const chartSamples = persistDiveSamples(
    profileSamples.length ? profileSamples : samples,
  )
  const fromSamples = statsFromSamples(chartSamples)
  const avgSpeedMps =
    num(session?.avg_speed) ?? fromSamples.avgSpeedMps
  const maxSpeedMps =
    num(session?.max_speed) ?? fromSamples.maxSpeedMps
  const avgTempC =
    num(session?.avg_temperature) ?? fromSamples.avgTempC
  const minTempC =
    num(session?.min_temperature) ?? fromSamples.minTempC
  const maxTempC =
    num(session?.max_temperature) ?? fromSamples.maxTempC
  const surfaceIntervalSec = num(summary?.surface_interval)

  const date = localDateFromIso(startIso)
  const title = [
    site && !/^\d/.test(site) ? site : null,
    maxDepthM ? `${maxDepthM.toFixed(1)}m` : null,
    date,
  ]
    .filter(Boolean)
    .join(' · ')

  return {
    dives: [
      {
        id: newId('dive'),
        source: 'fit',
        sourceFile,
        title: title || `FIT · ${date}`,
        datetime: startIso,
        date,
        durationSec,
        maxDepthM,
        avgDepthM,
        site: typeof site === 'string' ? site : null,
        lat,
        lon,
        mode,
        device,
        sampleRateHz: fromSamples.sampleRateHz,
        avgSpeedMps,
        maxSpeedMps,
        avgTempC,
        minTempC,
        maxTempC,
        surfaceIntervalSec,
        weather: null,
        samples: chartSamples,
        sessionId: null,
      },
    ],
    warnings,
  }
}

export async function parseDiveFile(
  name: string,
  bytes: ArrayBuffer,
  text?: string,
): Promise<ParseResult> {
  const lower = name.toLowerCase()
  if (lower.endsWith('.uddf') || lower.endsWith('.uddf.xml')) {
    const xml =
      text ??
      new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(bytes))
    return parseUddf(xml, name)
  }
  if (lower.endsWith('.fit')) {
    return parseFit(bytes, name)
  }
  return { dives: [], warnings: [`${name}: unsupported type (use .fit or .uddf)`] }
}

async function ensureFolder(app: App, path: string): Promise<void> {
  const parts = path.split('/')
  let cur = ''
  for (const part of parts) {
    cur = cur ? `${cur}/${part}` : part
    if (!app.vault.getAbstractFileByPath(cur)) {
      await app.vault.createFolder(cur)
    }
  }
}

export async function ensureDiveLogFolders(app: App): Promise<void> {
  await ensureFolder(app, FOLDERS.diveLogs)
}

function weatherYaml(w: FoDiveWeather | null | undefined): string[] {
  if (!w) return ['weather: null']
  const n = (v: number | null, d = 2) =>
    v != null && Number.isFinite(v) ? Number(v.toFixed(d)) : null
  return [
    'weather:',
    `  provider: ${w.provider}`,
    `  lat: ${Number(w.lat.toFixed(6))}`,
    `  lon: ${Number(w.lon.toFixed(6))}`,
    `  temp_c: ${n(w.tempC, 1)}`,
    `  wind_kmh: ${n(w.windKmh, 1)}`,
    `  weather_code: ${w.weatherCode != null ? Math.round(w.weatherCode) : null}`,
    `  wave_height_m: ${n(w.waveHeightM, 2)}`,
    `  wave_period_s: ${n(w.wavePeriodS, 1)}`,
    `  wave_dir_deg: ${n(w.waveDirDeg, 0)}`,
    `  sea_temp_c: ${n(w.seaTempC, 1)}`,
    `  fetched_at: ${yamlEscape(w.fetchedAt)}`,
  ]
}

function weatherBody(w: FoDiveWeather | null | undefined): string[] {
  if (!w) return []
  const line = (label: string, value: string | null) =>
    value ? `- ${label}: ${value}` : null
  return [
    '## Weather · Sea (Open-Meteo)',
    '',
    line('Coords', `${w.lat.toFixed(5)}, ${w.lon.toFixed(5)}`),
    line('Air temp', w.tempC != null ? `${w.tempC.toFixed(1)} °C` : null),
    line('Wind', w.windKmh != null ? `${w.windKmh.toFixed(1)} km/h` : null),
    line(
      'Weather code',
      w.weatherCode != null ? String(Math.round(w.weatherCode)) : null,
    ),
    line(
      'Wave height',
      w.waveHeightM != null ? `${w.waveHeightM.toFixed(2)} m` : null,
    ),
    line(
      'Wave period',
      w.wavePeriodS != null ? `${w.wavePeriodS.toFixed(1)} s` : null,
    ),
    line(
      'Wave dir',
      w.waveDirDeg != null ? `${Math.round(w.waveDirDeg)}°` : null,
    ),
    line('Sea temp', w.seaTempC != null ? `${w.seaTempC.toFixed(1)} °C` : null),
    line('Fetched', w.fetchedAt),
    '',
  ].filter((x): x is string => x != null)
}

function parseWeatherMeta(raw: unknown): FoDiveWeather | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const opt = (v: unknown): number | null => {
    if (v == null || v === '') return null
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }
  const lat = opt(o.lat)
  const lon = opt(o.lon)
  if (lat == null || lon == null) return null
  return {
    lat,
    lon,
    tempC: opt(o.temp_c),
    windKmh: opt(o.wind_kmh),
    weatherCode: opt(o.weather_code),
    waveHeightM: opt(o.wave_height_m),
    wavePeriodS: opt(o.wave_period_s),
    waveDirDeg: opt(o.wave_dir_deg),
    seaTempC: opt(o.sea_temp_c),
    fetchedAt: typeof o.fetched_at === 'string' ? o.fetched_at : '',
    provider: 'open-meteo',
  }
}

function diveNoteContent(
  dive: Omit<FoDiveLog, 'path'> & { path?: string },
): string {
  const samplesYaml = dive.samples
    .map((s) => {
      const lines = [
        `  - time_sec: ${s.timeSec}`,
        `    depth_m: ${Number(s.depthM.toFixed(3))}`,
      ]
      if (s.tempC != null) lines.push(`    temp_c: ${Number(s.tempC.toFixed(2))}`)
      if (s.speedMps != null)
        lines.push(`    speed_mps: ${Number(s.speedMps.toFixed(3))}`)
      if (s.ascentRateMps != null)
        lines.push(`    ascent_rate_mps: ${Number(s.ascentRateMps.toFixed(3))}`)
      if (s.heartRateBpm != null) lines.push(`    heart_rate_bpm: ${s.heartRateBpm}`)
      if (s.sampleDtSec != null)
        lines.push(`    sample_dt_sec: ${Number(s.sampleDtSec.toFixed(3))}`)
      return lines.join('\n')
    })
    .join('\n')
  const spark = dive.samples
    .map((s) => `${s.timeSec}s/${s.depthM.toFixed(1)}m`)
    .join(', ')
  const fmtN = (v: number | null | undefined, digits = 2) =>
    v != null && Number.isFinite(v) ? Number(v.toFixed(digits)) : null
  return [
    '---',
    `fo_schema: ${FO_SCHEMA}`,
    'fo_type: dive_log',
    `fo_id: ${dive.id}`,
    `source: ${dive.source}`,
    `source_file: ${yamlEscape(dive.sourceFile)}`,
    `title: ${yamlEscape(dive.title)}`,
    `datetime: ${yamlEscape(dive.datetime)}`,
    `date: ${yamlDate(dive.date)}`,
    `duration_sec: ${Math.round(dive.durationSec)}`,
    `max_depth_m: ${Number(dive.maxDepthM.toFixed(3))}`,
    dive.avgDepthM != null
      ? `avg_depth_m: ${Number(dive.avgDepthM.toFixed(3))}`
      : null,
    dive.site ? `site: ${yamlEscape(dive.site)}` : 'site: null',
    dive.lat != null ? `lat: ${Number(dive.lat.toFixed(6))}` : 'lat: null',
    dive.lon != null ? `lon: ${Number(dive.lon.toFixed(6))}` : 'lon: null',
    dive.mode ? `mode: ${yamlEscape(dive.mode)}` : 'mode: null',
    dive.device ? `device: ${yamlEscape(dive.device)}` : 'device: null',
    dive.sampleRateHz != null
      ? `sample_rate_hz: ${fmtN(dive.sampleRateHz, 3)}`
      : 'sample_rate_hz: null',
    dive.avgSpeedMps != null
      ? `avg_speed_mps: ${fmtN(dive.avgSpeedMps, 3)}`
      : 'avg_speed_mps: null',
    dive.maxSpeedMps != null
      ? `max_speed_mps: ${fmtN(dive.maxSpeedMps, 3)}`
      : 'max_speed_mps: null',
    dive.avgTempC != null ? `avg_temp_c: ${fmtN(dive.avgTempC, 2)}` : 'avg_temp_c: null',
    dive.minTempC != null ? `min_temp_c: ${fmtN(dive.minTempC, 2)}` : 'min_temp_c: null',
    dive.maxTempC != null ? `max_temp_c: ${fmtN(dive.maxTempC, 2)}` : 'max_temp_c: null',
    dive.surfaceIntervalSec != null
      ? `surface_interval_sec: ${Math.round(dive.surfaceIntervalSec)}`
      : 'surface_interval_sec: null',
    dive.projectId ? `project_id: ${dive.projectId}` : 'project_id: null',
    dive.sessionId ? `session_id: ${dive.sessionId}` : 'session_id: null',
    `imported_at: ${yamlEscape(dive.importedAt)}`,
    ...weatherYaml(dive.weather),
    'samples:',
    samplesYaml || '  []',
    'tags:',
    '  - fo/dive-log',
    `  - fo/dive-${dive.source}`,
    dive.sessionId ? '  - fo/dive-linked' : null,
    dive.weather ? '  - fo/dive-weather' : null,
    '---',
    '',
    `# ${dive.title}`,
    '',
    `> ${dive.source.toUpperCase()} · ${dive.date} · max ${dive.maxDepthM.toFixed(1)} m · ${formatDuration(dive.durationSec)}`,
    '',
    '## Summary',
    '',
    `- Datetime: ${dive.datetime}`,
    `- Max depth: ${dive.maxDepthM.toFixed(2)} m`,
    dive.avgDepthM != null
      ? `- Avg depth: ${dive.avgDepthM.toFixed(2)} m`
      : null,
    `- Duration: ${formatDuration(dive.durationSec)} (${Math.round(dive.durationSec)} s)`,
    dive.sampleRateHz != null
      ? `- Sample rate: ${dive.sampleRateHz} Hz`
      : null,
    dive.avgSpeedMps != null
      ? `- Avg speed: ${dive.avgSpeedMps.toFixed(2)} m/s`
      : null,
    dive.maxSpeedMps != null
      ? `- Max speed: ${dive.maxSpeedMps.toFixed(2)} m/s`
      : null,
    dive.avgTempC != null ? `- Avg temp: ${dive.avgTempC.toFixed(1)} °C` : null,
    dive.minTempC != null && dive.maxTempC != null
      ? `- Temp range: ${dive.minTempC.toFixed(1)}–${dive.maxTempC.toFixed(1)} °C`
      : null,
    dive.surfaceIntervalSec != null
      ? `- Surface interval: ${formatDuration(dive.surfaceIntervalSec)}`
      : null,
    dive.site ? `- Site: ${dive.site}` : null,
    dive.lat != null && dive.lon != null
      ? `- Coords: ${dive.lat.toFixed(5)}, ${dive.lon.toFixed(5)}`
      : null,
    dive.mode ? `- Mode: ${dive.mode}` : null,
    dive.device ? `- Device: ${dive.device}` : null,
    `- Source file: ${dive.sourceFile}`,
    dive.projectId ? `- Project: ${dive.projectId}` : null,
    dive.sessionId ? `- Session: ${dive.sessionId}` : null,
    '',
    ...weatherBody(dive.weather),
    '## Key samples',
    '',
    spark || '_no samples_',
    '',
  ]
    .filter((line) => line != null)
    .join('\n')
}

export async function writeDiveLogNotes(
  app: App,
  dives: ParseResult['dives'],
  projectId: string | null,
  sessionId: string | null = null,
): Promise<FoDiveLog[] | null> {
  if (!licenseGate('writeDiveLog')) return null
  await ensureDiveLogFolders(app)
  const importedAt = new Date().toISOString()
  const out: FoDiveLog[] = []
  for (const d of dives) {
    const year = d.date.slice(0, 4) || 'unknown'
    const folder = `${FOLDERS.diveLogs}/${year}`
    await ensureFolder(app, folder)
    const base = sanitizeFileName(
      `${d.date} · ${d.source.toUpperCase()} · ${d.maxDepthM.toFixed(1)}m · ${d.title}`,
    )
    let path = `${folder}/${base}.md`
    let i = 2
    while (app.vault.getAbstractFileByPath(path)) {
      path = `${folder}/${base} · ${i}.md`
      i += 1
    }
    let lat = d.lat ?? null
    let lon = d.lon ?? null
    if (lat == null || lon == null) {
      const parsed = parseLatLonText(d.site)
      if (parsed) {
        lat = parsed.lat
        lon = parsed.lon
      }
    }
    const full: FoDiveLog = {
      ...d,
      lat,
      lon,
      weather: d.weather ?? null,
      path,
      projectId,
      sessionId,
      importedAt,
    }
    await withCacheSettled(app, path, () =>
      app.vault.create(path, diveNoteContent(full)),
    )
    // Best-effort Open-Meteo enrich right after import
    const enriched = await enrichDiveWeather(app, full).catch(() => null)
    out.push(enriched || full)
  }
  return out
}

/** Persist site / lat / lon onto dive note (keeps existing weather). */
export async function updateDiveLocation(
  app: App,
  dive: FoDiveLog,
  loc: { site: string | null; lat: number | null; lon: number | null },
): Promise<FoDiveLog | null> {
  if (!licenseGate('updateDiveSite')) return null
  if (!dive.path) {
    throw new Error('updateDiveLocation: dive note path is empty')
  }
  const next: FoDiveLog = {
    ...dive,
    site: loc.site,
    lat: loc.lat,
    lon: loc.lon,
  }
  const file = app.vault.getAbstractFileByPath(dive.path)
  if (!(file instanceof TFile)) {
    throw new Error(`updateDiveLocation: note not found: ${dive.path}`)
  }
  // Patch frontmatter only — avoid rewriting the whole samples body
  // (full rewrite was slow / easy to race with metadataCache).
  const meta = fm(file, app)
  // 值已经是对的了就不必再写：内容没变就不会有 changed 事件，
  // 干等兜底超时反而更慢。
  if (
    fmStr(meta?.site) === (loc.site ?? '') &&
    sameNumber(meta?.lat, loc.lat) &&
    sameNumber(meta?.lon, loc.lon)
  ) {
    return next
  }
  await withCacheSettled(app, file.path, () =>
    app.fileManager.processFrontMatter(file, (front: Record<string, unknown>) => {
      front.site = loc.site
      front.lat = loc.lat
      front.lon = loc.lon
    }),
  )
  return next
}

/**
 * Resolve typed place / "lat, lon", save location, then Open-Meteo enrich.
 */
export async function saveDiveLocationAndWeather(
  app: App,
  dive: FoDiveLog,
  siteText: string,
): Promise<FoDiveLog | null> {
  if (!licenseGate('saveSiteWeather')) return null
  const trimmed = siteText.trim()
  // Prefer already-saved GPS (map confirm) even when the place field is a
  // reverse-geocoded label that Nominatim cannot re-resolve.
  if (!trimmed && (dive.lat == null || dive.lon == null)) return null
  const parsed = trimmed ? parseLatLonText(trimmed) : null
  let lat = parsed?.lat ?? null
  let lon = parsed?.lon ?? null
  let site: string | null = trimmed || dive.site
  if (lat == null || lon == null) {
    if (
      dive.lat != null &&
      dive.lon != null &&
      Number.isFinite(dive.lat) &&
      Number.isFinite(dive.lon)
    ) {
      lat = dive.lat
      lon = dive.lon
      if (!site) site = `${lat.toFixed(5)}, ${lon.toFixed(5)}`
    } else {
      const coords = await resolveDiveCoords({
        lat: null,
        lon: null,
        site: trimmed || dive.site,
      })
      if (!coords) return null
      lat = coords.lat
      lon = coords.lon
    }
  }
  const located = await updateDiveLocation(app, dive, { site, lat, lon })
  if (!located) return null
  return (await enrichDiveWeather(app, located)) || located
}

/** Fetch Open-Meteo and persist onto dive note + in-memory log. */
export async function enrichDiveWeather(
  app: App,
  dive: FoDiveLog,
): Promise<FoDiveLog | null> {
  if (!licenseGate('enrichWeather')) return null
  const coords = await resolveDiveCoords({
    lat: dive.lat,
    lon: dive.lon,
    site: dive.site,
  })
  if (!coords) return null
  const weather = await fetchOpenMeteoWeather(
    coords.lat,
    coords.lon,
    dive.datetime || dive.date,
  )
  if (!weather) return null
  const next: FoDiveLog = {
    ...dive,
    lat: coords.lat,
    lon: coords.lon,
    weather,
  }
  if (!dive.path) return next
  const file = app.vault.getAbstractFileByPath(dive.path)
  if (!(file instanceof TFile)) return next
  await app.fileManager.processFrontMatter(file, (front: Record<string, unknown>) => {
    front.lat = coords.lat
    front.lon = coords.lon
    if (dive.site != null) front.site = dive.site
    front.weather = {
      provider: weather.provider,
      lat: weather.lat,
      lon: weather.lon,
      temp_c: weather.tempC,
      wind_kmh: weather.windKmh,
      weather_code: weather.weatherCode,
      wave_height_m: weather.waveHeightM,
      wave_period_s: weather.wavePeriodS,
      wave_dir_deg: weather.waveDirDeg,
      sea_temp_c: weather.seaTempC,
      fetched_at: weather.fetchedAt,
    }
  })
  return next
}

/** Persist project + session link on an existing dive-log note. */
export async function linkDiveLogNote(
  app: App,
  divePath: string,
  link: { projectId: string | null; sessionId: string | null },
): Promise<boolean> {
  if (!licenseGate('linkDiveLog')) return false
  const file = app.vault.getAbstractFileByPath(divePath)
  if (!(file instanceof TFile)) return false
  const meta = fm(file, app)
  if (!isReadableSchema(meta)) return false
  if (meta && meta.fo_type && meta.fo_type !== 'dive_log') return false
  const nextProject = link.projectId ?? ''
  const nextSession = link.sessionId ?? ''
  // 已经链成一样了就不必再写：内容没变就不会有 changed 事件，
  // 干等兜底超时反而更慢。
  if (
    fmStr(meta?.project_id) === nextProject &&
    fmStr(meta?.session_id) === nextSession
  ) {
    return true
  }
  await withCacheSettled(app, file.path, () =>
    app.fileManager.processFrontMatter(file, (front: Record<string, unknown>) => {
      front.project_id = nextProject
      front.session_id = nextSession
    }),
  )
  return true
}

/** Dives linked to a session id (and optionally same project). */
export function diveLogsForSession(
  logs: FoDiveLog[],
  sessionId: string,
): FoDiveLog[] {
  return logs.filter((d) => d.sessionId === sessionId)
}

/** Prefer same-date session in project; else active session. No blind first-session fallback. */
export function suggestSessionForDive(
  diveDate: string,
  sessions: { id: string; date: string; project_id: string }[],
  projectId: string | null,
  activeSessionId: string | null,
): string | null {
  const inProject = projectId
    ? sessions.filter((s) => s.project_id === projectId)
    : sessions
  const sameDay = inProject.find((s) => s.date === diveDate)
  if (sameDay) return sameDay.id
  if (activeSessionId && inProject.some((s) => s.id === activeSessionId)) {
    return activeSessionId
  }
  return null
}

function fm(file: TFile, app: App): Record<string, unknown> | undefined {
  return app.metadataCache.getFileCache(file)?.frontmatter
}

export function loadDiveLogs(app: App): FoDiveLog[] {
  const out: FoDiveLog[] = []
  for (const file of filesUnder(app, FOLDERS.diveLogs)) {
    const meta = fm(file, app)
    if (!isReadableSchema(meta)) {
      console.warn(
        `[freediving-os] 跳过 schema 过新的笔记: ${file.path} (${fmStr(meta?.fo_schema)})`,
      )
      continue
    }
    if (!meta || meta.fo_type !== 'dive_log') continue
    const samplesRaw = Array.isArray(meta.samples) ? meta.samples : []
    const optNum = (v: unknown): number | null => {
      if (v == null || v === '') return null
      const n = Number(v)
      return Number.isFinite(n) ? n : null
    }
    const samples: DiveSample[] = samplesRaw
      .map((s) => {
        const row = s as Record<string, unknown>
        return {
          timeSec: Number(row.time_sec) || 0,
          depthM: Number(row.depth_m) || 0,
          tempC: optNum(row.temp_c),
          speedMps: optNum(row.speed_mps),
          ascentRateMps: optNum(row.ascent_rate_mps),
          heartRateBpm: optNum(row.heart_rate_bpm),
          sampleDtSec: optNum(row.sample_dt_sec),
        }
      })
      .filter((s) => Number.isFinite(s.depthM))
    const timed = annotateSampleTiming(samples)
    const derived = statsFromSamples(timed)
    out.push({
      id: fmStr(meta.fo_id || file.basename),
      source: meta.source === 'fit' ? 'fit' : 'uddf',
      sourceFile: fmStr(meta.source_file || ''),
      title: fmStr(meta.title || file.basename),
      datetime: fmStr(meta.datetime || ''),
      date: fmDate(meta.date || ''),
      durationSec: Number(meta.duration_sec) || 0,
      maxDepthM: Number(meta.max_depth_m) || 0,
      avgDepthM:
        meta.avg_depth_m == null ? null : Number(meta.avg_depth_m),
      site: typeof meta.site === 'string' ? meta.site : null,
      lat: optNum(meta.lat),
      lon: optNum(meta.lon),
      mode: typeof meta.mode === 'string' ? meta.mode : null,
      device: typeof meta.device === 'string' ? meta.device : null,
      sampleRateHz: optNum(meta.sample_rate_hz) ?? derived.sampleRateHz,
      avgSpeedMps: optNum(meta.avg_speed_mps) ?? derived.avgSpeedMps,
      maxSpeedMps: optNum(meta.max_speed_mps) ?? derived.maxSpeedMps,
      avgTempC: optNum(meta.avg_temp_c) ?? derived.avgTempC,
      minTempC: optNum(meta.min_temp_c) ?? derived.minTempC,
      maxTempC: optNum(meta.max_temp_c) ?? derived.maxTempC,
      surfaceIntervalSec: optNum(meta.surface_interval_sec),
      weather: parseWeatherMeta(meta.weather),
      samples: timed,
      path: file.path,
      projectId:
        typeof meta.project_id === 'string' && meta.project_id
          ? meta.project_id
          : null,
      sessionId:
        typeof meta.session_id === 'string' && meta.session_id
          ? meta.session_id
          : null,
      importedAt: fmStr(meta.imported_at || ''),
    })
  }
  out.sort((a, b) =>
    (b.datetime || b.date).localeCompare(a.datetime || a.date),
  )
  return out
}

/** Delete the dive-log vault note (trash). Returns true if removed. */
export async function deleteDiveLogNote(
  app: App,
  divePath: string,
): Promise<boolean> {
  if (!licenseGate('deleteDiveLog')) return false
  const file = app.vault.getAbstractFileByPath(divePath)
  if (!(file instanceof TFile)) return false
  const meta = fm(file, app)
  if (!isReadableSchema(meta)) return false
  if (meta && meta.fo_type && meta.fo_type !== 'dive_log') return false
  await withDeleteSettled(app, divePath, () => app.fileManager.trashFile(file))
  return true
}
