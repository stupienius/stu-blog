import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import {
  beamFrag, beamVert, glyphFrag, glyphVert, groundFrag, haloFrag, haloVert, leafFrag, leafVert,
  moteFrag, moteVert, solidFrag, statueFrag, statueVert, worldVert,
} from './groveShaders'
import {
  loadGlyphFont, makeGlyphAtlas, makeGroundCircleTexture, makeHaloTexture, makeLeafAtlas,
} from './groveTextures'
import { groveStore, type GroveTarget, type GroveView } from './groveStore'

/**
 * A Buddha woven from flowing lines of light, sitting in a clearing deep in a dark forest.
 *
 * Intro: the camera starts buried in dense leaves. Once the model has loaded it pushes forward
 * through them (the leaves ahead are swept aside), and the figure is woven from the lotus up.
 * Afterwards leaves around the clearing now and then flash gold and turn into Sanskrit
 * syllables that float straight up. The statue turns a little toward the pointer and the camera
 * drifts with it, so the layers of leaves shift against each other.
 *
 * The post list shares the scene: changing view pulls the camera back into the leaves, waits
 * there until the new page's content is ready, then pushes through again to that view.
 */

const STATUE_HEIGHT = 1.7          // scene units (the model is scaled to this)
const FOV = 34
const START = new THREE.Vector3(0, 1.15, 14.6)
const LOOK = new THREE.Vector3(0, 0.98, 0)
const LOOK_START = new THREE.Vector3(0, 1.1, 0)
const PUSH_SECONDS = 5.2
const PULL_SECONDS = 2.4           // back into the leaves when changing view
// the post list: a little further back and looking up into the light, cards float in front
const POSTS_OFFSET = new THREE.Vector3(0, 0.3, 0.9)
const POSTS_LOOK = new THREE.Vector3(0, 2.05, 0)
const BUILD_DELAY = 1.6            // after the push starts
const BUILD_SECONDS = 3.4
const MIN_COVER = 1.6              // seconds: on arrival the leaves are seen at least this long
const MIN_COVER_AGAIN = 0.5        // …and when changing view
const MAX_COVER_MS = 12000         // push through anyway if the model never arrives
const ARRIVED_AT = 0.72            // push progress at which a page's content is shown
// leaves per cluster (relative to the original design) and their size to keep the cover
const LEAF_DENSITY = 0.62
const LEAF_GROW = 1.18
const MAX_YAW = THREE.MathUtils.degToRad(16)
const FOLLOW = 2.6
const GLYPH_POOL = 160
// vertical distance between stacked syllables, in glyph sizes (small enough that they touch)
const GLYPH_STEP = 0.5
// lines of syllables (cells in the glyph atlas, top to bottom): oṃ maṇi padme hūṃ, and seed syllables
const MANTRA_LINES = [
  [0, 1, 2, 3, 4, 5],
  [0, 1, 2, 3, 4, 5],
  [0, 7, 8, 9],
  [0, 6, 12, 11],
  [0, 13, 14, 15, 10],
]

// rendering budget: the pixel ratio starts at MAX_DPR and is lowered while frames run slow
const MAX_DPR = 1.25
const MIN_DPR = 0.6
const SLOW_FRAME = 1 / 40          // seconds: slower than this on average and the resolution drops
const FAST_FRAME = 1 / 55

const GOLD = new THREE.Color(1.0, 0.68, 0.26)
const JADE = new THREE.Color(0.28, 0.95, 0.78)
const FOG = new THREE.Color(0.003, 0.008, 0.006)

export interface BuddhaGroveOptions {
  modelUrl: string
  dracoPath: string
  reducedMotion?: boolean
  /** first frame drawn (leaves visible) */
  onFirstFrame?: () => void
  /** the model has loaded */
  onReady?: () => void
}

function rng(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

interface LeafData {
  pos: number[]
  rot: number[]
  seed: number[]
}

export class BuddhaGrove implements GroveTarget {
  private renderer: THREE.WebGLRenderer
  private composer: EffectComposer
  private bloom: UnrealBloomPass
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(FOV, 1, 0.04, 80)
  private pivot = new THREE.Group()
  private shared = {
    uTime: { value: 0 },
    uGlow: { value: 0 },
    uIntro: { value: 1 },
    uPush: { value: 0 },
    uFog: { value: FOG.clone() },
    uFogDensity: { value: 0.085 },
    uGold: { value: GOLD.clone() },
    uJade: { value: JADE.clone() },
  }
  private leafMat!: THREE.ShaderMaterial
  private groundMat!: THREE.ShaderMaterial
  private statueMat: THREE.ShaderMaterial
  private haloMat: THREE.ShaderMaterial
  private glyphMat: THREE.ShaderMaterial
  private beamMat!: THREE.ShaderMaterial
  private moteMat!: THREE.ShaderMaterial
  private glyphGeo!: THREE.InstancedBufferGeometry
  private glyphCursor = 0
  private forestConvert!: THREE.InstancedBufferAttribute
  private forestPos: number[] = []
  /** forest leaves that can be seen from the resting camera: the ones that may turn into glyphs */
  private candidates: number[] = []
  private convertedAt = new Map<number, number>()
  private nextGlyph = 0
  private glyphsReady = false
  private textures: THREE.Texture[] = []
  private disposables: { dispose(): void }[] = []

  private time = 0
  private last = 0
  private raf = 0
  private destroyed = false
  private firstFrame = false
  private loaded = false
  /** 0 = among the leaves, 1 = arrived at the view; eased for the camera */
  private push = 0
  private view: GroveView = 'home'
  private wanted: GroveView = 'home'
  private postsReady = false
  private coverSince = 0
  private minCover = MIN_COVER
  private scrollTarget = 0
  private scroll = 0
  private introMesh!: THREE.Mesh
  /** current pixel ratio, adapted to how fast frames are drawn */
  private dpr = 1
  private frameAvg = 1 / 60
  private frameCount = 0
  private buildStart = -1
  private model: THREE.Object3D | null = null
  private restPos = new THREE.Vector3(0, 1.25, 5.6)
  private pointer = new THREE.Vector2()
  private pointerTarget = new THREE.Vector2()
  private yaw = 0
  private raycaster = new THREE.Raycaster()
  private lastHover = 0
  private created = performance.now()
  private ro: ResizeObserver
  private canvas: HTMLCanvasElement
  private opts: BuddhaGroveOptions

  constructor(canvas: HTMLCanvasElement, opts: BuddhaGroveOptions) {
    this.canvas = canvas
    this.opts = opts
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: import.meta.env.DEV })
    this.renderer.setClearColor(FOG, 1)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.15
    this.scene.background = FOG.clone()

    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 2 })
    this.composer = new EffectComposer(this.renderer, rt)
    this.composer.addPass(new RenderPass(this.scene, this.camera))
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.5, 0.9)
    this.composer.addPass(this.bloom)
    this.composer.addPass(new OutputPass())

    const leafTex = this.track(makeLeafAtlas())
    this.buildForest(leafTex)
    this.buildGround()
    this.buildLight()

    this.statueMat = new THREE.ShaderMaterial({
      vertexShader: statueVert,
      fragmentShader: statueFrag,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: this.shared.uTime,
        uGold: this.shared.uGold,
        uJade: this.shared.uJade,
        uBuild: { value: 0 },
        uHeight: { value: STATUE_HEIGHT },
        uScale: { value: 1 },
      },
    })
    this.haloMat = new THREE.ShaderMaterial({
      vertexShader: haloVert,
      fragmentShader: haloFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: this.shared.uTime,
        uGold: this.shared.uGold,
        uJade: this.shared.uJade,
        uTex: { value: null },
        uOn: { value: 0 },
      },
    })
    this.glyphMat = new THREE.ShaderMaterial({
      vertexShader: glyphVert,
      fragmentShader: glyphFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: this.shared.uTime, uGold: this.shared.uGold, uTex: { value: null } },
    })
    this.buildGlyphs()
    this.scene.add(this.pivot)

    if (opts.reducedMotion) {
      this.shared.uIntro.value = 0
    }

    this.dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR)
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(canvas)
    this.resize()

    window.addEventListener('pointermove', this.onPointer, { passive: true })
    document.documentElement.addEventListener('pointerleave', this.onLeave)
    window.addEventListener('blur', this.onLeave)
    canvas.addEventListener('click', this.onClick)
    canvas.addEventListener('pointermove', this.onHover, { passive: true })

    // the font arrives in the background; halo and glyphs are drawn once it has
    loadGlyphFont().then(() => {
      if (this.destroyed) return
      this.haloMat.uniforms.uTex.value = this.track(makeHaloTexture())
      this.groundMat.uniforms.uCircle.value = this.track(makeGroundCircleTexture())
      this.glyphMat.uniforms.uTex.value = this.track(makeGlyphAtlas())
      this.glyphsReady = true
    })

    groveStore.attach(this)
    this.load().catch((err) => console.warn('[BuddhaGrove] could not load the model:', err))
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.frame)
  }

  private track<T extends THREE.Texture>(t: T): T {
    this.textures.push(t)
    return t
  }

  // ---------------- scene building ----------------

  private buildForest(leafTex: THREE.Texture) {
    this.leafMat = new THREE.ShaderMaterial({
      vertexShader: leafVert,
      fragmentShader: leafFrag,
      side: THREE.DoubleSide,
      alphaToCoverage: true,
      uniforms: { ...this.shared, uLeaf: { value: leafTex } },
    })
    const rand = rng(7)
    const forest: LeafData = { pos: [], rot: [], seed: [] }
    const intro: LeafData = { pos: [], rot: [], seed: [] }
    const gauss = () => (rand() + rand() + rand() - 1.5) / 1.5

    const addLeaf = (d: LeafData, x: number, y: number, z: number, size: number, faceCam = 0.5) => {
      d.pos.push(x, y, z)
      // mostly facing the clearing (+z toward the camera), with plenty of variety
      const yaw = (rand() - 0.5) * Math.PI * (2 - faceCam * 1.4)
      const pitch = (rand() - 0.5) * 1.6 - 0.25
      const roll = rand() * Math.PI * 2
      d.rot.push(yaw, pitch, roll, size)
      const atlas = rand() < 0.55 ? 0 : rand() < 0.5 ? 3 : rand() < 0.6 ? 1 : 2
      d.seed.push(Math.pow(rand(), 1.3), atlas, rand(), 0)
    }
    const cluster = (d: LeafData, cx: number, cy: number, cz: number, r: number, n: number, size: number) => {
      for (let i = 0; i < n; i++) {
        // leaves sit on the outside of a rough ball
        const u = rand() * Math.PI * 2
        const v = Math.acos(2 * rand() - 1)
        const rr = r * (0.55 + 0.45 * Math.cbrt(rand()))
        addLeaf(d, cx + Math.sin(v) * Math.cos(u) * rr, cy + Math.cos(v) * rr * 0.8, cz + Math.sin(v) * Math.sin(u) * rr, size * (0.7 + 0.6 * rand()))
      }
    }
    // The clearing is a rounded hollow in the wood: leaves sit on nested dome-shaped shells around it,
    // each further one larger, darker in the fog and made of bigger leaves, with gaps in the nearer
    // shells so the deeper ones show through. A rounded arch is left open toward the camera.
    const C = { x: 0, z: 0.35 }
    const opening = (x: number, y: number, z: number) =>
      z > 0.9 && Math.abs(x) < 2.0 + (z - 0.9) * 0.8 && y < 2.7 + (z - 0.9) * 0.45 - (x * x) * 0.08
    const shells = [
      { k: 1.0, n: 150, leaves: 70, r: 0.55, size: 0.17, gaps: 0.25 },
      { k: 1.45, n: 170, leaves: 75, r: 0.75, size: 0.2, gaps: 0.15 },
      { k: 2.1, n: 170, leaves: 80, r: 1.0, size: 0.26, gaps: 0.05 },
      { k: 3.0, n: 130, leaves: 75, r: 1.4, size: 0.36, gaps: 0 },
    ]
    const A = 3.7      // horizontal radius of the innermost shell
    const B = 4.6      // its height
    for (const sh of shells) {
      for (let i = 0; i < sh.n; i++) {
        const th = rand() * Math.PI * 2
        // more clusters low down, where the walls are, fewer toward the crown
        const ph = Math.asin(rand()) * (rand() < 0.5 ? 1 : 0.85)
        const thick = 1 + (rand() - 0.5) * 0.22
        const x = C.x + Math.cos(ph) * Math.cos(th) * A * sh.k * thick
        const y = -0.1 + Math.sin(ph) * B * Math.sqrt(sh.k) * thick
        const z = C.z + Math.cos(ph) * Math.sin(th) * A * sh.k * 0.9 * thick
        if (opening(x, y, z)) continue
        // the hole in the crown the light falls through
        if (Math.hypot(x - C.x, z - C.z) < 1.7 + rand() * 0.5 && y > 2.5) continue
        // a dark niche straight behind the statue in the two nearest shells
        if (sh.k < 2 && Math.abs(Math.atan2(z - C.z, x - C.x) + Math.PI / 2) < 0.28 && y < 2.5) continue
        // ragged gaps so the next shell shows through
        const gap = Math.sin(th * 5 + sh.k * 3) * Math.sin(ph * 7 + th * 2 + sh.k) + (rand() - 0.5) * 0.4
        if (gap > 1 - sh.gaps * 2.4) continue
        cluster(forest, x, Math.max(0.05, y), z, sh.r * (0.75 + rand() * 0.6), Math.round(sh.leaves * LEAF_DENSITY * (0.7 + rand() * 0.6)), sh.size * LEAF_GROW)
      }
    }
    // low undergrowth around the clearing
    for (let i = 0; i < 80; i++) {
      const a = rand() * Math.PI * 2
      const r = 2.6 + rand() * 3.5
      const x = Math.cos(a) * r
      const z = 0.35 + Math.sin(a) * r * 0.9
      if (opening(x, 0.4, z) || (z > 1.3 && Math.abs(x) < 2.6)) continue
      cluster(forest, x, 0.25 + rand() * 0.5, z, 0.45 + rand() * 0.5, Math.round(55 * LEAF_DENSITY), 0.15 * LEAF_GROW)
    }
    // foliage framing the shot close to the camera, top corners
    for (const sx of [-1, 1]) {
      cluster(forest, sx * 1.7, 2.35, 3.6, 0.55, 110, 0.15)
      cluster(forest, sx * 2.4, 1.9, 2.8, 0.6, 100, 0.17)
      cluster(forest, sx * 2.1, 0.15, 3.8, 0.5, 70, 0.14)
    }
    // the thicket the camera starts in, packed densely around its path
    // (nothing within ~2 of the starting camera, so the first thing seen is leaves, not a green blur)
    for (let i = 0; i < 3000; i++) {
      const z = 8.0 + rand() * 5.2
      const x = gauss() * 2.6
      const y = 1.15 + gauss() * 1.8
      if (z > START.z - 2.1 - Math.hypot(x, y - START.y) * 0.3) continue
      addLeaf(intro, x, y, z, 0.13 + rand() * 0.19, 0.9)
    }

    const forestMesh = this.leafMesh(forest)
    this.forestConvert = forestMesh.geometry.getAttribute('aConvert') as THREE.InstancedBufferAttribute
    this.forestPos = forest.pos
    this.introMesh = this.leafMesh(intro)
    this.scene.add(forestMesh, this.introMesh)
  }

  private leafMesh(d: LeafData) {
    const plane = new THREE.PlaneGeometry(1, 1, 2, 2)
    const geo = new THREE.InstancedBufferGeometry()
    geo.index = plane.index
    geo.setAttribute('position', plane.getAttribute('position'))
    geo.setAttribute('uv', plane.getAttribute('uv'))
    const n = d.pos.length / 3
    geo.setAttribute('aPos', new THREE.InstancedBufferAttribute(new Float32Array(d.pos), 3))
    geo.setAttribute('aRot', new THREE.InstancedBufferAttribute(new Float32Array(d.rot), 4))
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(d.seed), 4))
    const conv = new THREE.InstancedBufferAttribute(new Float32Array(n).fill(-1e4), 1)
    conv.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aConvert', conv)
    geo.instanceCount = n
    plane.dispose()
    this.disposables.push(geo)
    const mesh = new THREE.Mesh(geo, this.leafMat)
    mesh.frustumCulled = false
    return mesh
  }

  private buildGround() {
    this.groundMat = new THREE.ShaderMaterial({
      vertexShader: worldVert,
      fragmentShader: groundFrag,
      uniforms: { ...this.shared, uCircle: { value: null }, uCircleOn: { value: 0 } },
    })
    const g = new THREE.PlaneGeometry(60, 60)
    g.rotateX(-Math.PI / 2)
    this.disposables.push(g)
    this.scene.add(new THREE.Mesh(g, this.groundMat))

    const rand = rng(21)
    const rockMat = new THREE.ShaderMaterial({
      vertexShader: worldVert,
      fragmentShader: solidFrag,
      uniforms: { ...this.shared, uBase: { value: new THREE.Color(0.035, 0.035, 0.03) }, uMoss: { value: new THREE.Color(0.09, 0.16, 0.035) }, uScale: { value: 2.2 } },
    })
    const rock = (x: number, z: number, sx: number, sy: number, sz: number) => {
      const ico = new THREE.IcosahedronGeometry(1, 5)
      ico.deleteAttribute('normal')
      ico.deleteAttribute('uv')
      const geo = mergeVertices(ico)
      ico.dispose()
      const ph = rand() * 10
      const p = geo.getAttribute('position') as THREE.BufferAttribute
      const v = new THREE.Vector3()
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i)
        const k = 1 + 0.18 * Math.sin(v.x * 3.1 + v.z * 2.3 + ph) + 0.1 * Math.sin(v.y * 5.7 + v.x * 4.1 + ph) + 0.04 * Math.sin(v.x * 13 + v.y * 11 + v.z * 9)
        v.multiplyScalar(k)
        if (v.y < 0) v.y *= 0.3
        p.setXYZ(i, v.x, v.y, v.z)
      }
      geo.computeVertexNormals()
      this.disposables.push(geo)
      const m = new THREE.Mesh(geo, rockMat)
      m.scale.set(sx, sy, sz)
      m.position.set(x, -0.02, z)
      m.rotation.y = rand() * 6
      this.scene.add(m)
    }
    rock(1.55, 0.35, 0.62, 0.32, 0.5)
    rock(-1.75, -0.4, 0.45, 0.24, 0.4)
    rock(-0.9, 1.6, 0.22, 0.1, 0.2)
    this.disposables.push(rockMat)

    // trunks standing in the dark beyond the clearing
    const barkMat = new THREE.ShaderMaterial({
      vertexShader: worldVert,
      fragmentShader: solidFrag,
      uniforms: { ...this.shared, uBase: { value: new THREE.Color(0.03, 0.025, 0.02) }, uMoss: { value: new THREE.Color(0.05, 0.08, 0.025) }, uScale: { value: 3 } },
    })
    this.disposables.push(barkMat)
    const trunks: [number, number, number][] = []
    for (const [r, n, w] of [[4.6, 7, 0.28], [6.8, 9, 0.38], [9.5, 11, 0.5]] as const) {
      for (let i = 0; i < n; i++) {
        const a = Math.PI * (1.08 + (i + rand() * 0.6) / n * 0.84)
        const x = Math.cos(a) * r * (1 + (rand() - 0.5) * 0.15)
        const z = 0.35 + Math.sin(a) * r * 0.9
        trunks.push([x, z, w * (0.8 + rand() * 0.4)])
      }
    }
    for (const [x, z, r] of trunks) {
      const geo = new THREE.CylinderGeometry(r * 0.75, r, 14, 14, 1, true)
      this.disposables.push(geo)
      const m = new THREE.Mesh(geo, barkMat)
      m.position.set(x, 7, z)
      m.rotation.z = (rand() - 0.5) * 0.12
      this.scene.add(m)
    }
  }

  private buildLight() {
    this.beamMat = new THREE.ShaderMaterial({
      vertexShader: beamVert,
      fragmentShader: beamFrag,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: this.shared.uTime, uStrength: { value: 0.07 } },
    })
    const cone = new THREE.CylinderGeometry(1.4, 2.3, 8, 40, 1, true)
    this.disposables.push(cone)
    const beam = new THREE.Mesh(cone, this.beamMat)
    beam.position.set(0, 4, 0.35)
    this.scene.add(beam)

    const N = 420
    const rand = rng(3)
    const pos = new Float32Array(N * 3)
    const seed = new Float32Array(N * 4)
    for (let i = 0; i < N; i++) {
      const a = rand() * Math.PI * 2
      const r = Math.sqrt(rand()) * 2.4
      pos.set([Math.cos(a) * r, 0.2 + rand() * 5, 0.35 + Math.sin(a) * r], i * 3)
      seed.set([rand(), rand(), rand(), rand()], i * 4)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4))
    this.disposables.push(g)
    this.moteMat = new THREE.ShaderMaterial({
      vertexShader: moteVert,
      fragmentShader: moteFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: this.shared.uTime, uPx: { value: 1 } },
    })
    const pts = new THREE.Points(g, this.moteMat)
    pts.frustumCulled = false
    this.scene.add(pts)
  }

  private buildGlyphs() {
    const plane = new THREE.PlaneGeometry(1, 1)
    const geo = new THREE.InstancedBufferGeometry()
    geo.index = plane.index
    geo.setAttribute('position', plane.getAttribute('position'))
    geo.setAttribute('uv', plane.getAttribute('uv'))
    const pos = new THREE.InstancedBufferAttribute(new Float32Array(GLYPH_POOL * 3), 3)
    const data = new THREE.InstancedBufferAttribute(new Float32Array(GLYPH_POOL * 4), 4)
    for (let i = 0; i < GLYPH_POOL; i++) data.setX(i, -1e4)
    pos.setUsage(THREE.DynamicDrawUsage)
    data.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aPos', pos)
    geo.setAttribute('aData', data)
    geo.instanceCount = GLYPH_POOL
    plane.dispose()
    this.glyphGeo = geo
    this.disposables.push(geo)
    const mesh = new THREE.Mesh(geo, this.glyphMat)
    mesh.frustumCulled = false
    mesh.renderOrder = 2
    this.scene.add(mesh)
  }

  private async load() {
    const draco = new DRACOLoader().setDecoderPath(this.opts.dracoPath)
    const loader = new GLTFLoader().setDRACOLoader(draco)
    const gltf = await loader.loadAsync(this.opts.modelUrl)
    draco.dispose()
    if (this.destroyed) return

    const box = new THREE.Box3().setFromObject(gltf.scene)
    const size = box.getSize(new THREE.Vector3())
    const centre = box.getCenter(new THREE.Vector3())
    const s = STATUE_HEIGHT / size.y
    this.statueMat.uniforms.uScale.value = s
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (mesh.isMesh) {
        mesh.material = this.statueMat
        mesh.frustumCulled = false
      }
    })
    const root = new THREE.Group()
    root.add(gltf.scene)
    root.scale.setScalar(s)
    root.position.set(-centre.x * s, -box.min.y * s, -centre.z * s)
    this.pivot.add(root)
    this.model = root

    // the halo hangs just behind the head (head centre is about 88% of the way up)
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(2.15, 2.15), this.haloMat)
    halo.position.set(0, STATUE_HEIGHT * 0.88, -0.32)
    halo.renderOrder = 1
    this.disposables.push(halo.geometry)
    this.pivot.add(halo)

    this.loaded = true
    this.opts.onReady?.()
  }

  // ---------------- views (see groveStore) ----------------

  setView(view: GroveView) {
    this.wanted = view
  }

  setReady(view: GroveView, ready: boolean) {
    if (view === 'posts') this.postsReady = ready
  }

  setScroll(v: number) {
    this.scrollTarget = v
  }

  private viewReady(view: GroveView) {
    if (view === 'posts') return this.postsReady
    return this.loaded || performance.now() - this.created > MAX_COVER_MS
  }

  /** Moves `push` toward the wanted view: back into the leaves first if the view changes. */
  private stepPush(dt: number, reduced: boolean) {
    if (this.wanted !== this.view && (reduced || this.push <= 0)) {
      this.view = this.wanted
      this.coverSince = this.time
      this.minCover = MIN_COVER_AGAIN
    }
    const go = this.wanted === this.view && this.viewReady(this.view) && (reduced || this.time - this.coverSince >= this.minCover)
    if (reduced) this.push = go ? 1 : 0
    else if (go) this.push = Math.min(1, this.push + dt / PUSH_SECONDS)
    else this.push = Math.max(0, this.push - dt / PULL_SECONDS)

    // the figure is woven once, as the camera first comes through the leaves
    if (this.loaded && this.buildStart < 0 && this.push > 0 && this.view === 'home') {
      this.buildStart = reduced ? this.time - BUILD_SECONDS : this.time + Math.max(0, BUILD_DELAY - this.push * PUSH_SECONDS)
    }
    groveStore.setArrived(this.wanted === this.view && this.push >= ARRIVED_AT ? this.view : null)
  }

  // ---------------- interaction ----------------

  private onPointer = (e: PointerEvent) => {
    if (this.opts.reducedMotion || e.pointerType === 'touch') return
    this.pointerTarget.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1)
  }

  private onLeave = () => {
    this.pointerTarget.set(0, 0)
  }

  private hitsStatue(clientX: number, clientY: number) {
    if (!this.model) return false
    const r = this.canvas.getBoundingClientRect()
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1)
    this.raycaster.setFromCamera(ndc, this.camera)
    return this.raycaster.intersectObject(this.model, true).length > 0
  }

  /** Clicking the statue weaves it again. */
  private onClick = (e: MouseEvent) => {
    if (!this.loaded || this.opts.reducedMotion || this.buildStart < 0 || this.view !== 'home') return
    if (this.time - this.buildStart < BUILD_SECONDS) return
    if (!this.hitsStatue(e.clientX, e.clientY)) return
    this.buildStart = this.time
  }

  private onHover = (e: PointerEvent) => {
    if (!this.loaded || this.opts.reducedMotion || e.pointerType === 'touch') return
    if (this.view !== 'home') {
      this.canvas.style.cursor = ''
      return
    }
    const now = performance.now()
    if (now - this.lastHover < 100) return
    this.lastHover = now
    this.canvas.style.cursor = this.hitsStatue(e.clientX, e.clientY) ? 'pointer' : ''
  }

  // ---------------- layout ----------------

  private resize() {
    const dpr = this.dpr
    const w = Math.max(1, this.canvas.clientWidth)
    const h = Math.max(1, this.canvas.clientHeight)
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(w, h, false)
    this.composer.setPixelRatio(dpr)
    this.composer.setSize(w, h)
    this.bloom.resolution.set(w * dpr * 0.5, h * dpr * 0.5)
    this.moteMat.uniforms.uPx.value = dpr * (h / 900)
    const aspect = w / h
    this.camera.aspect = aspect
    this.camera.updateProjectionMatrix()
    // the statue and its halo fit the height; on narrow screens step back until the halo fits the width
    const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2))
    const dist = Math.max(6.1, 1.45 / (tan * aspect))
    this.restPos.set(0, 1.25 + (dist - 6.1) * 0.04, dist)

    // forest leaves visible from the resting camera may later turn into glyphs
    const cam = this.camera.clone()
    cam.position.copy(this.restPos)
    cam.lookAt(LOOK)
    cam.updateMatrixWorld()
    const v = new THREE.Vector3()
    this.candidates = []
    for (let i = 0; i < this.forestPos.length / 3; i++) {
      v.set(this.forestPos[i * 3], this.forestPos[i * 3 + 1], this.forestPos[i * 3 + 2])
      if (v.z > 2.2 || v.distanceTo(this.restPos) < 3) continue
      if (Math.abs(v.x) < 1.0 && v.y < 2.4 && v.z > -1) continue   // not on top of the statue
      v.project(cam)
      if (Math.abs(v.x) < 0.92 && v.y > -0.6 && v.y < 0.92) this.candidates.push(i)
    }
  }

  // ---------------- animation ----------------

  private spawnGlyph() {
    if (!this.candidates.length) return
    let leaf = -1
    for (let tries = 0; tries < 8; tries++) {
      const c = this.candidates[Math.floor(Math.random() * this.candidates.length)]
      const at = this.convertedAt.get(c)
      if (at === undefined || this.time - at > 12) {
        leaf = c
        break
      }
    }
    if (leaf < 0) return
    this.convertedAt.set(leaf, this.time)
    this.forestConvert.setX(leaf, this.time)
    this.forestConvert.addUpdateRange(leaf, 1)
    this.forestConvert.needsUpdate = true

    // a whole line of mantra leaves the leaf at once: syllables stacked top to bottom, touching,
    // rising together (same start and seed, so they sway as one column)
    const pos = this.glyphGeo.getAttribute('aPos') as THREE.InstancedBufferAttribute
    const data = this.glyphGeo.getAttribute('aData') as THREE.InstancedBufferAttribute
    const line = MANTRA_LINES[Math.floor(Math.random() * MANTRA_LINES.length)]
    const size = 0.2 + Math.random() * 0.07
    const step = size * GLYPH_STEP
    const seed = Math.random()
    const [x, y, z] = [this.forestPos[leaf * 3], this.forestPos[leaf * 3 + 1], this.forestPos[leaf * 3 + 2]]
    line.forEach((cell, j) => {
      const i = this.glyphCursor
      this.glyphCursor = (this.glyphCursor + 1) % GLYPH_POOL
      pos.setXYZ(i, x, y + (line.length - 1 - j) * step, z)
      data.setXYZW(i, this.time + 0.2, cell, seed, size)
    })
    pos.needsUpdate = true
    data.needsUpdate = true
  }

  private frame = (now: number) => {
    this.raf = 0
    if (this.destroyed) return
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000))
    this.last = now
    const reduced = !!this.opts.reducedMotion
    this.time += reduced ? 0 : dt
    this.shared.uTime.value = this.time

    // pointer: the statue turns toward it, the camera drifts a little the other way
    const k = 1 - Math.exp(-dt * FOLLOW)
    this.pointer.lerp(this.pointerTarget, k)
    const targetYaw = this.pointer.x * MAX_YAW
    this.yaw += (targetYaw - this.yaw) * k
    this.pivot.rotation.y = this.yaw

    // camera: buried in leaves, breathing gently, then pushed through to the view
    this.stepPush(dt, reduced)
    const push = this.push
    const e = easeInOut(push)
    const posts = this.view === 'posts'
    // on the post list the scene drifts gently with the scroll (slower than the cards: depth)
    this.scroll += (this.scrollTarget - this.scroll) * (reduced ? 1 : 1 - Math.exp(-dt * 4))
    const drift = posts ? (0.5 - this.scroll) * 0.5 : 0
    const restPos = posts ? this.restPos.clone().add(POSTS_OFFSET) : this.restPos.clone()
    restPos.y += drift
    const restLook = (posts ? POSTS_LOOK : LOOK).clone()
    restLook.y += drift * 1.3
    const breathe = Math.sin(this.time * 0.7) * 0.05 * (1 - e)
    const pos = new THREE.Vector3().lerpVectors(START, restPos, e)
    pos.x += this.pointer.x * 0.32 * e
    pos.y += -this.pointer.y * 0.14 * e + breathe
    pos.z += breathe * 2
    this.camera.position.copy(pos)
    const look = new THREE.Vector3().lerpVectors(LOOK_START, restLook, e)
    this.camera.lookAt(look)
    this.shared.uIntro.value = reduced ? 0 : 1 - smoothstep(0.35, 0.8, push)
    this.shared.uPush.value = smoothstep(0, 0.12, push)
    // the starting thicket is behind the camera once it is through: don't draw it
    this.introMesh.visible = push < 1
    // the post list has no statue (it is swapped out while the camera is in the leaves)
    this.pivot.visible = !posts

    // the figure is woven, then its light spreads
    const build = this.buildStart < 0 ? 0 : reduced ? 1 : Math.min(1, Math.max(0, (this.time - this.buildStart) / BUILD_SECONDS))
    this.statueMat.uniforms.uBuild.value = easeInOut(build)
    const on = posts || this.buildStart < 0 ? 0 : reduced ? 1 : smoothstep(0.55, 1, build)
    this.shared.uGlow.value = on
    this.haloMat.uniforms.uOn.value = this.glyphsReady ? on : 0
    this.groundMat.uniforms.uCircleOn.value = this.glyphsReady ? on : 0
    this.beamMat.uniforms.uStrength.value = 0.035 + 0.05 * e

    if (!reduced && this.glyphsReady && (build >= 1 || posts) && this.time >= this.nextGlyph) {
      this.spawnGlyph()
      this.nextGlyph = this.time + 0.9 + Math.random() * 0.9
    }

    this.composer.render(dt)
    this.adaptResolution(dt)
    if (!this.firstFrame) {
      this.firstFrame = true
      this.opts.onFirstFrame?.()
    }
    this.raf = requestAnimationFrame(this.frame)
  }

  /**
   * Keeps the frame rate up on slower machines: when frames take too long on average the canvas
   * is drawn at a lower resolution (and higher again once there is room).
   */
  private adaptResolution(dt: number) {
    if (document.hidden || dt <= 0) return
    this.frameAvg += (dt - this.frameAvg) * 0.05
    if (++this.frameCount < 45) return
    const cap = Math.min(window.devicePixelRatio || 1, MAX_DPR)
    let next = this.dpr
    if (this.frameAvg > SLOW_FRAME) next = Math.max(MIN_DPR, this.dpr * 0.8)
    else if (this.frameAvg < FAST_FRAME && this.dpr < cap) next = Math.min(cap, this.dpr * 1.1)
    if (Math.abs(next - this.dpr) > 0.01) {
      this.dpr = next
      this.frameCount = 0
      this.resize()
    }
  }

  destroy() {
    this.destroyed = true
    groveStore.detach(this)
    cancelAnimationFrame(this.raf)
    this.ro.disconnect()
    window.removeEventListener('pointermove', this.onPointer)
    document.documentElement.removeEventListener('pointerleave', this.onLeave)
    window.removeEventListener('blur', this.onLeave)
    this.canvas.removeEventListener('click', this.onClick)
    this.canvas.removeEventListener('pointermove', this.onHover)
    this.model?.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (mesh.isMesh) mesh.geometry.dispose()
    })
    for (const d of this.disposables) d.dispose()
    for (const t of this.textures) t.dispose()
    for (const m of [this.leafMat, this.groundMat, this.statueMat, this.haloMat, this.glyphMat, this.beamMat, this.moteMat]) m.dispose()
    this.composer.dispose()
    this.renderer.dispose()
  }
}

function smoothstep(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
