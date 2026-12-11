/**
 * Feeling-pool float field — 一息 inspiration 悬浮场 viscous parting
 * (DISTURB_RADIUS 110 + spring return on star dust / rings) ported to FO.
 * Keeps FO warm paper, ring attract, BR legend, filled-only unlabeled rings.
 * Motion-respecting (`prefers-reduced-motion` / `.fo-motion-off`).
 */
import type { FoFeeling } from './types'

export type FeelingFieldState = '记下' | '在想' | '用上' | '放一放'

export type FeelingPoolFieldHandle = {
  destroy: () => void
  pause: () => void
  resume: () => void
}

type Particle = {
  x: number
  y: number
  r: number
  a: number
  vx: number
  vy: number
  ox: number
  oy: number
  ovx: number
  ovy: number
}

type Ring = Particle & {
  state: FeelingFieldState
  seed: number
  swing: number
  id?: string
  label?: string
}

const ATTRACT_RADIUS = 112
const STICK_RADIUS = 26
const HOVER_PAD = 12
/** 一息 悬浮场：指针拨动半径（往外推，弹簧拉回）. */
const DISTURB_RADIUS = 110
const ALL_STATES: FeelingFieldState[] = ['记下', '在想', '用上', '放一放']

function hashUnit(id: string, salt: number): number {
  let h = salt * 2654435761
  for (let i = 0; i < id.length; i++) h = (h ^ id.charCodeAt(i) * 974_411) >>> 0
  return (h % 10_000) / 10_000
}

function reducedMotion(host: HTMLElement): boolean {
  if (host.closest('.fo-motion-off')) return true
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)
}

export function bindFeelingPoolField(
  host: HTMLElement,
  feelings: FoFeeling[],
  opts?: { motion?: boolean },
): FeelingPoolFieldHandle {
  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls: string,
    attrs?: Record<string, string>,
  ) => {
    const node = document.createElement(tag)
    if (cls) node.className = cls
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
    }
    host.appendChild(node)
    return node
  }

  const canvas = el('canvas', 'fo-pool-field-canvas', { 'aria-hidden': 'true' })
  // Float rings have no status text; corner legend is the visual key only.
  const tip = el('div', 'fo-pool-field-tip')
  const legend = el('div', 'fo-pool-legend', { 'data-fo-pool-legend': '1' })
  const legendItems: { state: FeelingFieldState; label: string; cls: string }[] =
    [
      { state: '记下', label: '记下', cls: 'is-inbox' },
      { state: '在想', label: '在想', cls: 'is-think' },
      { state: '用上', label: '用上', cls: 'is-used' },
      { state: '放一放', label: '放一放', cls: 'is-later' },
    ]
  for (const item of legendItems) {
    const chip = document.createElement('span')
    chip.className = `fo-pool-legend-item ${item.cls}`
    chip.setAttribute('data-fo-pool-state', item.state)
    const dot = document.createElement('span')
    dot.className = 'fo-pool-legend-dot'
    dot.setAttribute('aria-hidden', 'true')
    const lab = document.createElement('span')
    lab.textContent = item.label
    chip.appendChild(dot)
    chip.appendChild(lab)
    legend.appendChild(chip)
  }

  let seed = 1_234_567
  const rnd = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }

  // 一息 dust: 260 motes, same radius/alpha/drift
  const dust: Particle[] = Array.from({ length: 260 }, () => ({
    x: rnd(),
    y: rnd(),
    r: 0.5 + rnd() * 1.2,
    a: 0.1 + rnd() * 0.25,
    vx: (rnd() - 0.5) * 0.00012,
    vy: (rnd() - 0.5) * 0.00012,
    ox: 0,
    oy: 0,
    ovx: 0,
    ovy: 0,
  }))

  // Only feelings with content — no empty ambient / placeholder rings.
  const filled = feelings.filter((f) => String(f.text || '').trim().length > 0)
  const actors: Ring[] = filled.slice(0, 48).map((f) => {
    const id = f.id || f.path
    return {
      id,
      label: f.text.slice(0, 24),
      state: f.status,
      x: 0.06 + hashUnit(id, 11) * 0.88,
      y: 0.14 + hashUnit(id, 29) * 0.72,
      vx: (hashUnit(id, 3) < 0.5 ? -1 : 1) * 0.00003,
      vy: (hashUnit(id, 5) < 0.5 ? -1 : 1) * 0.000025,
      r: 5 + Math.min(3, f.text.length / 16),
      a: 1,
      seed: hashUnit(id, 37) * Math.PI * 2,
      swing: 1,
      ox: 0,
      oy: 0,
      ovx: 0,
      ovy: 0,
    }
  })

  let ctx: CanvasRenderingContext2D | null = null
  let width = 0
  let height = 0
  let raf = 0
  let disposed = false
  let paused = false
  let last = 0
  let fieldClock = 0
  let pointer: { x: number; y: number; vx: number; vy: number } | null = null
  let hover: Ring | null = null
  /** Current attract target — retargeted every frame to nearest under/near cursor. */
  let locked: Ring | null = null
  const motionOn = opts?.motion !== false

  const palette = () => {
    const style = getComputedStyle(host)
    return {
      ink: style.getPropertyValue('--fo-ink').trim() || '#1c2420',
      red: style.getPropertyValue('--fo-accent').trim() || '#c0392b',
      paper: style.getPropertyValue('--fo-paper').trim() || '#f7f4ee',
    }
  }

  const ringXY = (ring: Ring) => ({
    x: ring.x * width + ring.ox,
    y: ring.y * height + ring.oy,
  })

  /**
   * Always pick the nearest ring under the cursor (or nearest in attract radius).
   * No sticky hold — hovering another ring immediately drops the previous target.
   */
  const pickAttractTarget = (pool: Ring[]): Ring | null => {
    if (!pointer || !pool.length) {
      locked = null
      return null
    }
    let under: Ring | null = null
    let underD = Infinity
    let near: Ring | null = null
    let nearD = Infinity
    for (const ring of pool) {
      const p = ringXY(ring)
      const d = Math.hypot(pointer.x - p.x, pointer.y - p.y)
      const hit = ring.r + HOVER_PAD
      if (d <= hit && d < underD) {
        under = ring
        underD = d
      }
      if (d <= ATTRACT_RADIUS && d < nearD) {
        near = ring
        nearD = d
      }
    }
    locked = under || near
    return locked
  }

  /** Soft pull for the single current nearest ring (FO ritual keep). */
  const attract = (item: Particle, x: number, y: number): boolean => {
    if (!pointer) return false
    const dx = pointer.x - x
    const dy = pointer.y - y
    const distance = Math.hypot(dx, dy)
    if (distance > ATTRACT_RADIUS) return false
    if (distance < 0.01) return true
    const proximity = Math.max(0, (ATTRACT_RADIUS - distance) / ATTRACT_RADIUS)
    const speed = Math.min(1, Math.hypot(pointer.vx, pointer.vy) / 20)
    const pull =
      proximity * (0.26 + speed * 0.16) * (distance < STICK_RADIUS ? 1.25 : 0.9)
    item.ovx += (dx / distance) * pull
    item.ovy += (dy / distance) * pull
    if (distance < STICK_RADIUS) {
      const targetOx = pointer.x - (x - item.ox)
      const targetOy = pointer.y - (y - item.oy)
      item.ox += (targetOx - item.ox) * 0.11
      item.oy += (targetOy - item.oy) * 0.11
      item.ovx *= 0.8
      item.ovy *= 0.8
      return true
    }
    return false
  }

  /**
   * 一息：指针拨动 — 110px 以内往外推，推的力气看指针划得多快；
   * 拨开的东西由 spring 拉回原位（粘性 / 「鳖精」手感）.
   */
  const disturb = (item: Particle, x: number, y: number, weight: number) => {
    if (!pointer || !weight) return
    const dx = x - pointer.x
    const dy = y - pointer.y
    const distance = Math.hypot(dx, dy)
    if (distance > DISTURB_RADIUS || distance < 0.01) return
    const speed = Math.min(1.6, Math.hypot(pointer.vx, pointer.vy) / 14)
    const push =
      ((DISTURB_RADIUS - distance) / DISTURB_RADIUS) *
      (0.4 + speed) *
      weight *
      1.5
    item.ovx += (dx / distance) * push
    item.ovy += (dy / distance) * push
  }

  /** 一息 spring — sticky liquid return + max displace 56. */
  const spring = (item: Particle) => {
    item.ovx = (item.ovx - item.ox * 0.06) * 0.86
    item.ovy = (item.ovy - item.oy * 0.06) * 0.86
    item.ox += item.ovx
    item.oy += item.ovy
    const away = Math.hypot(item.ox, item.oy)
    if (away > 56) {
      item.ox *= 56 / away
      item.oy *= 56 / away
    }
  }

  const bounce = (item: Particle) => {
    if ((item.x < 0.04 && item.vx < 0) || (item.x > 0.96 && item.vx > 0))
      item.vx *= -1
    if ((item.y < 0.1 && item.vy < 0) || (item.y > 0.9 && item.vy > 0))
      item.vy *= -1
  }

  const sway = (seed: number, amount = 1) => {
    if (reducedMotion(host) || !motionOn) return { x: 0, y: 0 }
    return {
      x: Math.sin(fieldClock * 0.00034 + seed) * 10 * amount,
      y: Math.cos(fieldClock * 0.00029 + seed * 2) * 7 * amount,
    }
  }

  const drawRing = (
    x: number,
    y: number,
    radius: number,
    state: FeelingFieldState,
    colors: ReturnType<typeof palette>,
    isHover: boolean,
  ) => {
    if (!ctx) return
    ctx.globalAlpha = state === '放一放' ? 0.55 : 0.86
    ctx.lineWidth = 1.2
    ctx.strokeStyle = colors.ink
    ctx.fillStyle = colors.ink
    ctx.setLineDash(isHover ? [3, 3] : [])
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    if (state === '用上') ctx.fill()
    else ctx.stroke()
    if (state === '在想') {
      ctx.beginPath()
      ctx.arc(x, y, 1.3, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.setLineDash([])
    if (isHover) {
      ctx.globalAlpha = 1
      ctx.lineWidth = 1
      ctx.strokeStyle = colors.red
      ctx.beginPath()
      ctx.arc(x, y, radius + 6, 0, Math.PI * 2)
      ctx.stroke()
    }
  }

  const resize = () => {
    const rect = host.getBoundingClientRect()
    width = Math.max(0, Math.round(rect.width))
    height = Math.max(0, Math.round(rect.height))
    if (width < 2 || height < 2) return
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
    ctx = canvas.getContext('2d')
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0)
  }

  const draw = (step: boolean) => {
    if (!ctx || width < 2 || height < 2) return
    const colors = palette()
    const moving = step && !reducedMotion(host) && motionOn && !paused
    ctx.clearRect(0, 0, width, height)

    ctx.fillStyle = colors.ink
    for (const particle of dust) {
      if (step) {
        particle.x = (particle.x + particle.vx + 1) % 1
        particle.y = (particle.y + particle.vy + 1) % 1
      }
      if (moving) {
        disturb(
          particle,
          particle.x * width + particle.ox,
          particle.y * height + particle.oy,
          0.9,
        )
        spring(particle)
      }
      ctx.globalAlpha = particle.a
      ctx.beginPath()
      ctx.arc(
        particle.x * width + particle.ox,
        particle.y * height + particle.oy,
        particle.r,
        0,
        Math.PI * 2,
      )
      ctx.fill()
    }

    // Attract / draw only content rings (no empty ambient slots).
    const attractPool = actors
    const target =
      step && moving ? pickAttractTarget(attractPool) : locked && pointer ? locked : null
    if (!pointer) locked = null

    hover = null
    for (const actor of actors) {
      const baseX = actor.x * width
      const baseY = actor.y * height
      const near =
        pointer && Math.hypot(pointer.x - baseX, pointer.y - baseY) < 90
      if (step && moving) {
        actor.swing += ((near ? 0 : 1) - actor.swing) * 0.08
      }
      const s = sway(actor.seed, actor.swing)
      const onIt =
        pointer &&
        Math.hypot(
          pointer.x - (baseX + actor.ox + s.x),
          pointer.y - (baseY + actor.oy + s.y),
        ) <
          actor.r + 8

      if (step && moving) {
        // 一息: 指着时不漂；否则慢漂 + bounce
        if (!near) {
          actor.x += actor.vx
          actor.y += actor.vy
          bounce(actor)
        }
        let stuck = false
        if (actor === target) {
          stuck = attract(actor, baseX + actor.ox, baseY + actor.oy)
        }
        // 一息: 指针正停在这个圈上：不躲 (weight 0)；否则 0.7 拨开
        if (!stuck) {
          disturb(actor, baseX + actor.ox, baseY + actor.oy, onIt ? 0 : 0.7)
        }
        spring(actor)
      }

      const x = actor.x * width + actor.ox + s.x
      const y = actor.y * height + actor.oy + s.y
      const isHover = actor === target
      if (isHover) hover = actor
      drawRing(x, y, actor.r, actor.state, colors, isHover)
    }

    if (pointer) {
      pointer.vx *= 0.8
      pointer.vy *= 0.8
    }

    // Never show status words on the float canvas — tip = feeling text only.
    const tipLabel =
      hover?.label &&
      !ALL_STATES.includes(hover.label as FeelingFieldState)
        ? hover.label
        : ''
    if (hover && tipLabel) {
      tip.textContent = tipLabel
      tip.classList.add('is-on')
      const hx = hover.x * width + hover.ox
      const hy = hover.y * height + hover.oy
      const placeBelow = hy < 44
      tip.classList.toggle('is-below', placeBelow)
      tip.style.left = `${hx}px`
      tip.style.top = `${hy}px`
      const tipW = tip.offsetWidth || 160
      const half = tipW / 2
      const clampedX = Math.min(width - half - 6, Math.max(half + 6, hx))
      tip.style.left = `${clampedX}px`
    } else {
      tip.classList.remove('is-on', 'is-below')
      tip.textContent = ''
    }

    ctx.globalAlpha = 1
  }

  const tick = (now: number) => {
    raf = 0
    if (disposed) return
    const delta = last ? Math.min(50, now - last) : 16.667
    last = now
    const animate = !paused && motionOn && !reducedMotion(host)
    if (animate) fieldClock += delta
    draw(animate)
    if (animate) raf = requestAnimationFrame(tick)
  }

  const kick = () => {
    if (disposed || raf) return
    raf = requestAnimationFrame(tick)
  }

  const onPointerMove = (ev: PointerEvent) => {
    if (ev.pointerType === 'touch') return
    const rect = canvas.getBoundingClientRect()
    const x = ev.clientX - rect.left
    const y = ev.clientY - rect.top
    if (pointer) {
      pointer.vx = x - pointer.x
      pointer.vy = y - pointer.y
      pointer.x = x
      pointer.y = y
    } else {
      pointer = { x, y, vx: 0, vy: 0 }
    }
    kick()
  }
  const onPointerLeave = () => {
    pointer = null
    locked = null
    tip.classList.remove('is-on')
    draw(false)
  }

  resize()
  draw(false)
  kick()

  const ro = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => {
        resize()
        kick()
      })
    : null
  ro?.observe(host)
  host.addEventListener('pointermove', onPointerMove)
  host.addEventListener('pointerleave', onPointerLeave)

  return {
    destroy() {
      disposed = true
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      ro?.disconnect()
      host.removeEventListener('pointermove', onPointerMove)
      host.removeEventListener('pointerleave', onPointerLeave)
      canvas.remove()
      tip.remove()
      legend.remove()
    },
    pause() {
      paused = true
    },
    resume() {
      paused = false
      kick()
    },
  }
}
