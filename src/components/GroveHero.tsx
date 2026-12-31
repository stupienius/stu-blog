import { useEffect, useRef, useState } from 'react'
import { groveStore } from '../grove/groveStore'
import './GroveHero.css'

/**
 * Full-screen forest clearing with a Buddha woven from light (see grove/BuddhaGrove).
 * three.js and the model load lazily so the page shell appears first. It lives in GroveLayout, so it
 * stays alive while moving between the homepage and the post list.
 */
export function GroveHero() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [live, setLive] = useState(false)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !canvas.getContext('webgl2')) {
      groveStore.setUnavailable()
      return
    }
    let disposed = false
    let instance: { destroy(): void } | null = null
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    import('../grove/BuddhaGrove')
      .then(({ BuddhaGrove }) => {
        if (disposed) return
        instance = new BuddhaGrove(canvas, {
          modelUrl: '/models/buddha.glb',
          dracoPath: '/draco/',
          reducedMotion,
          onFirstFrame: () => setLive(true),
        })
        if (import.meta.env.DEV) (window as unknown as { __grove: unknown }).__grove = instance
      })
      .catch((err) => {
        console.warn('[GroveHero] could not start:', err)
        groveStore.setUnavailable()
      })
    return () => {
      disposed = true
      instance?.destroy()
    }
  }, [])

  return (
    <div className={`grove-hero ${live ? 'is-live' : ''}`} aria-hidden="true">
      <canvas ref={canvasRef} className="grove-hero__canvas" />
      <div className="grove-hero__vignette" />
    </div>
  )
}
