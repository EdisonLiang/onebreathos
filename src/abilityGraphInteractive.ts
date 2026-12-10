import type { AbilityGraph } from './abilityGraph'

export type AbilityGraphInteractionHandle = {
  destroy: () => void
}

type NodeState = {
  id: string
  homeX: number
  homeY: number
  x: number
  y: number
  r: number
  phase: number
  freq: number
  el: SVGGElement
  dot: SVGCircleElement
  ring: SVGCircleElement | null
  lv: SVGTextElement
  label: SVGTextElement
}

/**
 * Bind drift · drag · pan · zoom on an ability-graph stage.
 * Drift pauses under fo-motion-off / prefers-reduced-motion; drag/zoom/pan stay.
 */
export function bindAbilityGraphInteraction(
  stage: HTMLElement,
  graph: AbilityGraph,
  opts?: { motionOff?: () => boolean },
): AbilityGraphInteractionHandle {
  const svg = stage.querySelector(
    '.fo-ability-graph-svg',
  ) as SVGSVGElement | null
  const world = stage.querySelector('.fo-ag-world') as SVGGElement | null
  if (!svg || !world) {
    return { destroy: () => undefined }
  }

  const nodes: NodeState[] = []
  svg.querySelectorAll<SVGGElement>('.fo-ag-node').forEach((el, i) => {
    const id = el.getAttribute('data-ability-id') || `n${i}`
    const homeX = Number(el.getAttribute('data-x')) || 0
    const homeY = Number(el.getAttribute('data-y')) || 0
    const r = Number(el.getAttribute('data-r')) || 16
    const dot = el.querySelector('.fo-ag-dot') as SVGCircleElement
    const ring = el.querySelector('.fo-ag-ring') as SVGCircleElement | null
    const lv = el.querySelector('.fo-ag-lv') as SVGTextElement
    const label = el.querySelector('.fo-ag-label') as SVGTextElement
    if (!dot || !lv || !label) return
    nodes.push({
      id,
      homeX,
      homeY,
      x: homeX,
      y: homeY,
      r,
      phase: (i * 1.7) % (Math.PI * 2),
      freq: 0.55 + (i % 5) * 0.08,
      el,
      dot,
      ring,
      lv,
      label,
    })
  })

  const edges = [
    ...svg.querySelectorAll<SVGLineElement>('.fo-ag-edge'),
  ].map((line) => ({
    line,
    from: line.getAttribute('data-from') || '',
    to: line.getAttribute('data-to') || '',
  }))

  let panX = 0
  let panY = 0
  let zoom = 1
  const ZOOM_MIN = 0.55
  const ZOOM_MAX = 2.4
  const AMP = 3.2

  let raf = 0
  let alive = true
  let dragNode: NodeState | null = null
  let panning = false
  let lastClientX = 0
  let lastClientY = 0
  let pointerId: number | null = null

  const byId = () => new Map(nodes.map((n) => [n.id, n]))

  const applyWorld = () => {
    world.setAttribute(
      'transform',
      `translate(${panX.toFixed(2)},${panY.toFixed(2)}) scale(${zoom.toFixed(4)})`,
    )
  }

  const paintNode = (n: NodeState) => {
    n.dot.setAttribute('cx', String(n.x))
    n.dot.setAttribute('cy', String(n.y))
    if (n.ring) {
      n.ring.setAttribute('cx', String(n.x))
      n.ring.setAttribute('cy', String(n.y))
    }
    n.lv.setAttribute('x', String(n.x))
    n.lv.setAttribute('y', String(n.y + 4))
    n.label.setAttribute('x', String(n.x))
    n.label.setAttribute('y', String(n.y + n.r + 14))
    n.el.setAttribute('data-x', String(n.x))
    n.el.setAttribute('data-y', String(n.y))
  }

  const paintEdges = () => {
    const map = byId()
    for (const e of edges) {
      const a = map.get(e.from)
      const b = map.get(e.to)
      if (!a || !b) continue
      e.line.setAttribute('x1', String(a.x))
      e.line.setAttribute('y1', String(a.y))
      e.line.setAttribute('x2', String(b.x))
      e.line.setAttribute('y2', String(b.y))
    }
  }

  const svgPoint = (clientX: number, clientY: number) => {
    const pt = svg.createSVGPoint()
    pt.x = clientX
    pt.y = clientY
    const ctm = svg.getScreenCTM()
    if (!ctm) return { x: 0, y: 0 }
    const p = pt.matrixTransform(ctm.inverse())
    // undo world transform → graph space
    return {
      x: (p.x - panX) / zoom,
      y: (p.y - panY) / zoom,
    }
  }

  const tick = (t: number) => {
    if (!alive) return
    if (!stage.isConnected) {
      destroy()
      return
    }
    const motionOff =
      opts?.motionOff?.() ||
      document.body.classList.contains('fo-motion-off') ||
      !!stage.closest('.fo-motion-off') ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    if (!dragNode && !motionOff) {
      const sec = t / 1000
      for (const n of nodes) {
        n.x = n.homeX + Math.sin(sec * n.freq + n.phase) * AMP
        n.y = n.homeY + Math.cos(sec * n.freq * 0.87 + n.phase) * AMP * 0.85
        paintNode(n)
      }
      paintEdges()
    }
    raf = requestAnimationFrame(tick)
  }

  const onPointerDown = (ev: PointerEvent) => {
    const target = ev.target as Element | null
    const nodeEl = target?.closest?.('.fo-ag-node') as SVGGElement | null
    if (nodeEl) {
      const n = nodes.find(
        (x) => x.id === nodeEl.getAttribute('data-ability-id'),
      )
      if (!n) return
      dragNode = n
      panning = false
      pointerId = ev.pointerId
      stage.setPointerCapture(ev.pointerId)
      nodeEl.style.cursor = 'grabbing'
      stage.classList.add('is-dragging-node')
      ev.preventDefault()
      return
    }
    // pan canvas
    panning = true
    dragNode = null
    pointerId = ev.pointerId
    lastClientX = ev.clientX
    lastClientY = ev.clientY
    stage.setPointerCapture(ev.pointerId)
    stage.classList.add('is-panning')
    ev.preventDefault()
  }

  const onPointerMove = (ev: PointerEvent) => {
    if (pointerId != null && ev.pointerId !== pointerId) return
    if (dragNode) {
      const p = svgPoint(ev.clientX, ev.clientY)
      dragNode.homeX = p.x
      dragNode.homeY = p.y
      dragNode.x = p.x
      dragNode.y = p.y
      paintNode(dragNode)
      paintEdges()
      return
    }
    if (panning) {
      const dx = ev.clientX - lastClientX
      const dy = ev.clientY - lastClientY
      lastClientX = ev.clientX
      lastClientY = ev.clientY
      // convert screen px → svg user units roughly via viewBox width
      const rect = svg.getBoundingClientRect()
      const sx = graph.width / Math.max(1, rect.width)
      const sy = graph.height / Math.max(1, rect.height)
      panX += dx * sx
      panY += dy * sy
      applyWorld()
    }
  }

  const endPointer = (ev: PointerEvent) => {
    if (pointerId != null && ev.pointerId !== pointerId) return
    if (dragNode) {
      dragNode.el.style.cursor = 'grab'
    }
    dragNode = null
    panning = false
    pointerId = null
    stage.classList.remove('is-dragging-node', 'is-panning')
    try {
      stage.releasePointerCapture(ev.pointerId)
    } catch {
      /* ignore */
    }
  }

  const onWheel = (ev: WheelEvent) => {
    ev.preventDefault()
    const factor = ev.deltaY > 0 ? 0.92 : 1.08
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom * factor))
    // zoom toward cursor
    const rect = svg.getBoundingClientRect()
    const sx = graph.width / Math.max(1, rect.width)
    const sy = graph.height / Math.max(1, rect.height)
    const mx = (ev.clientX - rect.left) * sx
    const my = (ev.clientY - rect.top) * sy
    const wx = (mx - panX) / zoom
    const wy = (my - panY) / zoom
    zoom = next
    panX = mx - wx * zoom
    panY = my - wy * zoom
    applyWorld()
    syncZoomLabel()
  }

  const toolbar = stage.parentElement?.querySelector(
    '.fo-ability-graph-tools',
  ) as HTMLElement | null
  const zoomLabel = toolbar?.querySelector(
    '[data-fo-graph-zoom]',
  ) as HTMLElement | null

  const syncZoomLabel = () => {
    if (zoomLabel) zoomLabel.textContent = `${Math.round(zoom * 100)}%`
  }

  const zoomBy = (factor: number) => {
    const cx = graph.width / 2
    const cy = graph.height / 2
    const wx = (cx - panX) / zoom
    const wy = (cy - panY) / zoom
    zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom * factor))
    panX = cx - wx * zoom
    panY = cy - wy * zoom
    applyWorld()
    syncZoomLabel()
  }

  const resetView = () => {
    panX = 0
    panY = 0
    zoom = 1
    for (const n of nodes) {
      // keep dragged homes; only reset camera
    }
    applyWorld()
    syncZoomLabel()
  }

  const onZoomIn = () => zoomBy(1.15)
  const onZoomOut = () => zoomBy(1 / 1.15)
  const onReset = () => resetView()

  toolbar
    ?.querySelector('[data-fo-graph-zoom-in]')
    ?.addEventListener('click', onZoomIn)
  toolbar
    ?.querySelector('[data-fo-graph-zoom-out]')
    ?.addEventListener('click', onZoomOut)
  toolbar
    ?.querySelector('[data-fo-graph-reset]')
    ?.addEventListener('click', onReset)

  stage.addEventListener('pointerdown', onPointerDown)
  stage.addEventListener('pointermove', onPointerMove)
  stage.addEventListener('pointerup', endPointer)
  stage.addEventListener('pointercancel', endPointer)
  stage.addEventListener('wheel', onWheel, { passive: false })

  applyWorld()
  syncZoomLabel()
  raf = requestAnimationFrame(tick)

  function destroy() {
    alive = false
    cancelAnimationFrame(raf)
    stage.removeEventListener('pointerdown', onPointerDown)
    stage.removeEventListener('pointermove', onPointerMove)
    stage.removeEventListener('pointerup', endPointer)
    stage.removeEventListener('pointercancel', endPointer)
    stage.removeEventListener('wheel', onWheel)
    toolbar
      ?.querySelector('[data-fo-graph-zoom-in]')
      ?.removeEventListener('click', onZoomIn)
    toolbar
      ?.querySelector('[data-fo-graph-zoom-out]')
      ?.removeEventListener('click', onZoomOut)
    toolbar
      ?.querySelector('[data-fo-graph-reset]')
      ?.removeEventListener('click', onReset)
  }

  return { destroy }
}
