import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { BuddhaHero } from '../components/BuddhaHero'
import { CloudBack, CloudCover, type CloudPhase } from '../components/CloudSea'
import { StretchedName } from '../components/StretchedName'
import type { BuddhaInk, StatueLayout } from '../buddha/BuddhaInk'
import './Home.css'

// The earlier ink-in-water name animation (components/InkHero) is kept in the codebase but not shown.

const MIN_COVER_MS = 3000     // the cover is seen for at least this long, even with a cached model
const MAX_COVER_MS = 12000    // part anyway if the model never arrives
const REVEAL_AFTER_MS = 900   // the ink starts soaking in once the cover is well open
const DONE_AFTER_MS = 3600    // cover clouds are all off screen by now

const reducedMotion =
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export default function Home() {
  const [phase, setPhase] = useState<CloudPhase>(reducedMotion ? 'done' : 'cover')
  const inkRef = useRef<BuddhaInk | null>(null)
  const [layout, setLayout] = useState<StatueLayout | null>(null)
  const settled = useRef(false)
  const parted = useRef(false)
  const start = useRef(0)
  useEffect(() => { start.current = performance.now() }, [])

  const part = useCallback(() => {
    if (parted.current) return
    parted.current = true
    setPhase('parting')
  }, [])

  // parting timeline: reveal the statue partway through, then drop the cover clouds
  useEffect(() => {
    if (phase !== 'parting') return
    const t1 = setTimeout(() => inkRef.current?.startReveal(), REVEAL_AFTER_MS)
    const t2 = setTimeout(() => setPhase('done'), DONE_AFTER_MS)
    return () => { clearTimeout(t1); clearTimeout(t2) }
  }, [phase])

  // never leave the page buried
  useEffect(() => {
    if (phase !== 'cover') return
    const t = setTimeout(part, MAX_COVER_MS)
    return () => clearTimeout(t)
  }, [phase, part])

  const onSettled = useCallback((ink: BuddhaInk | null) => {
    if (settled.current) return
    settled.current = true
    inkRef.current = ink
    // arrived after a timed-out cover already opened: show it straight away
    if (parted.current) {
      ink?.startReveal()
      return
    }
    const wait = Math.max(0, MIN_COVER_MS - (performance.now() - start.current))
    setTimeout(part, wait)
  }, [part])

  return (
    <main className="home">
      <CloudBack phase={phase} />
      <StretchedName layout={layout} visible={phase !== 'cover'} />
      <BuddhaHero holdReveal={!reducedMotion} onSettled={onSettled} onLayout={setLayout} />
      <CloudCover phase={phase} />
      <nav className="home__nav">
        <Link to="/posts" className="pill-button">文章</Link>
      </nav>
      <h1 className="visually-hidden">stupienius</h1>
      <p className="home__credit">
        3D 模型改作自〈
        <a href="https://sketchfab.com/3d-models/buddha-73d81e66558c4fceb23ffa57f5644cd4" target="_blank" rel="noreferrer">Buddha</a>
        〉，作者{' '}
        <a href="https://sketchfab.com/Diana123456" target="_blank" rel="noreferrer">Diana Liu</a>
        ，依{' '}
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>
        {' '}授權使用；已加上蓮花座、減面並改為水墨風格。
      </p>
    </main>
  )
}
