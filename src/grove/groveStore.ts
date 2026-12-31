/**
 * The forest scene is shared by the homepage and the post list. Pages tell it which view they
 * want and when their content is ready; the scene tells pages when the camera has arrived.
 * State is kept here so it survives the scene loading lazily (or never loading without WebGL).
 */

export type GroveView = 'home' | 'posts'

export interface GroveTarget {
  setView(view: GroveView): void
  setReady(view: GroveView, ready: boolean): void
  setScroll(v: number): void
}

type Listener = () => void

let target: GroveTarget | null = null
let view: GroveView = 'home'
const ready: Record<GroveView, boolean> = { home: false, posts: false }
let scroll = 0
/** the view the camera has pushed through to (null while among the leaves) */
let arrived: GroveView | null = null
/** without a scene (no WebGL) pages show their content straight away */
let unavailable = false
const listeners = new Set<Listener>()
const emit = () => listeners.forEach((l) => l())

export const groveStore = {
  setView(v: GroveView) {
    view = v
    target?.setView(v)
  },
  setReady(v: GroveView, r: boolean) {
    ready[v] = r
    target?.setReady(v, r)
  },
  setScroll(v: number) {
    scroll = v
    target?.setScroll(v)
  },

  /** the scene connects itself and receives the current state */
  attach(t: GroveTarget) {
    target = t
    t.setView(view)
    t.setReady('posts', ready.posts)
    t.setScroll(scroll)
  },
  detach(t: GroveTarget) {
    if (target === t) target = null
    this.setArrived(null)
  },
  setArrived(v: GroveView | null) {
    if (arrived === v) return
    arrived = v
    emit()
  },
  setUnavailable() {
    unavailable = true
    emit()
  },

  subscribe(l: Listener) {
    listeners.add(l)
    return () => listeners.delete(l)
  },
  /** has the camera reached this view (or is there no scene to wait for)? */
  isShown(v: GroveView) {
    return unavailable || arrived === v
  },
}
