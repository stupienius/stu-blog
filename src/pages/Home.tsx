import { Link } from 'react-router'
import { BuddhaHero } from '../components/BuddhaHero'
import './Home.css'

// The earlier ink-in-water name animation (components/InkHero) is kept in the codebase but not shown.

export default function Home() {
  return (
    <main className="home">
      <BuddhaHero />
      <nav className="home__nav">
        <Link to="/posts" className="pill-button">文章</Link>
      </nav>
      <header className="home__title">
        <h1>stupienius</h1>
        <span className="home__rule" aria-hidden="true" />
      </header>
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
