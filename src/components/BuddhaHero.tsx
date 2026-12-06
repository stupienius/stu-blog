import { useEffect, useRef, useState } from 'react'
import './BuddhaHero.css'

/**
 * Full-screen ink painting of a seated Buddha that turns slightly toward the pointer.
 * three.js and the model load lazily so the page shell appears first.
 */
export function BuddhaHero() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !canvas.getContext('webgl2')) return
    let disposed = false
    let ink: { destroy(): void } | null = null
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    import('../buddha/BuddhaInk')
      .then(({ BuddhaInk }) => {
        if (disposed) return
        ink = new BuddhaInk(canvas, {
          modelUrl: '/models/buddha.glb',
          dracoPath: '/draco/',
          reducedMotion,
          onReady: () => setReady(true),
        })
      })
      .catch((err) => console.warn('[BuddhaHero] could not start:', err))
    return () => {
      disposed = true
      ink?.destroy()
    }
  }, [])

  return (
    <div className={`buddha-hero ${ready ? 'is-ready' : ''}`} aria-hidden="true">
      <canvas ref={canvasRef} className="buddha-hero__canvas" />
    </div>
  )
}
