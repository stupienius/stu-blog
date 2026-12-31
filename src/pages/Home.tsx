import { useEffect } from 'react'
import { Link } from 'react-router'
import { ModelCredit } from '../components/ModelCredit'
import { groveStore } from '../grove/groveStore'
import './Home.css'

// The forest scene itself lives in GroveLayout, shared with the post list.
// Earlier homepages are kept in the codebase but not shown: the ink-in-water name (components/InkHero)
// and the ink-painted Buddha in parting clouds with the stretched name (BuddhaHero, CloudSea, StretchedName).

export default function Home() {
  // fetch the post list's code ahead, so leaving for it starts the camera move at once
  useEffect(() => {
    void import('./PostList')
  }, [])

  return (
    <main className="home">
      <nav className="home__nav">
        <Link to="/posts" className="pill-button" onClick={() => groveStore.setView('posts')}>文章</Link>
      </nav>
      <h1 className="visually-hidden">stupienius</h1>
      <ModelCredit className="home__credit" />
    </main>
  )
}
