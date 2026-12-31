import { Suspense, useEffect } from 'react'
import { Outlet, useLocation } from 'react-router'
import { groveStore } from '../grove/groveStore'
import { GroveHero } from './GroveHero'
import './GroveLayout.css'

/**
 * Pages that sit in the forest (the homepage and the post list) share one scene, so moving
 * between them is a camera move through the leaves instead of a page load.
 */
export default function GroveLayout() {
  const { pathname } = useLocation()
  useEffect(() => {
    groveStore.setView(pathname.startsWith('/posts') ? 'posts' : 'home')
  }, [pathname])

  return (
    <div className="grove-page">
      <GroveHero />
      <Suspense fallback={null}>
        <Outlet />
      </Suspense>
    </div>
  )
}
