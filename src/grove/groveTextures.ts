import * as THREE from 'three'

/**
 * Textures for the grove, drawn on canvases at start-up so nothing extra is downloaded
 * (apart from the Devanagari web font, which index.html links).
 */

export const GLYPH_FONT = '"Noto Serif Devanagari", "Noto Sans Devanagari", "Kohinoor Devanagari", serif'

// syllables of oṃ maṇi padme hūṃ and a few seed syllables (bīja); drawn one per atlas cell
export const GLYPHS = ['ॐ', 'म', 'णि', 'प', 'द्मे', 'हूँ', 'अ', 'ह्रीः', 'श्री', 'धीः', 'त्रां', 'हूं', 'आः', 'वं', 'रं', 'यं']
const MANTRA = ['ॐ', 'म', 'णि', 'प', 'द्मे', 'हूँ']

/** Wait for the Devanagari font (at most a few seconds) so the canvases don't draw fallback boxes. */
export async function loadGlyphFont(): Promise<void> {
  if (!document.fonts?.load) return
  const t = new Promise<void>((r) => setTimeout(r, 3500))
  await Promise.race([document.fonts.load(`100px ${GLYPH_FONT}`, GLYPHS.join('')).then(() => undefined), t]).catch(() => undefined)
}

function canvas(size: number) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const ctx = c.getContext('2d')!
  return { c, ctx }
}

function tex(c: HTMLCanvasElement, srgb = false) {
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
  t.anisotropy = 4
  t.generateMipmaps = true
  t.minFilter = THREE.LinearMipmapLinearFilter
  return t
}

// ---------- leaves ----------

type Profile = (t: number) => number   // half-width along the leaf, t = 0 at the stem, 1 at the tip

const smooth = (a: number, b: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return k * k * (3 - 2 * k)
}

const PROFILES: Profile[] = [
  // bodhi leaf (菩提葉): broad heart-shaped base, then a long drip tip
  (t) => 0.47 * Math.pow(Math.max(Math.sin(Math.PI * Math.pow(t, 0.6)), 0), 0.7) * (1 - 0.85 * smooth(0.55, 1.0, t)) + 0.012 * (1 - t),
  // elliptic
  (t) => 0.3 * Math.sqrt(Math.max(Math.sin(Math.PI * t), 0)),
  // narrow lance
  (t) => 0.19 * Math.sin(Math.PI * Math.pow(t, 0.8)),
  // another bodhi leaf, a little rounder and shorter-tipped
  (t) => 0.5 * Math.pow(Math.max(Math.sin(Math.PI * Math.pow(t, 0.55)), 0), 0.65) * (1 - 0.7 * smooth(0.65, 1.0, t)) + 0.01 * (1 - t),
]

/**
 * 2 x 2 atlas of leaf silhouettes, the stem at the bottom of each cell and the tip at the top.
 * Alpha is the shape; the red channel is surface detail (darker midrib and veins).
 */
export function makeLeafAtlas(): THREE.Texture {
  const S = 512
  const cell = S / 2
  const { c, ctx } = canvas(S)
  ctx.clearRect(0, 0, S, S)
  PROFILES.forEach((w, i) => {
    const cx = i % 2
    const cy = Math.floor(i / 2)
    // texture rows are flipped: cell row 0 is the bottom of the canvas
    const ox = cx * cell
    const oy = (1 - cy) * cell
    const len = cell * 0.94
    const toX = (u: number) => ox + cell / 2 + u * len
    const toY = (t: number) => oy + cell - cell * 0.03 - t * len
    ctx.save()
    ctx.beginPath()
    const N = 80
    for (let k = 0; k <= N; k++) {
      const t = k / N
      ctx.lineTo(toX(w(t)), toY(t))
    }
    for (let k = N; k >= 0; k--) {
      const t = k / N
      ctx.lineTo(toX(-w(t)), toY(t))
    }
    ctx.closePath()
    const g = ctx.createLinearGradient(0, toY(0), 0, toY(1))
    g.addColorStop(0, '#d9d9d9')
    g.addColorStop(0.5, '#ffffff')
    g.addColorStop(1, '#e6e6e6')
    ctx.fillStyle = g
    ctx.fill()
    ctx.clip()
    // veins
    ctx.strokeStyle = 'rgba(70,70,70,0.75)'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.moveTo(toX(0), toY(0))
    ctx.lineTo(toX(0), toY(0.98))
    ctx.stroke()
    ctx.lineWidth = 1.4
    ctx.strokeStyle = 'rgba(90,90,90,0.5)'
    for (let v = 0.08; v < 0.85; v += 0.085) {
      const reach = w(v + 0.12) * 0.95
      for (const side of [-1, 1]) {
        ctx.beginPath()
        ctx.moveTo(toX(0), toY(v))
        ctx.quadraticCurveTo(toX(side * reach * 0.5), toY(v + 0.05), toX(side * reach), toY(v + 0.15))
        ctx.stroke()
      }
    }
    ctx.restore()
  })
  return tex(c)
}

// ---------- Sanskrit glyphs ----------

/** 4 x 4 atlas of glowing syllables, white on transparent (red channel = brightness). */
export function makeGlyphAtlas(): THREE.Texture {
  const S = 1024
  const cell = S / 4
  const { c, ctx } = canvas(S)
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, S, S)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  GLYPHS.forEach((g, i) => {
    const cx = i % 4
    const cy = Math.floor(i / 4)
    const x = cx * cell + cell / 2
    const y = (3 - cy) * cell + cell / 2
    let size = 150
    ctx.font = `600 ${size}px ${GLYPH_FONT}`
    const wdt = ctx.measureText(g).width
    if (wdt > cell * 0.8) size = Math.floor(size * (cell * 0.8) / wdt)
    ctx.font = `600 ${size}px ${GLYPH_FONT}`
    // soft glow, then the crisp stroke on top
    ctx.shadowColor = '#fff'
    ctx.shadowBlur = 22
    ctx.fillStyle = 'rgba(255,255,255,0.55)'
    ctx.fillText(g, x, y + size * 0.08)
    ctx.shadowBlur = 0
    ctx.fillStyle = '#fff'
    ctx.fillText(g, x, y + size * 0.08)
  })
  return tex(c)
}

// ---------- magic circles ----------

function ring(ctx: CanvasRenderingContext2D, r: number, w: number, alpha = 1) {
  ctx.globalAlpha = alpha
  ctx.lineWidth = w
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, Math.PI * 2)
  ctx.stroke()
  ctx.globalAlpha = 1
}

function textRing(ctx: CanvasRenderingContext2D, r: number, size: number, repeats: number) {
  ctx.font = `600 ${size}px ${GLYPH_FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const items = Array.from({ length: repeats }, () => MANTRA).flat()
  items.forEach((s, i) => {
    const a = (i / items.length) * Math.PI * 2
    ctx.save()
    ctx.rotate(a)
    ctx.translate(0, -r)
    ctx.fillText(s, 0, size * 0.08)
    ctx.restore()
  })
}

function ticks(ctx: CanvasRenderingContext2D, r0: number, r1: number, n: number, w: number) {
  ctx.lineWidth = w
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    ctx.beginPath()
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0)
    ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1)
    ctx.stroke()
  }
}

function petals(ctx: CanvasRenderingContext2D, r0: number, r1: number, n: number, w: number) {
  ctx.lineWidth = w
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    const half = Math.PI / n
    ctx.beginPath()
    ctx.moveTo(Math.cos(a - half) * r0, Math.sin(a - half) * r0)
    ctx.quadraticCurveTo(Math.cos(a - half * 0.9) * r1 * 0.95, Math.sin(a - half * 0.9) * r1 * 0.95, Math.cos(a) * r1, Math.sin(a) * r1)
    ctx.quadraticCurveTo(Math.cos(a + half * 0.9) * r1 * 0.95, Math.sin(a + half * 0.9) * r1 * 0.95, Math.cos(a + half) * r0, Math.sin(a + half) * r0)
    ctx.stroke()
  }
}

function polygonStar(ctx: CanvasRenderingContext2D, r: number, n: number, step: number, w: number) {
  ctx.lineWidth = w
  ctx.beginPath()
  for (let i = 0; i <= n; i++) {
    const a = ((i * step) / n) * Math.PI * 2 - Math.PI / 2
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r)
  }
  ctx.stroke()
}

/**
 * The halo behind the head, as one texture:
 * red = the rune wheel (rings, mantra band, lotus petals), green = radiating rays.
 * The two channels are turned separately in the shader.
 */
export function makeHaloTexture(): THREE.Texture {
  const S = 1024
  const R = S / 2
  const { c, ctx } = canvas(S)
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, S, S)
  ctx.translate(R, R)
  ctx.globalCompositeOperation = 'lighter'

  // red: the wheel, drawn inside 0.42 R so the rays have room outside it
  const W = R * 0.42
  ctx.strokeStyle = '#f00'
  ctx.fillStyle = '#f00'
  ring(ctx, W * 0.99, 3)
  ring(ctx, W * 0.95, 1.5, 0.8)
  ticks(ctx, W * 0.95, W * 0.99, 108, 1.5)
  textRing(ctx, W * 0.86, W * 0.1, 4)
  ring(ctx, W * 0.77, 2)
  petals(ctx, W * 0.56, W * 0.76, 16, 2)
  ring(ctx, W * 0.56, 1.5, 0.7)
  ring(ctx, W * 0.53, 1, 0.5)

  // green: rays, alternating long and short, each ending in a small vajra point
  ctx.strokeStyle = '#0f0'
  ctx.fillStyle = '#0f0'
  const N = 24
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2
    const long = i % 2 === 0
    const r0 = W * 1.05
    const r1 = long ? R * 0.97 : R * 0.72
    ctx.save()
    ctx.rotate(a)
    const g = ctx.createLinearGradient(r0, 0, r1, 0)
    g.addColorStop(0, 'rgba(0,255,0,0.95)')
    g.addColorStop(1, 'rgba(0,255,0,0.25)')
    ctx.fillStyle = g
    const w0 = long ? 5 : 3
    ctx.beginPath()
    ctx.moveTo(r0, -w0)
    ctx.lineTo(r1 - 18, -1)
    ctx.lineTo(r1 - 18, 1)
    ctx.lineTo(r0, w0)
    ctx.closePath()
    ctx.fill()
    // vajra tip
    ctx.fillStyle = 'rgba(0,255,0,0.6)'
    ctx.beginPath()
    ctx.moveTo(r1 - 26, 0)
    ctx.lineTo(r1 - 14, -6)
    ctx.lineTo(r1, 0)
    ctx.lineTo(r1 - 14, 6)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }
  return tex(c)
}

/** The spell circle on the ground around the lotus: rings, a mantra band, an eight-pointed star. */
export function makeGroundCircleTexture(): THREE.Texture {
  const S = 1024
  const R = S / 2
  const { c, ctx } = canvas(S)
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, S, S)
  ctx.translate(R, R)
  ctx.globalCompositeOperation = 'lighter'
  ctx.strokeStyle = '#fff'
  ctx.fillStyle = '#fff'
  ring(ctx, R * 0.98, 4)
  ring(ctx, R * 0.94, 2, 0.8)
  ticks(ctx, R * 0.94, R * 0.98, 144, 2)
  textRing(ctx, R * 0.86, R * 0.085, 5)
  ring(ctx, R * 0.78, 3)
  polygonStar(ctx, R * 0.77, 8, 3, 2.5)
  polygonStar(ctx, R * 0.77, 8, 1, 1.5)
  petals(ctx, R * 0.5, R * 0.7, 8, 2.5)
  ring(ctx, R * 0.5, 2.5)
  ring(ctx, R * 0.46, 1.5, 0.6)
  return tex(c)
}
