/**
 * Desk paper canvas — Freediving water-ripple motion.
 * - 背景横线: soft ruled lines with gentle water undulation
 * - 动态效果: pointer-driven expanding water rings (no dust / no drifting labels)
 * - fo-plain-paper hides canvas; fo-motion-off freezes to a static frame
 */

export type FoPaperHandle = {
  canvas: HTMLCanvasElement
  destroy: () => void
  setEnabled: (on: boolean) => void
  invalidate: () => void
}

type Ripple = {
  x: number
  y: number
  born: number
  life: number
  maxR: number
  strength: number
}

const IDLE_MS = 15_000
const MAX_RIPPLES = 10
const LINE_PITCH = 14
const SAMPLE = 16

export function createFoDeskPaper(
  layer: HTMLElement,
  pointerTarget: HTMLElement,
  _readWords?: () => string[],
): FoPaperHandle {
  const doc = layer.ownerDocument
  const view = doc.defaultView
  // 用 Obsidian 的 DOM helper 建 canvas（跨 document 由 DOM 自动 adopt）。
  const canvas = createEl('canvas', {
    cls: 'fo-flow-paper-canvas',
    attr: { 'aria-hidden': 'true' },
  })
  layer.prepend(canvas)

  const context = canvas.getContext('2d')
  const systemCalm =
    typeof view?.matchMedia === 'function'
      ? view.matchMedia('(prefers-reduced-motion: reduce)')
      : null

  const state = {
    width: 0,
    height: 0,
    dpr: 1,
    frame: 0,
    lastTime: 0,
    visible: true,
    disposed: false,
    reduced: false,
  }

  let enabled = true
  let t = 0
  let mx = -1000
  let my = -1000
  let tx = -1000
  let ty = -1000
  let power = 0
  let targetPower = 0
  let lastActivity = performance.now()
  let lastSpawn = 0
  const ripples: Ripple[] = []

  const motionOff = () =>
    Boolean(
      doc.body?.classList.contains('fo-motion-off') ||
        doc.body?.classList.contains('fo-plain-paper') ||
        systemCalm?.matches,
    )

  const readPalette = () => {
    const styles = view?.getComputedStyle?.(
      layer.closest('.fo-os-root') || layer,
    )
    const read = (name: string, fallback: string) =>
      styles?.getPropertyValue?.(name)?.trim() || fallback
    return {
      line: read('--fo-flow-canvas-line', 'rgb(28 36 32 / 12%)'),
      ripple: read('--fo-flow-canvas-ripple', 'rgb(28 36 32 / 18%)'),
      ring: read('--fo-flow-canvas-ring', 'rgb(47 110 130 / 22%)'),
    }
  }

  /** Soft displacement from ambient wave + active ripples. */
  const displace = (x: number, y: number) => {
    let dy =
      Math.sin(x * 0.0018 + t * 0.55) * 5 +
      Math.cos(x * 0.004 + y * 0.002 - t * 0.28) * 3.5

    // Pointer proximity swell (gentle)
    if (power > 0.01) {
      const d = Math.hypot(x - mx, y - my)
      if (d < 220) {
        const f = ((220 - d) / 220) ** 2 * power
        dy += Math.sin(d * 0.045 - t * 3.2) * 10 * f
      }
    }

    // Expanding water rings bend the lines
    for (const r of ripples) {
      const age = (performance.now() - r.born) / r.life
      if (age < 0 || age > 1) continue
      const radius = r.maxR * age
      const d = Math.hypot(x - r.x, y - r.y)
      const band = 18
      const distToRing = Math.abs(d - radius)
      if (distToRing < band) {
        const fade = (1 - age) * r.strength
        const lobe = Math.cos((distToRing / band) * (Math.PI / 2))
        const radial = d > 0.001 ? (y - r.y) / d : 0
        dy += lobe * fade * 14 * radial
      }
    }
    return y + dy
  }

  const awake = () =>
    enabled && !state.reduced && performance.now() - lastActivity < IDLE_MS

  const canRun = () =>
    !state.disposed &&
    state.visible &&
    doc.visibilityState !== 'hidden' &&
    Boolean(context) &&
    state.width > 1 &&
    state.height > 1 &&
    !doc.body?.classList.contains('fo-plain-paper')

  const stop = () => {
    if (!state.frame || !view) return
    view.cancelAnimationFrame(state.frame)
    state.frame = 0
  }

  const spawnRipple = (x: number, y: number, strength = 1) => {
    const now = performance.now()
    if (now - lastSpawn < 90) return
    lastSpawn = now
    ripples.push({
      x,
      y,
      born: now,
      life: 1400 + Math.random() * 400,
      maxR: 120 + Math.random() * 100,
      strength: Math.min(1.2, strength),
    })
    while (ripples.length > MAX_RIPPLES) ripples.shift()
  }

  const pruneRipples = (now: number) => {
    for (let i = ripples.length - 1; i >= 0; i--) {
      if (now - ripples[i].born > ripples[i].life) ripples.splice(i, 1)
    }
  }

  const draw = (now: number, delta: number, animating: boolean) => {
    if (!context) return
    if (animating) {
      t += delta * 0.0007
      const k = 1 - Math.pow(0.9, delta / 16.667)
      mx += (tx - mx) * k
      my += (ty - my) * k
      power += (targetPower - power) * k
      if (power < 0.001 && targetPower === 0) power = 0
    } else {
      power = 0
    }
    pruneRipples(now)

    const colors = readPalette()
    const width = state.width
    const height = state.height
    context.clearRect(0, 0, width, height)

    // Soft water-ruled lines
    context.strokeStyle = colors.line
    context.lineWidth = 1
    context.beginPath()
    for (let by = -40; by < height + 40; by += LINE_PITCH) {
      for (let x = -SAMPLE; x <= width + SAMPLE; x += SAMPLE) {
        const y = displace(x, by)
        if (x === -SAMPLE) context.moveTo(x, y)
        else context.lineTo(x, y)
      }
    }
    context.stroke()

    // Expanding water rings (main motion language)
    for (const r of ripples) {
      const age = (now - r.born) / r.life
      if (age < 0 || age > 1) continue
      const radius = r.maxR * easeOut(age)
      const alpha = (1 - age) * 0.55 * r.strength
      context.beginPath()
      context.strokeStyle = colors.ring
      context.globalAlpha = alpha
      context.lineWidth = 1.25 + (1 - age) * 1.1
      context.arc(r.x, r.y, Math.max(1, radius), 0, Math.PI * 2)
      context.stroke()

      // Inner quieter ring
      if (age > 0.12) {
        const r2 = radius * 0.62
        context.beginPath()
        context.globalAlpha = alpha * 0.45
        context.lineWidth = 1
        context.strokeStyle = colors.ripple
        context.arc(r.x, r.y, Math.max(1, r2), 0, Math.PI * 2)
        context.stroke()
      }
    }
    context.globalAlpha = 1
  }

  const tick = (now: number) => {
    state.frame = 0
    if (!canRun()) return
    state.reduced = motionOff()
    const animating = awake() && !state.reduced
    const delta = state.lastTime ? Math.min(34, now - state.lastTime) : 16
    state.lastTime = animating ? now : 0
    draw(now, animating ? delta : 0, animating)
    // Keep animating while ripples live even if pointer idle briefly
    const hasRipples = ripples.some((r) => now - r.born < r.life)
    if ((animating || hasRipples) && canRun() && !state.reduced && view) {
      state.frame = view.requestAnimationFrame(tick)
    }
  }

  const invalidate = () => {
    if (
      !canRun() ||
      state.frame ||
      typeof view?.requestAnimationFrame !== 'function'
    )
      return
    state.frame = view.requestAnimationFrame(tick)
  }

  const resize = (
    rect: DOMRectReadOnly | { width: number; height: number },
  ) => {
    const width = Math.max(0, Math.round(rect.width))
    const height = Math.max(0, Math.round(rect.height))
    if (width < 2 || height < 2) return
    const dpr = Math.min(2, Math.max(1, view?.devicePixelRatio || 1))
    if (
      state.width === width &&
      state.height === height &&
      state.dpr === dpr
    )
      return
    state.width = width
    state.height = height
    state.dpr = dpr
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    context?.setTransform(dpr, 0, 0, dpr, 0, 0)
  }

  const resizeObserver =
    typeof view?.ResizeObserver === 'function'
      ? new view.ResizeObserver((entries) => {
          resize(entries[entries.length - 1].contentRect)
          stop()
          invalidate()
        })
      : null

  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === 'touch' || !awake() || state.reduced) return
    lastActivity = performance.now()
    const rect = canvas.getBoundingClientRect()
    tx = event.clientX - rect.left
    ty = event.clientY - rect.top
    targetPower = 1
    spawnRipple(tx, ty, 0.85)
    if (!state.frame) invalidate()
  }

  const onPointerDown = (event: PointerEvent) => {
    lastActivity = performance.now()
    if (state.reduced || !enabled) return
    const rect = canvas.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    tx = x
    ty = y
    targetPower = 1
    spawnRipple(x, y, 1.15)
    if (!state.frame) invalidate()
  }

  const onPointerLeave = () => {
    targetPower = 0
  }

  const onActivity = () => {
    lastActivity = performance.now()
    if (!state.frame) invalidate()
  }

  const onVisibility = () => {
    if (doc.visibilityState === 'hidden') stop()
    else invalidate()
  }

  const onCalm = () => {
    state.reduced = motionOff()
    stop()
    invalidate()
  }

  resizeObserver?.observe(layer)
  pointerTarget.addEventListener('pointermove', onPointerMove)
  pointerTarget.addEventListener('pointerdown', onPointerDown)
  pointerTarget.addEventListener('pointerleave', onPointerLeave)
  view?.addEventListener('wheel', onActivity, { passive: true })
  view?.addEventListener('keydown', onActivity, { passive: true })
  doc.addEventListener('visibilitychange', onVisibility)
  systemCalm?.addEventListener?.('change', onCalm)

  // Seed ripples so first paint / screenshots show water rings
  const seed = layer.getBoundingClientRect()
  resize(seed)
  mx = seed.width * 0.52
  my = seed.height * 0.4
  tx = mx
  ty = my
  power = 0.7
  targetPower = 0.7
  lastActivity = performance.now()
  const now = performance.now()
  ripples.push(
    {
      x: seed.width * 0.42,
      y: seed.height * 0.38,
      born: now - 280,
      life: 1600,
      maxR: 160,
      strength: 1,
    },
    {
      x: seed.width * 0.62,
      y: seed.height * 0.52,
      born: now - 80,
      life: 1500,
      maxR: 130,
      strength: 0.9,
    },
  )
  invalidate()

  return {
    canvas,
    setEnabled(on: boolean) {
      enabled = on
      if (!on) {
        stop()
        ripples.length = 0
        draw(performance.now(), 0, false)
      } else invalidate()
    },
    invalidate,
    destroy() {
      state.disposed = true
      stop()
      resizeObserver?.disconnect()
      pointerTarget.removeEventListener('pointermove', onPointerMove)
      pointerTarget.removeEventListener('pointerdown', onPointerDown)
      pointerTarget.removeEventListener('pointerleave', onPointerLeave)
      view?.removeEventListener('wheel', onActivity)
      view?.removeEventListener('keydown', onActivity)
      doc.removeEventListener('visibilitychange', onVisibility)
      systemCalm?.removeEventListener?.('change', onCalm)
      canvas.remove()
    },
  }
}

function easeOut(t: number) {
  return 1 - (1 - t) * (1 - t)
}
