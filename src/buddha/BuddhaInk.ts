import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { compositeFrag, geoFrag, geoVert, quadVert } from './inkShaders'

/**
 * A 3D Buddha rendered as a flat ink painting on rice paper.
 *
 * The statue is seen from slightly above (BASE_PITCH) and turns a little toward the pointer
 * (at most MAX_YAW sideways, PITCH_UP / PITCH_DOWN vertically),
 * eased with a damped follow. Rendering only runs while something is moving.
 */

const MAX_YAW = THREE.MathUtils.degToRad(20)
// we look down on the statue a little, so turning never shows the underside of the throne
const BASE_PITCH = THREE.MathUtils.degToRad(12)
const PITCH_UP = THREE.MathUtils.degToRad(4)     // pointer at the top edge: tilt back at most this far
const PITCH_DOWN = THREE.MathUtils.degToRad(7)   // pointer at the bottom edge: lean in at most this far
const FOLLOW = 3.2          // 1/s, how quickly the statue catches up with the pointer
const REVEAL_SECONDS = 2.6
const FILL = 0.8            // statue height as a fraction of the viewport height

// head centre and halo radius in model space (glTF, Y up, front = +Z)
const HALO_CENTRE = new THREE.Vector3(0, 1.04, -0.18)
const HALO_RADIUS = 0.2
// where the gold disk is drawn: centred on the head and only just behind it, so the downward view
// doesn't lift it off-centre and turning the statue barely slides it sideways
const HALO_DISK = new THREE.Vector3(-0.018, 1.03, -0.05)
// outer edge of the ears (glTF space, y from the bottom of the throne), for placing page text
const EARS = { y: 0.95, halfWidth: 0.11 }
/**
 * Where the face features sit on the model (glTF space: metres, Y up, front = +Z, y measured
 * from the bottom of the throne) and how the lips are drawn. These can be adjusted live with
 * the dev tuning panel (?tune); bake the values it reports back into DEFAULT_FACE_TUNING.
 */
export interface FaceTuning {
  noseX: number
  noseY: number
  noseZ: number
  noseRadius: number      // reach of the "keep the sides of the nose clean" rule; must cover the alae
  nostrilRadius: number   // reach of the extra shadow in the nostrils and philtrum
  nostrilShade: number    // strength of that shadow
  mouthX: number
  mouthY: number          // the lip seam
  mouthZ: number
  mouthHalfWidth: number
  lipTop: number          // upper lip height, as a fraction of the mouth half-width
  lipBottom: number       // lower lip height, same units
  lipShade: number        // strength of the grey wash on the lips
}

export const DEFAULT_FACE_TUNING: FaceTuning = {
  noseX: -0.014,
  noseY: 0.927,
  noseZ: 0.009,
  noseRadius: 0.035,
  nostrilRadius: 0.014,
  nostrilShade: 1,
  mouthX: -0.015,
  mouthY: 0.8965,
  mouthZ: -0.005,
  mouthHalfWidth: 0.0225,
  lipTop: 0.15,
  lipBottom: 0.29,
  lipShade: 0.55,
}

export type CameraFrame = 'full' | 'head' | 'face'

function srgb(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  return new THREE.Vector3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}

export interface BuddhaInkOptions {
  modelUrl: string
  dracoPath: string
  reducedMotion?: boolean
  /** keep the statue hidden after loading until startReveal() is called (e.g. while clouds cover it) */
  holdReveal?: boolean
  onReady?: () => void
  /** where the ears sit on screen (CSS px from the canvas's left), after load and every resize */
  onLayout?: (layout: StatueLayout) => void
}

export interface StatueLayout {
  leftX: number      // outer edge of the ear on the viewer's left
  rightX: number     // outer edge of the ear on the viewer's right
}

export class BuddhaInk {
  static isSupported(canvas: HTMLCanvasElement): boolean {
    return !!canvas.getContext('webgl2')
  }

  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10)
  private pivot = new THREE.Group()
  private target: THREE.WebGLRenderTarget
  private quadScene = new THREE.Scene()
  private quadCam = new THREE.Camera()
  private compositeMat: THREE.RawShaderMaterial
  private geoMat: THREE.RawShaderMaterial
  private haloCentre = HALO_CENTRE.clone()
  private face: FaceTuning = { ...DEFAULT_FACE_TUNING }
  private mid = 0             // the model is shifted down by this so it turns about its middle
  private frameMode: CameraFrame
  private followPointer = true
  private modelHeight = 1.2
  private camDist = 4

  private yaw = 0
  private pitch = 0
  private targetYaw = 0
  private targetPitch = 0
  private reveal = 0
  private revealHeld = false
  private loaded = false
  private model: THREE.Object3D | null = null
  private raycaster = new THREE.Raycaster()
  private lastHover = 0
  private raf = 0
  private last = 0
  private destroyed = false
  private ro: ResizeObserver

  private canvas: HTMLCanvasElement
  private opts: BuddhaInkOptions

  constructor(canvas: HTMLCanvasElement, opts: BuddhaInkOptions) {
    this.canvas = canvas
    this.opts = opts
    this.revealHeld = !!opts.holdReveal && !opts.reducedMotion
    // ?frame=head / ?frame=face zoom in, for checking the fine lines at full resolution
    const f = new URLSearchParams(location.search).get('frame')
    this.frameMode = f === 'head' || f === 'face' ? f : 'full'
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, premultipliedAlpha: true })
    // outside the statue the canvas is see-through, so layers (clouds) can sit between it and the page
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace

    this.target = new THREE.WebGLRenderTarget(1, 1, {
      count: 2,
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
    })

    this.geoMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: geoVert,
      fragmentShader: geoFrag,
      side: THREE.DoubleSide,
      uniforms: {
        uLight: { value: new THREE.Vector3(-0.45, 0.75, 0.5).normalize() },
        uNear: { value: 1 },
        uFar: { value: 7 },
      },
    })

    this.compositeMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: quadVert,
      fragmentShader: compositeFrag,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tGeo: { value: this.target.textures[0] },
        tTone: { value: this.target.textures[1] },
        uRes: { value: new THREE.Vector2(1, 1) },
        uPx: { value: 1 },
        uReveal: { value: 0 },
        uHalo: { value: new THREE.Vector2(0.5, 0.75) },      // head centre: sets the face area
        uHaloDisk: { value: new THREE.Vector2(0.5, 0.75) },  // centre of the gold disk
        uHaloR: { value: 0.15 },
        uNose: { value: new THREE.Vector2(0.5, 0.7) },
        uNoseR: { value: 0.03 },
        uNostrilR: { value: 0.01 },
        uNostrilShade: { value: DEFAULT_FACE_TUNING.nostrilShade },
        uMouth: { value: new THREE.Vector2(0.5, 0.68) },
        uMouthR: { value: 0.015 },
        uLipTop: { value: DEFAULT_FACE_TUNING.lipTop },
        uLipBottom: { value: DEFAULT_FACE_TUNING.lipBottom },
        uLipShade: { value: DEFAULT_FACE_TUNING.lipShade },
        uOverlay: { value: 0 },   // 1 = paint the lip and nose areas blue, for placing them
        // the composite writes straight to the canvas, so these stay plain sRGB values
        uPaper: { value: srgb('#f3efe6') },
        uInk: { value: srgb('#17161a') },
        uGold: { value: srgb('#c4973f') },
        // ?ink=geo / ?ink=tone show the intermediate buffers, for tuning
        uDebug: { value: ({ geo: 1, tone: 2, shade: 3, ao: 4, cavity: 5, face: 6, nose: 7 } as Record<string, number>)[new URLSearchParams(location.search).get('ink') ?? ''] ?? 0 },
      },
    })
    const tri = new THREE.BufferGeometry()
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
    const quad = new THREE.Mesh(tri, this.compositeMat)
    quad.frustumCulled = false
    this.quadScene.add(quad)

    this.scene.add(this.pivot)

    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(canvas)
    this.resize()

    window.addEventListener('pointermove', this.onPointer, { passive: true })
    document.documentElement.addEventListener('pointerleave', this.onLeave)
    window.addEventListener('blur', this.onLeave)
    canvas.addEventListener('click', this.onClick)
    canvas.addEventListener('pointermove', this.onHover, { passive: true })

    this.load().catch((err) => console.warn('[BuddhaInk] could not load the model:', err))
  }

  private async load() {
    const draco = new DRACOLoader().setDecoderPath(this.opts.dracoPath)
    const loader = new GLTFLoader().setDRACOLoader(draco)
    const gltf = await loader.loadAsync(this.opts.modelUrl)
    draco.dispose()
    if (this.destroyed) return

    const box = new THREE.Box3().setFromObject(gltf.scene)
    const size = box.getSize(new THREE.Vector3())
    this.modelHeight = size.y
    // turn about the statue's middle so it pivots in place
    const mid = (box.min.y + box.max.y) / 2
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (mesh.isMesh) {
        mesh.material = this.geoMat
        mesh.frustumCulled = false
      }
    })
    gltf.scene.position.y = -mid
    this.pivot.add(gltf.scene)
    this.model = gltf.scene
    this.haloCentre.y -= mid
    this.mid = mid
    this.loaded = true
    this.resize()
    if (this.opts.reducedMotion) this.reveal = 1
    this.opts.onReady?.()
    this.kick()
  }

  // ---- live tuning (used by the dev panel) ----

  getFaceTuning(): FaceTuning {
    return { ...this.face }
  }

  setFaceTuning(patch: Partial<FaceTuning>) {
    Object.assign(this.face, patch)
    const u = this.compositeMat.uniforms
    u.uLipTop.value = this.face.lipTop
    u.uLipBottom.value = this.face.lipBottom
    u.uLipShade.value = this.face.lipShade
    u.uNostrilShade.value = this.face.nostrilShade
    if (this.frameMode === 'face') this.resize()
    this.kick()
  }

  setOverlay(on: boolean) {
    this.compositeMat.uniforms.uOverlay.value = on ? 1 : 0
    this.kick()
  }

  setFrame(frame: CameraFrame) {
    this.frameMode = frame
    this.resize()
  }

  /** Stop following the pointer (and face forward), so the panel can be used without turning the statue. */
  setFollowPointer(on: boolean) {
    this.followPointer = on
    if (!on) this.onLeave()
  }

  private onPointer = (e: PointerEvent) => {
    if (this.opts.reducedMotion || !this.followPointer || e.pointerType === 'touch') return
    const nx = (e.clientX / window.innerWidth) * 2 - 1
    const ny = (e.clientY / window.innerHeight) * 2 - 1
    this.targetYaw = THREE.MathUtils.clamp(nx, -1, 1) * MAX_YAW
    const cy = THREE.MathUtils.clamp(ny, -1, 1)
    this.targetPitch = cy < 0 ? cy * PITCH_UP : cy * PITCH_DOWN
    this.kick()
  }

  private onLeave = () => {
    this.targetYaw = 0
    this.targetPitch = 0
    this.kick()
  }

  /** Is the statue (not the paper around it) under this point? */
  private hitsStatue(clientX: number, clientY: number): boolean {
    if (!this.model) return false
    const r = this.canvas.getBoundingClientRect()
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1)
    this.raycaster.setFromCamera(ndc, this.camera)
    return this.raycaster.intersectObject(this.model, true).length > 0
  }

  /** Clicking the statue plays the ink-soaking intro again. */
  private onClick = (e: MouseEvent) => {
    if (!this.loaded || this.opts.reducedMotion) return
    if (!this.hitsStatue(e.clientX, e.clientY)) return
    this.replayReveal()
  }

  replayReveal() {
    this.revealHeld = false
    this.reveal = 0
    this.kick()
  }

  /** Lets a held intro (holdReveal) start; does nothing once it has played. */
  startReveal() {
    if (!this.revealHeld) return
    this.replayReveal()
  }

  // show a pointer over the statue so it reads as clickable (checked at most ~10 times a second)
  private onHover = (e: PointerEvent) => {
    if (!this.loaded || this.opts.reducedMotion || e.pointerType === 'touch') return
    const now = performance.now()
    if (now - this.lastHover < 100) return
    this.lastHover = now
    this.canvas.style.cursor = this.hitsStatue(e.clientX, e.clientY) ? 'pointer' : ''
  }

  private resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr))
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr))
    this.renderer.setPixelRatio(1)
    this.renderer.setSize(w, h, false)
    this.target.setSize(w, h)
    this.compositeMat.uniforms.uRes.value.set(w, h)
    this.compositeMat.uniforms.uPx.value = dpr

    // orthographic framing: fit the statue's height, and its width on narrow screens
    const aspect = w / h
    let halfH = this.modelHeight / FILL / 2
    const halfWNeeded = (this.modelHeight * 0.95) / 2 / 0.92
    if (halfH * aspect < halfWNeeded) halfH = halfWNeeded / aspect
    let camY = 0
    let camX = 0
    if (this.frameMode !== 'full') camX = halfH * aspect * 0.3   // close-ups sit left of the tuning panel
    if (this.frameMode === 'head') {
      halfH = 0.42   // about the scale of a 1080p screen inside a ~730px-tall window
      camX = halfH * aspect * 0.3
      camY = this.haloCentre.y - 0.1
    } else if (this.frameMode === 'face') {
      halfH = 0.09   // nose to chin, close up
      camX = halfH * aspect * 0.3
      camY = (this.face.noseY + this.face.mouthY) / 2 - this.mid - 0.02
    }
    this.camera.left = -halfH * aspect
    this.camera.right = halfH * aspect
    this.camera.top = halfH
    this.camera.bottom = -halfH
    this.camera.position.set(camX, camY, this.camDist)
    this.camera.near = this.camDist - 1.5
    this.camera.far = this.camDist + 1.5
    this.camera.updateProjectionMatrix()
    this.geoMat.uniforms.uNear.value = this.camera.near
    this.geoMat.uniforms.uFar.value = this.camera.far
    this.emitLayout()
    this.kick()
  }

  /** Ear positions at rest (no pointer turn), so page text stays put while the statue moves. */
  private emitLayout() {
    if (!this.loaded || !this.opts.onLayout) return
    const rest = new THREE.Matrix4().makeRotationX(BASE_PITCH)
    const toScreen = (x: number) => {
      const p = new THREE.Vector3(x, EARS.y - this.mid, this.haloCentre.z).applyMatrix4(rest).project(this.camera)
      return (p.x * 0.5 + 0.5) * this.canvas.clientWidth
    }
    this.opts.onLayout({ leftX: toScreen(-EARS.halfWidth), rightX: toScreen(EARS.halfWidth) })
  }

  private kick() {
    if (this.raf || this.destroyed) return
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.frame)
  }

  private frame = (now: number) => {
    this.raf = 0
    const dt = Math.min(0.05, (now - this.last) / 1000)
    this.last = now

    const k = 1 - Math.exp(-dt * FOLLOW)
    this.yaw += (this.targetYaw - this.yaw) * k
    this.pitch += (this.targetPitch - this.pitch) * k
    if (this.loaded && !this.revealHeld && this.reveal < 1) this.reveal = Math.min(1, this.reveal + dt / REVEAL_SECONDS)

    this.draw()

    const moving =
      Math.abs(this.targetYaw - this.yaw) > 1e-4 ||
      Math.abs(this.targetPitch - this.pitch) > 1e-4 ||
      (this.loaded && !this.revealHeld && this.reveal < 1)
    if (moving) this.kick()
  }

  private draw() {
    // yaw about the statue's own vertical axis, then tip the whole thing toward the viewer
    this.pivot.rotation.set(BASE_PITCH + this.pitch, this.yaw, 0, 'XYZ')
    this.pivot.updateMatrixWorld(true)

    // halo follows the head with a little parallax, as if it hung just behind it
    const c = this.haloCentre.clone().applyMatrix4(this.pivot.matrixWorld).project(this.camera)
    this.compositeMat.uniforms.uHalo.value.set(c.x * 0.5 + 0.5, c.y * 0.5 + 0.5)
    const d = new THREE.Vector3(HALO_DISK.x, HALO_DISK.y - this.mid, HALO_DISK.z).applyMatrix4(this.pivot.matrixWorld).project(this.camera)
    this.compositeMat.uniforms.uHaloDisk.value.set(d.x * 0.5 + 0.5, d.y * 0.5 + 0.5)
    this.compositeMat.uniforms.uHaloR.value = HALO_RADIUS / (this.camera.top - this.camera.bottom)
    const f = this.face
    const viewH = this.camera.top - this.camera.bottom
    const nose = new THREE.Vector3(f.noseX, f.noseY - this.mid, f.noseZ).applyMatrix4(this.pivot.matrixWorld).project(this.camera)
    this.compositeMat.uniforms.uNose.value.set(nose.x * 0.5 + 0.5, nose.y * 0.5 + 0.5)
    this.compositeMat.uniforms.uNoseR.value = f.noseRadius / viewH
    this.compositeMat.uniforms.uNostrilR.value = f.nostrilRadius / viewH
    const mouth = new THREE.Vector3(f.mouthX, f.mouthY - this.mid, f.mouthZ).applyMatrix4(this.pivot.matrixWorld).project(this.camera)
    this.compositeMat.uniforms.uMouth.value.set(mouth.x * 0.5 + 0.5, mouth.y * 0.5 + 0.5)
    this.compositeMat.uniforms.uMouthR.value = f.mouthHalfWidth / viewH
    const ease = (t: number) => 1 - Math.pow(1 - t, 3)
    this.compositeMat.uniforms.uReveal.value = ease(this.reveal)

    this.renderer.setRenderTarget(this.target)
    this.renderer.clear()
    if (this.loaded) this.renderer.render(this.scene, this.camera)
    this.renderer.setRenderTarget(null)
    this.renderer.render(this.quadScene, this.quadCam)
  }

  destroy() {
    this.destroyed = true
    cancelAnimationFrame(this.raf)
    this.ro.disconnect()
    window.removeEventListener('pointermove', this.onPointer)
    document.documentElement.removeEventListener('pointerleave', this.onLeave)
    window.removeEventListener('blur', this.onLeave)
    this.canvas.removeEventListener('click', this.onClick)
    this.canvas.removeEventListener('pointermove', this.onHover)
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (mesh.isMesh) mesh.geometry.dispose()
    })
    this.geoMat.dispose()
    this.compositeMat.dispose()
    this.target.dispose()
    this.renderer.dispose()
  }
}
