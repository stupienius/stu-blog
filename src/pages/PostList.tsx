import { useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type CSSProperties } from 'react'
import { Link, useSearchParams } from 'react-router'
import { FlowBorder } from '../components/FlowBorder'
import { ModelCredit } from '../components/ModelCredit'
import { ErrorMessage } from '../components/Status'
import { TagChip } from '../components/TagChip'
import { groveStore } from '../grove/groveStore'
import { listPublishedPosts, listTags } from '../lib/api'
import { formatDate } from '../lib/format'
import { useAsync } from '../lib/useAsync'
import './PostList.css'

/**
 * The post list sits in the forest scene (GroveLayout). Arriving here pulls the camera back into
 * the leaves; once the posts have loaded it pushes through again and the posts float in the air
 * as gold cards. Cards fade, tilt and blur away toward the top and bottom edges as they scroll.
 */

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

function useShown() {
  return useSyncExternalStore(groveStore.subscribe, () => groveStore.isShown('posts'))
}

export default function PostList() {
  const [params, setParams] = useSearchParams()
  const activeTag = params.get('tag')
  const [state] = useAsync(() => Promise.all([listPublishedPosts(), listTags()]), [])
  const shown = useShown()
  const scroller = useRef<HTMLDivElement>(null)

  // the camera waits in the leaves until there is something to show (or an error to report)
  const loaded = state.status !== 'loading'
  useEffect(() => {
    groveStore.setReady('posts', loaded)
  }, [loaded])
  useEffect(() => () => groveStore.setReady('posts', false), [])

  const toggleTag = (name: string) => {
    const next = new URLSearchParams(params)
    if (activeTag === name) next.delete('tag')
    else next.set('tag', name)
    setParams(next, { replace: true })
  }

  // each card's place in the view: near the edges it drifts back, tilts and dissolves
  const layout = useCallback(() => {
    const el = scroller.current
    if (!el) return
    const view = el.getBoundingClientRect()
    const mid = view.top + view.height / 2
    const half = view.height / 2
    for (const card of el.querySelectorAll<HTMLElement>('.gpost')) {
      const r = card.getBoundingClientRect()
      const d = Math.max(-1.6, Math.min(1.6, (r.top + r.height / 2 - mid) / half))
      const a = Math.abs(d)
      const away = smooth(0.45, 1.05, a)
      const fade = 1 - smooth(0.6, 1.02, a)
      card.style.setProperty('--fade', String(fade))
      // clickable for as long as any of it can be seen
      card.style.pointerEvents = fade < 0.03 ? 'none' : ''
      card.style.setProperty('--tilt', `${(-d * 16 * smooth(0.2, 1.1, a)).toFixed(2)}deg`)
      card.style.setProperty('--depth', `${(-away * 160).toFixed(1)}px`)
      card.style.setProperty('--blur', `${(away * 5).toFixed(2)}px`)
    }
    const range = el.scrollHeight - el.clientHeight
    groveStore.setScroll(range > 0 ? el.scrollTop / range : 0)
  }, [])

  const frame = useRef(0)
  const onScroll = useCallback(() => {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      layout()
    })
  }, [layout])

  const posts = state.status === 'ready' ? state.data[0] : []
  const visible = activeTag ? posts.filter((p) => p.tags.some((t) => t.name === activeTag)) : posts
  useLayoutEffect(() => {
    layout()
  }, [layout, visible.length, activeTag, shown])
  useEffect(() => {
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('resize', onScroll)
      cancelAnimationFrame(frame.current)
      groveStore.setScroll(0)
    }
  }, [onScroll])

  const tags = state.status === 'ready' ? state.data[1] : []

  return (
    <div className={`grove-posts ${shown ? 'is-shown' : ''}`}>
      <header className="grove-posts__bar">
        <h1 className="grove-posts__title">文章</h1>
        <Link to="/" className="pill-button" onClick={() => groveStore.setView('home')}>首頁</Link>
      </header>

      {!shown && state.status === 'loading' && <p className="grove-posts__wait" role="status">林中尋找文章…</p>}

      <div className="grove-posts__scroller" ref={scroller} onScroll={onScroll}>
        <div className="grove-posts__inner">
          {state.status === 'error' && <ErrorMessage error={state.error} />}
          {state.status === 'ready' && (
            <>
              {tags.length > 0 && (
                <div className="grove-tags" role="group" aria-label="依標籤篩選">
                  <TagChip active={!activeTag} onClick={() => activeTag && toggleTag(activeTag)}>全部</TagChip>
                  {tags.map((t) => (
                    <TagChip key={t.id} active={activeTag === t.name} onClick={() => toggleTag(t.name)}>
                      {t.name}
                    </TagChip>
                  ))}
                </div>
              )}
              {visible.length === 0 ? (
                <p className="status">{activeTag ? '這個標籤還沒有文章。' : '還沒有文章。'}</p>
              ) : (
                <ol className="grove-list">
                  {visible.map((post, i) => (
                    <li key={post.id} className="gpost" style={{ '--i': Math.min(i, 6) } as CSSProperties}>
                      <div className="gpost__in">
                        <div className="gpost__float">
                          <article className="gcard">
                            {/* the flowing line runs around the outside of the card, never over its text */}
                            <FlowBorder />
                            <time dateTime={post.published_at}>{formatDate(post.published_at)}</time>
                            <h2>
                              <Link to={`/posts/${encodeURIComponent(post.slug)}`}>{post.title}</Link>
                            </h2>
                            {post.subtitle && <p className="gcard__subtitle">{post.subtitle}</p>}
                            {post.tags.length > 0 && (
                              <div className="gcard__tags">
                                {post.tags.map((t) => (
                                  <TagChip key={t.id} active={activeTag === t.name} onClick={() => toggleTag(t.name)}>
                                    {t.name}
                                  </TagChip>
                                ))}
                              </div>
                            )}
                          </article>
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}
          <ModelCredit className="grove-posts__credit" />
        </div>
      </div>
    </div>
  )
}
