import { useEffect, useState } from 'react'
import type { StatueLayout } from '../buddha/BuddhaInk'
import './StretchedName.css'

const WORDS = ['stupi', 'enius'] as const
const FONT = '600 100px Tektur'

// the letters are holes cut straight down into the page, seen a little from above (as the statue is),
// so the far walls show along their top and left edges. Flat bands of tone, from the rim downward:
const DEPTH = 0.045     // how far down the walls show, as a fraction of the page height
const BANDS = [
  { at: 0, color: '#8a8276' },     // upper wall, catching the light
  { at: 0.5, color: '#48433c' },   // lower wall, in shade
  { at: 1, color: '#141317' },     // the dark below
]
const LEAN = 0.4        // the bands also step right by this much of their depth (light from the upper left)

interface Ink { left: number; right: number; ascent: number; descent: number }

/** Tight ink bounds of each word (canvas text metrics), so the glyphs themselves touch the box edges. */
function measure(): Record<string, Ink> {
  const ctx = document.createElement('canvas').getContext('2d')!
  ctx.font = FONT
  const out: Record<string, Ink> = {}
  for (const w of WORDS) {
    const m = ctx.measureText(w)
    out[w] = { left: m.actualBoundingBoxLeft, right: m.actualBoundingBoxRight, ascent: m.actualBoundingBoxAscent, descent: m.actualBoundingBoxDescent }
  }
  return out
}

/**
 * The name split around the statue: "stupi" fills the page from the left edge to the statue's ear,
 * "enius" from the other ear to the right edge, both stretched to the full page height.
 * The two words share one top and baseline, so their letters line up across the statue.
 * Drawn as holes cut into the page, on the bottom layer under the clouds and the statue.
 */
export function StretchedName({ layout, visible }: { layout: StatueLayout | null; visible: boolean }) {
  const [ink, setInk] = useState<Record<string, Ink> | null>(null)

  useEffect(() => {
    let alive = true
    document.fonts.load(FONT).then(() => { if (alive) setInk(measure()) })
    return () => { alive = false }
  }, [])

  if (!layout || !ink) return null
  const top = Math.max(...WORDS.map((w) => ink[w].ascent))
  const bottom = Math.max(...WORDS.map((w) => ink[w].descent))
  const pageW = window.innerWidth
  const pageH = window.innerHeight
  const depthPx = Math.min(48, Math.max(12, pageH * DEPTH))

  const word = (w: (typeof WORDS)[number], x: number, widthPx: number) => {
    const i = ink[w]
    const vw = i.left + i.right
    const vh = top + bottom
    // the SVG is stretched unevenly, so offsets are set in px and converted to its units per axis
    const ux = vw / Math.max(1, widthPx)
    const uy = vh / pageH
    const clip = `name-hole-${w}`
    return (
      <svg
        className="stretched-name__word"
        viewBox={`${-i.left} ${-top} ${vw} ${vh}`}
        preserveAspectRatio="none"
        style={{ left: x, width: Math.max(0, widthPx) }}
        aria-hidden="true"
      >
        <defs>
          <clipPath id={clip}>
            <text x={0} y={0} fontSize={100}>{w}</text>
          </clipPath>
        </defs>
        <g clipPath={`url(#${clip})`}>
          {BANDS.map((b) => (
            <text
              key={b.at}
              x={b.at * depthPx * LEAN * ux}
              y={b.at * depthPx * uy}
              fontSize={100}
              fill={b.color}
            >
              {w}
            </text>
          ))}
        </g>
      </svg>
    )
  }
  return (
    <div className={`stretched-name ${visible ? 'is-visible' : ''}`}>
      {word('stupi', 0, layout.leftX)}
      {word('enius', layout.rightX, pageW - layout.rightX)}
    </div>
  )
}
