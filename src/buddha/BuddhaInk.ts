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

function srgb(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  return new THREE.Vector3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}

export interface BuddhaInkOptions {
  modelUrl: string
  dracoPath: string
  reducedMotion?: boolean
  onReady?: () => void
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
  private modelHeight = 1.2
  private camDist = 4

  private yaw = 0
  private pitch = 0
  private targetYaw = 0
  private targetPitch = 0
  private reveal = 0
  private loaded = false
  private raf = 0
  private last = 0
  private destroyed = false
  private ro: ResizeObserver

  private canvas: HTMLCanvasElement
  private opts: BuddhaInkOptions

  constructor(canvas: HTMLCanvasElement, opts: BuddhaInkOptions) {
    this.canvas = canvas
    this.opts = opts
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false })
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
        uHalo: { value: new THREE.Vector2(0.5, 0.75) },
        uHaloR: { value: 0.15 },
        // the composite writes straight to the canvas, so these stay plain sRGB values
        uPaper: { value: srgb('#f3efe6') },
        uInk: { value: srgb('#17161a') },
        uGold: { value: srgb('#c4973f') },
        // ?ink=geo / ?ink=tone show the intermediate buffers, for tuning
        uDebug: { value: ({ geo: 1, tone: 2, shade: 3, ao: 4, cavity: 5 } as Record<string, number>)[new URLSearchParams(location.search).get('ink') ?? ''] ?? 0 },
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
    this.haloCentre.y -= mid
    this.loaded = true
    this.resize()
    if (this.opts.reducedMotion) this.reveal = 1
    this.opts.onReady?.()
    this.kick()
  }

  private onPointer = (e: PointerEvent) => {
    if (this.opts.reducedMotion || e.pointerType === 'touch') return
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
    // ?frame=head frames just the head, for checking the fine lines at full resolution
    let camY = 0
    if (new URLSearchParams(location.search).get('frame') === 'head') {
      halfH = 0.42   // about the scale of a 1080p screen inside a ~730px-tall window
      camY = this.haloCentre.y - 0.1
    }
    this.camera.left = -halfH * aspect
    this.camera.right = halfH * aspect
    this.camera.top = halfH
    this.camera.bottom = -halfH
    this.camera.position.set(0, camY, this.camDist)
    this.camera.near = this.camDist - 1.5
    this.camera.far = this.camDist + 1.5
    this.camera.updateProjectionMatrix()
    this.geoMat.uniforms.uNear.value = this.camera.near
    this.geoMat.uniforms.uFar.value = this.camera.far
    this.kick()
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
    if (this.loaded && this.reveal < 1) this.reveal = Math.min(1, this.reveal + dt / REVEAL_SECONDS)

    this.draw()

    const moving =
      Math.abs(this.targetYaw - this.yaw) > 1e-4 ||
      Math.abs(this.targetPitch - this.pitch) > 1e-4 ||
      (this.loaded && this.reveal < 1)
    if (moving) this.kick()
  }

  private draw() {
    // yaw about the statue's own vertical axis, then tip the whole thing toward the viewer
    this.pivot.rotation.set(BASE_PITCH + this.pitch, this.yaw, 0, 'XYZ')
    this.pivot.updateMatrixWorld(true)

    // halo follows the head with a little parallax, as if it hung just behind it
    const c = this.haloCentre.clone().applyMatrix4(this.pivot.matrixWorld).project(this.camera)
    this.compositeMat.uniforms.uHalo.value.set(c.x * 0.5 + 0.5, c.y * 0.5 + 0.5)
    this.compositeMat.uniforms.uHaloR.value = HALO_RADIUS / (this.camera.top - this.camera.bottom)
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
