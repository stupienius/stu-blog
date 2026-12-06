import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { BuddhaInk } from '../buddha/BuddhaInk'
import './BuddhaHero.css'

// dev-only face tuning panel, opened with ?tune (dropped from production builds)
const BuddhaTuner =
  import.meta.env.DEV && new URLSearchParams(location.search).has('tune')
    ? lazy(() => import('../buddha/BuddhaTuner'))
    : null

/**
 * Full-screen ink painting of a seated Buddha that turns slightly toward the pointer.
 * three.js and the model load lazily so the page shell appears first.
 */
export function BuddhaHero() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [ink, setInk] = useState<BuddhaInk | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !canvas.getContext('webgl2')) return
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
          onReady: () => setInk(instance),
        })
      })
      .catch((err) => console.warn('[BuddhaHero] could not start:', err))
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
