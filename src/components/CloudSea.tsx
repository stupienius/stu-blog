import { memo, useId } from 'react'
import type { CSSProperties } from 'react'
import './CloudSea.css'

/**
 * Auspicious clouds (祥雲) painted in ink.
 *
 * Each cloud is a domed cluster of round lobes with one long tapering tail, left as bare paper
 * inside a dry-brush outline. Curls wind inside the lobes and a line runs out along the tail, all
 * with ragged, broken brush edges. A mottled grey wash bleeds out beneath each cloud, and each
 * lobe darkens toward its lower edge where the ink pools. Far clouds (low tone) are paler, as in
 * a landscape painting. The tail always trails the motion.
 *
 * - `cover`: the page is buried under stacked rows of clouds, each sliding left or right.
 * - `parting`: the cover clouds slide out to the nearer side; clouds behind the statue fade in
 *   and keep crossing the screen (the back layer sits under the statue's canvas).
 */

export type CloudPhase = 'cover' | 'parting' | 'done'

// ---------- deterministic randomness ----------
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---------- shape ----------
// drawn with the tail to the right; flipped when the cloud moves right
type Pt = [number, number]
interface Lobe { cx: number; cy: number; r: number }
interface Shape {
  vb: [number, number, number, number]
  lobes: Lobe[]
  base: { x0: number; x1: number; y: number; h: number }
  tail: string
  strokes: string[]
}

const f = (n: number) => n.toFixed(2)

/** A filled brush stroke along `pts`, `width(t)` wide at each point (t = 0…1). */
function ribbon(pts: Pt[], width: (t: number) => number) {
  const left: string[] = []
  const right: string[] = []
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)]
    const b = pts[Math.min(pts.length - 1, i + 1)]
    let nx = -(b[1] - a[1])
    let ny = b[0] - a[0]
    const len = Math.hypot(nx, ny) || 1
    nx /= len
    ny /= len
    const w = width(i / (pts.length - 1)) / 2
    left.push(`${f(pts[i][0] + nx * w)} ${f(pts[i][1] + ny * w)}`)
    right.push(`${f(pts[i][0] - nx * w)} ${f(pts[i][1] - ny * w)}`)
  }
  return `M${left.join('L')}L${right.reverse().join('L')}Z`
}

function spiralPts(cx: number, cy: number, r0: number, r1: number, turns: number, start: number, dir: number): Pt[] {
  const n = Math.max(12, Math.round(turns * 40))
  const pts: Pt[] = []
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const a = start + dir * t * turns * Math.PI * 2
    const r = r0 + (r1 - r0) * Math.pow(t, 0.8)
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
  }
  return pts
}

function quadPts(p0: Pt, c: Pt, p1: Pt, n = 24): Pt[] {
  const pts: Pt[] = []
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const u = 1 - t
    pts.push([u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1]])
  }
  return pts
}

// brush pressure: a quick swell, then easing off toward the end
const press = (max: number) => (t: number) => max * Math.min(1, t * 5 + 0.15) * Math.pow(1 - t, 0.55) + max * 0.08

function makeShape(rand: () => number): Shape {
  const R = 22 + rand() * 6
  const lobes: Lobe[] = [{ cx: 0, cy: -R, r: R }]
  const strokes: string[] = []

  // lobes on the head side (left), getting smaller
  let prev = lobes[0]
  const nLeft = 1 + Math.floor(rand() * 2)
  for (let i = 0; i < nLeft; i++) {
    const r = prev.r * (0.58 + rand() * 0.14)
    const l = { cx: prev.cx - (prev.r + r) * (0.6 + rand() * 0.08), cy: -r * 0.95, r }
    lobes.push(l)
    prev = l
  }
  // sometimes one lobe on the tail side
  if (rand() < 0.6) {
    const r = R * (0.5 + rand() * 0.15)
    lobes.push({ cx: (R + r) * 0.58, cy: -r * 0.92, r })
  }

  const x0 = Math.min(...lobes.map((l) => l.cx - l.r * 0.72))
  const xBody = Math.max(...lobes.map((l) => l.cx + l.r * 0.72))
  const h = R * 0.48
  const base = { x0, x1: xBody, y: -h, h }

  // the tail: a horn that narrows to a point, its upper edge sagging slightly
  const L = R * (1.7 + rand() * 1.1)
  const xs = xBody - R * 0.35
  const tip: Pt = [xs + L, -R * (0.14 + rand() * 0.16)]
  const tail =
    `M${f(xs)} ${f(-h * 0.92)}` +
    `Q${f(xs + L * 0.5)} ${f(-h * 0.5)} ${f(tip[0])} ${f(tip[1])}` +
    `Q${f(xs + L * 0.55)} ${f(R * 0.02)} ${f(xs - R * 0.1)} 0Z`

  // big curl in the main lobe
  const m = lobes[0]
  strokes.push(ribbon(spiralPts(m.cx - m.r * 0.04, m.cy + m.r * 0.14, m.r * 0.68, m.r * 0.1, 1.3 + rand() * 0.2, Math.PI * 0.72, 1), press(m.r * 0.11)))
  // hooks in the others, curling away from the main lobe
  for (const l of lobes.slice(1)) {
    const dir = l.cx < 0 ? 1 : -1
    strokes.push(ribbon(spiralPts(l.cx + dir * l.r * 0.08, l.cy + l.r * 0.16, l.r * 0.62, l.r * 0.2, 0.95 + rand() * 0.25, dir > 0 ? Math.PI * 0.75 : Math.PI * 0.25, dir), press(l.r * 0.11)))
  }
  // a line running out along the tail
  strokes.push(ribbon(quadPts([-R * 0.25, -h * 0.42], [xs + L * 0.35, -h * 0.3], [tip[0] - R * 0.25, tip[1] + R * 0.02]), press(R * 0.075)))
  // a small curl tucked into the head end of the base
  strokes.push(ribbon(spiralPts(x0 + R * 0.3, -h * 0.5, R * 0.24, R * 0.06, 1.0, Math.PI * 0.1, -1), press(R * 0.07)))

  const pad = 6
  const top = Math.min(...lobes.map((l) => l.cy - l.r))
  return {
    vb: [x0 - pad, top - pad, tip[0] - x0 + pad * 2, -top + pad * 2],
    lobes,
    base,
    tail,
    strokes,
  }
}

// from the far clouds (pale, a little grey) to the near ones (strong ink, clean paper)
const INK = '#17161a'
const PAPERS = ['#e6e2d8', '#ebe7de', '#efebe3', '#f3efe6']
const LINE = [0.34, 0.5, 0.68, 0.86]   // outline and curl strength
const WASH = [0.1, 0.13, 0.16, 0.2]    // the wash bleeding out beneath
const OUTLINE = 1.5

const CloudShape = memo(function CloudShape({ shape, tone }: { shape: Shape; tone: number }) {
  const { lobes, base, tail, strokes, vb } = shape
  // ink pooling toward the bottom of the whole cloud (one gradient across it, so lobes don't show as rings)
  const pool = `cloud-pool${useId().replace(/:/g, '')}`
  const top = vb[1]
  const bottom = vb[1] + vb[3]
  const silhouette = (grow: number) => (
    <>
      {lobes.map((l, i) => <circle key={i} cx={l.cx} cy={l.cy} r={l.r + grow} />)}
      <rect x={base.x0 - grow} y={base.y - grow} width={base.x1 - base.x0 + grow * 2} height={base.h + grow * 2} rx={base.h * 0.5 + grow} />
      <path d={tail} strokeWidth={grow * 2} strokeLinejoin="round" />
    </>
  )
  return (
    <svg className="cloud__svg" viewBox={vb.join(' ')} aria-hidden="true">
      <g fill={INK} stroke={INK} opacity={WASH[tone]} filter="url(#cloud-wash)" transform="translate(0 3)">{silhouette(4)}</g>
      <g fill={INK} stroke={INK} opacity={LINE[tone]} filter="url(#cloud-brush)">{silhouette(OUTLINE)}</g>
      <g fill={PAPERS[tone]} stroke="none">{silhouette(0)}</g>
      <defs>
        <linearGradient id={pool} gradientUnits="userSpaceOnUse" x1="0" y1={top} x2="0" y2={bottom}>
          <stop offset="0.45" stopColor={INK} stopOpacity="0" />
          <stop offset="1" stopColor={INK} stopOpacity="0.12" />
        </linearGradient>
      </defs>
      <g fill={`url(#${pool})`} stroke="none">{silhouette(0)}</g>
      <g fill={INK} opacity={LINE[tone]} filter="url(#cloud-brush)">{strokes.map((d, i) => <path key={i} d={d} />)}</g>
    </svg>
  )
})

/**
 * Shared SVG filters for every cloud; rendered once, by CloudBack.
 * - cloud-brush: wobbles the edge and knocks streaky gaps out of it, like a dry brush
 * - cloud-wash: a blurred, mottled bleed of ink
 */
function CloudInkDefs() {
  return (
    <svg className="cloud-sea__defs" width="0" height="0" aria-hidden="true">
      <defs>
        <filter id="cloud-brush" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.09" numOctaves="2" seed="3" result="wobble" />
          <feDisplacementMap in="SourceGraphic" in2="wobble" scale="2.4" xChannelSelector="R" yChannelSelector="G" result="edge" />
          <feTurbulence type="fractalNoise" baseFrequency="0.14" numOctaves="3" seed="11" result="bristles" />
          <feColorMatrix in="bristles" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -4 0 0 0 3" result="dry" />
          <feComposite in="edge" in2="dry" operator="in" />
        </filter>
        <filter id="cloud-wash" x="-25%" y="-25%" width="150%" height="150%">
          <feGaussianBlur in="SourceGraphic" stdDeviation="4.5" result="soft" />
          <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="3" seed="5" result="mottle" />
          <feColorMatrix in="mottle" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1.8 0 0 0 -0.35" result="patches" />
          <feComposite in="soft" in2="patches" operator="in" />
        </filter>
      </defs>
    </svg>
  )
}

// ---------- layouts ----------
interface Cloud {
  key: string
  shape: Shape
  cx: number       // centre, % of the width (cover clouds)
  cy: number       // centre, % of the height
  w: number        // width, vmax
  tone: number     // 0 (back) … 3 (front)
  z: number
  dir: -1 | 1      // direction of travel; the tail trails behind
  side: -1 | 1     // which way it leaves (cover) or arrives from (back)
  speed: number    // cover: vmax/s · back: seconds to cross the screen
  phase: number    // back: how far across it starts, 0…1
  exit: number     // s, delay before leaving / arriving
  dur: number      // s
}

function coverClouds(): Cloud[] {
  const rand = rng(7)
  const out: Cloud[] = []
  const rows = 12
  for (let r = 0; r < rows; r++) {
    const cy = -4 + (r * 108) / (rows - 1)
    const count = 3 + Math.floor(rand() * 2)
    // neighbouring rows mostly run opposite ways, so the stack shears as it moves
    const rowDir = r % 2 ? 1 : -1
    for (let c = 0; c < count; c++) {
      const cx = -8 + ((c + 0.5) * 116) / count + (rand() - 0.5) * 14
      const tone = Math.min(3, Math.floor((r / rows) * 3 + rand() * 1.6))
      out.push({
        key: `c${r}-${c}`,
        shape: makeShape(rand),
        cx,
        cy,
        w: 30 + rand() * 24,
        tone,
        z: r * 10 + tone * 2 + c,
        dir: rand() < 0.8 ? rowDir : (-rowDir as -1 | 1),
        side: cx < 50 ? -1 : 1,
        speed: 1.6 + rand() * 1.8,
        phase: 0,
        // clouds near the middle go first, so the opening starts at the centre
        exit: Math.min(0.55, Math.abs(cx - 50) / 120) + rand() * 0.25,
        dur: 1.7 + rand() * 0.8,
      })
    }
  }
  return out
}

// the clouds that stay behind the statue, each crossing the screen at its own height
const BACK_ROWS: [number, number, number][] = [
  // cy %, width vmax, tone
  [8, 22, 0],
  [16, 26, 1],
  [26, 20, 0],
  [34, 28, 1],
  [44, 24, 1],
  [52, 30, 2],
  [60, 22, 1],
  [68, 32, 2],
  [76, 26, 2],
  [84, 36, 3],
  [90, 28, 2],
  [97, 40, 3],
  [40, 18, 0],
  [72, 20, 1],
]

function backClouds(): Cloud[] {
  const rand = rng(31)
  return BACK_ROWS.map(([cy, w, tone], i) => {
    const phase = (i * 0.618 + rand() * 0.2) % 1
    const dir = (i % 2 ? 1 : -1) as -1 | 1
    return {
      key: `b${i}`,
      shape: makeShape(rand),
      cx: 0,
      cy,
      w,
      tone,
      z: tone * 10 + i,
      dir,
      side: phase < 0.5 ? -1 : 1,
      speed: 24 + rand() * 16,
      phase,
      exit: 0.3 + rand() * 0.6,
      dur: 1.8 + rand() * 0.6,
    }
  })
}

// fixed seeds, so the layout is the same on every visit
const COVER = coverClouds()
const BACK = backClouds()

function CloudItem({ c }: { c: Cloud }) {
  const style = {
    '--cx': `${c.cx}%`,
    '--cy': `${c.cy}%`,
    '--w': `${c.w}vmax`,
    '--side': c.side,
    '--dir': c.dir,
    '--speed': c.speed,
    '--period': `${c.speed}s`,
    '--phase': `${-c.phase * c.speed}s`,
    '--exit': `${c.exit}s`,
    '--dur': `${c.dur}s`,
    zIndex: c.z,
  } as CSSProperties
  return (
    <div className="cloud" style={style}>
      <div className={c.dir < 0 ? 'cloud__drift is-leftward' : 'cloud__drift'}>
        <div className={c.dir > 0 ? 'cloud__flip' : undefined}>
          <CloudShape shape={c.shape} tone={c.tone} />
        </div>
      </div>
    </div>
  )
}

/** The clouds that cover the page at first and part when the statue is ready. */
export function CloudCover({ phase }: { phase: CloudPhase }) {
  if (phase === 'done') return null
  return (
    <div className={`cloud-sea cloud-sea--cover is-${phase}`} aria-hidden="true">
      <div className="cloud-sea__plate" />
      {COVER.map((c) => <CloudItem key={c.key} c={c} />)}
    </div>
  )
}

/** The clouds that stay, crossing the screen behind the statue. */
export function CloudBack({ phase }: { phase: CloudPhase }) {
  return (
    <div className={`cloud-sea cloud-sea--back is-${phase}`} aria-hidden="true">
      <CloudInkDefs />
      {BACK.map((c) => <CloudItem key={c.key} c={c} />)}
    </div>
  )
}
