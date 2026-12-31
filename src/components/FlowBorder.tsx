import { useEffect, useRef } from 'react'

/**
 * One line of light around a card, like a thread of water: its thickness swells and thins as
 * waves run along it, and it meanders very slightly. Drawn on a small canvas just outside the
 * card, so it never crosses the text. All borders share one animation loop, and only the ones
 * on screen are drawn.
 */

const GAP = 7          // px between the card's edge and the line
const PAD = 16         // canvas margin around the card (room for the line and its glow)
const RADIUS = 12      // the card's corner radius
const HOVER_SPEED = 1.2   // extra flow speed while hovered
const HOVER_RISE = 5      // how quickly it speeds up (per second, exponential)
const HOVER_FALL = 0.9    // seconds to settle back after the pointer leaves…
const FALL_CURVE = 4      // …front-loaded: most of the slowing happens right away

interface Border {
  canvas: HTMLCanvasElement
  w: number
  h: number
  dpr: number
  visible: boolean
  hover: number
  hoverTarget: number
  /** the hover amount when the pointer left, and the time since (-1 while hovered) */
  leaveFrom: number
  leaveT: number
  /** how far the waves have travelled: speed is integrated, so changing it never makes them jump */
  clock: number
}

const borders = new Set<Border>()
let raf = 0
let last = 0
const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

function tick(now: number) {
  raf = 0
  const dt = Math.min(0.05, (now - (last || now)) / 1000)
  last = now
  for (const b of borders) {
    if (b.hoverTarget > 0) {
      b.hover += (1 - b.hover) * (1 - Math.exp(-dt * HOVER_RISE))
    } else if (b.leaveT >= 0) {
      b.leaveT += dt
      const p = Math.min(1, b.leaveT / HOVER_FALL)
      b.hover = b.leaveFrom * Math.pow(1 - p, FALL_CURVE)
      if (p >= 1) b.leaveT = -1
    }
    b.clock += dt * (1 + b.hover * HOVER_SPEED)
    if (b.visible) draw(b)
  }
  if (borders.size && !reduced) raf = requestAnimationFrame(tick)
}

function start() {
  if (!raf && !reduced) {
    last = 0
    raf = requestAnimationFrame(tick)
  }
}

/** a point on the rounded rectangle at arc length `d`, with its outward normal */
function makePath(w: number, h: number, r: number) {
  const straightX = w - 2 * r
  const straightY = h - 2 * r
  const arc = (Math.PI / 2) * r
  const segs = [straightX, arc, straightY, arc, straightX, arc, straightY, arc]
  const total = segs.reduce((a, b) => a + b, 0)
  const at = (d: number): [number, number, number, number] => {
    d = ((d % total) + total) % total
    let i = 0
    while (d > segs[i]) d -= segs[i++]
    const corner = (cx: number, cy: number, a0: number) => {
      const a = a0 + d / r
      const nx = Math.cos(a), ny = Math.sin(a)
      return [cx + nx * r, cy + ny * r, nx, ny] as [number, number, number, number]
    }
    switch (i) {
      case 0: return [r + d, 0, 0, -1]
      case 1: return corner(w - r, r, -Math.PI / 2)
      case 2: return [w, r + d, 1, 0]
      case 3: return corner(w - r, h - r, 0)
      case 4: return [w - r - d, h, 0, 1]
      case 5: return corner(r, h - r, Math.PI / 2)
      case 6: return [0, h - r - d, -1, 0]
      default: return corner(r, r, Math.PI)
    }
  }
  return { at, total }
}

function draw(b: Border) {
  const ctx = b.canvas.getContext('2d')
  if (!ctx) return
  const { w, h, dpr } = b
  const cw = w + PAD * 2
  const ch = h + PAD * 2
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, cw, ch)

  // the line runs around a rectangle GAP outside the card
  const rw = w + GAP * 2
  const rh = h + GAP * 2
  const { at, total } = makePath(rw, rh, RADIUS + GAP)
  const n = Math.max(80, Math.round(total / 3))
  const hov = b.hover
  const tt = b.clock

  const outer: [number, number][] = []
  const inner: [number, number][] = []
  for (let i = 0; i <= n; i++) {
    const s = i / n
    const [x, y, nx, ny] = at(s * total)
    // waves of thickness travel along the line at different speeds; where they meet it swells
    const wave =
      0.55 * Math.sin(Math.PI * 2 * (3 * s) - tt * 1.1) +
      0.3 * Math.sin(Math.PI * 2 * (5 * s) + tt * 0.7 + 1.3) +
      0.15 * Math.sin(Math.PI * 2 * (11 * s) - tt * 1.9 + 0.4)
    const k = Math.pow(0.5 + 0.5 * wave, 1.7)
    const width = 0.6 + (4.4 + hov * 1.6) * k
    // a gentle meander, like the surface of running water
    const drift = Math.sin(Math.PI * 2 * (4 * s) + tt * 0.9) * 0.8 + Math.sin(Math.PI * 2 * (9 * s) - tt * 1.4) * 0.35
    const px = x - GAP + PAD + nx * drift
    const py = y - GAP + PAD + ny * drift
    outer.push([px + nx * width / 2, py + ny * width / 2])
    inner.push([px - nx * width / 2, py - ny * width / 2])
  }
  const band = (a: [number, number][], c: [number, number][]) => {
    ctx.beginPath()
    ctx.moveTo(a[0][0], a[0][1])
    for (let i = 1; i < a.length; i++) ctx.lineTo(a[i][0], a[i][1])
    for (let i = c.length - 1; i >= 0; i--) ctx.lineTo(c[i][0], c[i][1])
    ctx.closePath()
    ctx.fill()
  }

  // the line: pale gold, with a soft glow around it
  const grad = ctx.createLinearGradient(0, 0, cw, ch)
  grad.addColorStop(0, '#fff3cf')
  grad.addColorStop(0.5, '#f1c56f')
  grad.addColorStop(1, '#ffe8b0')
  ctx.fillStyle = grad
  ctx.shadowColor = 'rgba(255, 186, 90, 0.85)'
  ctx.shadowBlur = (7 + hov * 5) * dpr
  band(outer, inner)
  ctx.shadowBlur = 0
}

export function FlowBorder() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const host = canvas?.parentElement
    if (!canvas || !host) return
    const b: Border = { canvas, w: 1, h: 1, dpr: 1, visible: false, hover: 0, hoverTarget: 0, leaveFrom: 0, leaveT: -1, clock: Math.random() * 20 }
    const size = () => {
      b.w = host.offsetWidth
      b.h = host.offsetHeight
      b.dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round((b.w + PAD * 2) * b.dpr)
      canvas.height = Math.round((b.h + PAD * 2) * b.dpr)
      draw(b)
    }
    const ro = new ResizeObserver(size)
    ro.observe(host)
    const io = new IntersectionObserver(([e]) => {
      b.visible = e.isIntersecting
    })
    io.observe(canvas)
    const enter = () => {
      b.hoverTarget = 1
      b.leaveT = -1
    }
    const leave = () => {
      b.hoverTarget = 0
      b.leaveFrom = b.hover
      b.leaveT = 0
    }
    host.addEventListener('pointerenter', enter)
    host.addEventListener('pointerleave', leave)
    borders.add(b)
    size()
    start()
    return () => {
      ro.disconnect()
      io.disconnect()
      host.removeEventListener('pointerenter', enter)
      host.removeEventListener('pointerleave', leave)
      borders.delete(b)
    }
  }, [])

  return <canvas ref={ref} className="flow-border" aria-hidden="true" />
}
