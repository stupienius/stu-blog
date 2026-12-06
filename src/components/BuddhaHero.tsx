import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { BuddhaInk, StatueLayout } from '../buddha/BuddhaInk'
import './BuddhaHero.css'

// dev-only face tuning panel, opened with ?tune (dropped from production builds)
const BuddhaTuner =
  import.meta.env.DEV && new URLSearchParams(location.search).has('tune')
    ? lazy(() => import('../buddha/BuddhaTuner'))
    : null

interface Props {
  /** keep the statue hidden after it loads; the caller starts the intro with ink.startReveal() */
  holdReveal?: boolean
  /** called once: with the renderer when the model is ready, or null if it cannot run here */
  onSettled?: (ink: BuddhaInk | null) => void
  /** where the statue's shoulders are on screen; called on load and on every resize */
  onLayout?: (layout: StatueLayout) => void
}

/**
 * Full-screen ink painting of a seated Buddha that turns slightly toward the pointer.
 * three.js and the model load lazily so the page shell appears first.
 * Outside the statue the canvas is transparent, so layers behind it show through.
 */
export function BuddhaHero({ holdReveal = false, onSettled, onLayout }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [ink, setInk] = useState<BuddhaInk | null>(null)
  const settledRef = useRef(onSettled)
  const layoutRef = useRef(onLayout)
  useEffect(() => {
    settledRef.current = onSettled
    layoutRef.current = onLayout
  })
  const holdRef = useRef(holdReveal)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !canvas.getContext('webgl2')) {
      settledRef.current?.(null)
      return
    }
    let disposed = false
    let instance: BuddhaInk | null = null
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    import('../buddha/BuddhaInk')
      .then(({ BuddhaInk }) => {
        if (disposed) return
        instance = new BuddhaInk(canvas, {
          modelUrl: '/models/buddha.glb',
          dracoPath: '/draco/',
          reducedMotion,
          holdReveal: holdRef.current,
          onLayout: (l) => layoutRef.current?.(l),
          onReady: () => {
            setInk(instance)
            settledRef.current?.(instance)
          },
        })
      })
      .catch((err) => {
        console.warn('[BuddhaHero] could not start:', err)
        if (!disposed) settledRef.current?.(null)
      })
    return () => {
      disposed = true
      instance?.destroy()
      setInk(null)
    }
  }, [])

  return (
    <>
      <div className={`buddha-hero ${ink ? 'is-ready' : ''}`} aria-hidden="true">
        <canvas ref={canvasRef} className="buddha-hero__canvas" />
      </div>
      {BuddhaTuner && ink && (
        <Suspense fallback={null}>
          <BuddhaTuner ink={ink} />
        </Suspense>
      )}
    </>
  )
}
