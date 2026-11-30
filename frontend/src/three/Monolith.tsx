// The backdrop: the Veltra V as a solid object, one arm lacquered volt, the
// other clear ice glass, inside a tunnel of speed lines. The lines run with
// the page: the faster you scroll, the faster they stream past. On the
// landing the V follows the story (landingStage.value, 0..1); on the other
// pages it fits itself into the page's [data-scene-stage] box. When a swap
// settles the lines flash the output token's colour and the V spins once.

import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { SETTLED_EVENT } from './settle.ts'
import { landingStage } from './stageBus.ts'
import type { StageScene } from './stage.tsx'

const VOLT = new THREE.Color('#c8f432')
const ICE = new THREE.Color('#4fd8ff')
const PINK = new THREE.Color('#ff5fa2')
const INK = '#05070c'

// The logo's two arms, in its own 40 x 36 box (see public/veltra.svg),
// turned into shapes with y pointing up.
function arm(points: [number, number][]) {
  const s = new THREE.Shape()
  points.forEach(([x, y], i) => (i ? s.lineTo(x - 32, 32 - y) : s.moveTo(x - 32, 32 - y)))
  s.closePath()
  return s
}
const LEFT = arm([[12, 14], [22, 14], [35, 50], [27, 50]])
const RIGHT = arm([[52, 14], [42, 14], [29, 50], [37, 50]])

function buildV() {
  const extrude = { depth: 5, bevelEnabled: true, bevelThickness: 1.1, bevelSize: 0.9, bevelSegments: 6, curveSegments: 1 }
  const gl = new THREE.ExtrudeGeometry(LEFT, extrude)
  const gr = new THREE.ExtrudeGeometry(RIGHT, extrude)
  for (const g of [gl, gr]) {
    g.translate(0, 0, -2.5)
    g.scale(0.09, 0.09, 0.09)
  }
  const lacquer = new THREE.MeshPhysicalMaterial({ color: VOLT.clone().multiplyScalar(0.7), roughness: 0.35, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.12 })
  const glass = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    roughness: 0.04,
    metalness: 0,
    transmission: 1,
    thickness: 0.9,
    ior: 1.45,
    attenuationColor: ICE,
    attenuationDistance: 0.55,
    clearcoat: 1,
    iridescence: 0.25,
  })
  const group = new THREE.Group()
  const right = new THREE.Mesh(gr, glass)
  const left = new THREE.Mesh(gl, lacquer)
  group.add(right, left)
  return {
    group,
    dispose: () => {
      gl.dispose()
      gr.dispose()
      lacquer.dispose()
      glass.dispose()
    },
  }
}

// Thin streaks spread around a tunnel along z, each with its own speed.
const TUNNEL = { near: 6, far: -40 }
function buildLines(n: number) {
  const geo = new THREE.BoxGeometry(0.012, 0.012, 1)
  const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })
  const mesh = new THREE.InstancedMesh(geo, mat, n)
  mesh.frustumCulled = false
  const data = Array.from({ length: n }, () => {
    const a = Math.random() * Math.PI * 2
    const r = 2.2 + Math.pow(Math.random(), 0.6) * 9
    return {
      x: Math.cos(a) * r * 1.6,
      y: Math.sin(a) * r * 0.9,
      z: TUNNEL.far + Math.random() * (TUNNEL.near - TUNNEL.far),
      len: 0.4 + Math.random() * 2.4,
      speed: 0.6 + Math.random() * 1.4,
      base: Math.random() < 0.55 ? VOLT : Math.random() < 0.7 ? ICE : new THREE.Color('#e6eefa'),
      dim: 0.25 + Math.random() * 0.6,
    }
  })
  const c = new THREE.Color()
  data.forEach((d, i) => mesh.setColorAt(i, c.copy(d.base).multiplyScalar(d.dim)))
  return { mesh, data, dispose: () => (geo.dispose(), mat.dispose()) }
}

// Where the V sits on the landing as the story goes on (0..1 of the page):
// above the wordmark in the hero, large behind the glass stations of the run,
// inside the wallet device, up in the corner for the numbers and beside the
// quote at the end. Keep in step with the sections in pages/Landing.tsx.
const LANDING: [number, number, number, number][] = [
  // progress, x, y, scale
  [0, 0.6, 0.55, 0.62],
  [0.07, 0.6, 0.55, 0.62],
  [0.17, 0, -0.1, 1.0],
  [0.5, 0, -0.1, 1.0],
  [0.6, -3.7, 0.1, 0.5],
  [0.8, -3.7, 0.1, 0.5],
  [0.88, 3.6, 2.0, 0.4],
  [0.95, 3.6, 2.0, 0.4],
  [1, 2.8, 0.3, 0.55],
]
function landingPose(p: number) {
  let i = 0
  while (i < LANDING.length - 2 && p > LANDING[i + 1][0]) i++
  const [p0, x0, y0, s0] = LANDING[i]
  const [p1, x1, y1, s1] = LANDING[i + 1]
  let f = Math.max(0, Math.min(1, (p - p0) / (p1 - p0)))
  f = f * f * (3 - 2 * f)
  return { x: x0 + (x1 - x0) * f, y: y0 + (y1 - y0) * f, s: s0 + (s1 - s0) * f }
}

export default function Monolith({ scene, pulse }: { scene: StageScene; pulse?: { id: number } | null }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const sceneRef = useRef(scene)
  sceneRef.current = scene
  const kick = useRef(0)

  // a pool fill (LocalNet) flashes the lines like a settled swap does
  useEffect(() => {
    if (pulse) kick.current = performance.now()
  }, [pulse])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    let reduce = reduceQuery.matches
    const onReduce = (e: MediaQueryListEvent) => (reduce = e.matches)
    reduceQuery.addEventListener('change', onReduce)

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' })
    } catch {
      return // no WebGL: the page still works on the plain background
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
    renderer.setClearColor(INK)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 0.85

    const world = new THREE.Scene()
    const pmrem = new THREE.PMREMGenerator(renderer)
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    world.environment = env
    world.environmentIntensity = 0.42
    world.fog = new THREE.Fog(INK, 12, 40)

    const v = buildV()
    const holder = new THREE.Group()
    holder.add(v.group)
    world.add(holder)
    // two coloured rims, one per arm
    const rimV = new THREE.PointLight(VOLT, 8, 12)
    rimV.position.set(-3, 2, 2)
    const rimI = new THREE.PointLight(ICE, 12, 12)
    rimI.position.set(3, -1, 2.5)
    world.add(rimV, rimI)

    const narrow = window.innerWidth < 860
    const lines = buildLines(narrow ? 260 : 620)
    world.add(lines.mesh)

    const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 80)
    cam.position.set(0, 0, 9)

    const composer = new EffectComposer(renderer)
    composer.addPass(new RenderPass(world, cam))
    const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.32, 0.4, 0.9)
    composer.addPass(bloom)
    composer.addPass(new OutputPass())

    const resize = () => {
      renderer.setSize(window.innerWidth, window.innerHeight, false)
      composer.setSize(window.innerWidth, window.innerHeight)
      cam.aspect = window.innerWidth / window.innerHeight
      cam.updateProjectionMatrix()
    }
    resize()
    window.addEventListener('resize', resize)

    // the V leans towards the cursor
    const tilt = new THREE.Vector2()
    const tiltTarget = new THREE.Vector2()
    const onMove = (e: PointerEvent) => tiltTarget.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1)
    window.addEventListener('pointermove', onMove)
    const onSettled = () => (kick.current = performance.now())
    window.addEventListener(SETTLED_EVENT, onSettled)

    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color()
    let first = true, x = 0, y = 0, s = 1, spin = 0, flow = 0, lastY = window.scrollY, raf = 0, prev = performance.now(), t = 0
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      if (document.hidden) return
      const dt = Math.min((now - prev) / 1000, 0.05)
      prev = now
      t += reduce ? dt * 0.4 : dt
      const k = Math.min(1, dt * 3.5)

      // how fast the page is moving, smoothed: the lines' speed
      const sy = window.scrollY
      const speed = Math.min(1, Math.abs(sy - lastY) / Math.max(dt, 1e-3) / 2400)
      lastY = sy
      flow += (speed - flow) * Math.min(1, dt * 4)

      // where the V should be
      let tx = narrow ? 0 : 3, ty = 0, ts = narrow ? 0.7 : 0.85
      const box = sceneRef.current === 'hero' ? null : document.querySelector<HTMLElement>('[data-scene-stage]')
      if (landingStage.active && sceneRef.current === 'hero') {
        const pose = landingPose(landingStage.value)
        tx = narrow ? 0 : pose.x
        ty = pose.y
        ts = pose.s * (narrow ? 0.7 : 1)
      } else if (box) {
        const r = box.getBoundingClientRect()
        const perPx = (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * cam.position.z) / window.innerHeight
        tx = (r.left + r.width / 2 - window.innerWidth / 2) * perPx
        ty = -(r.top + r.height / 2 - window.innerHeight / 2) * perPx
        ts = Math.max(0.35, Math.min(0.72, (r.height * perPx) / 4.6))
      }
      // the first frame starts in place; after that the V glides
      if (first) {
        x = tx
        y = ty
        s = ts
        first = false
      }
      x += (tx - x) * k
      y += (ty - y) * k
      s += (ts - s) * k
      holder.position.set(x, y + Math.sin(t * 0.8) * 0.06, 0)
      holder.scale.setScalar(s)

      // a settled swap: one fast turn and a flash down the tunnel
      const since = kick.current ? (now - kick.current) / 1000 : 99
      const burst = since < 2.2 ? Math.sin((since / 2.2) * Math.PI) : 0
      spin += dt * (0.25 + flow * 2.2 + burst * 5)
      tilt.lerp(tiltTarget, Math.min(1, dt * 3))
      v.group.rotation.set(tilt.y * 0.18, Math.sin(spin) * 0.55 + tilt.x * 0.3, Math.sin(t * 0.3) * 0.03)

      const run = (0.6 + flow * 14 + burst * 10) * dt * (reduce ? 0.3 : 1)
      const flash = since < 3 ? Math.max(0, 1 - since / 3) : 0
      for (let i = 0; i < lines.data.length; i++) {
        const d = lines.data[i]
        d.z += d.speed * run * 6
        if (d.z > TUNNEL.near) d.z = TUNNEL.far
        pos.set(d.x, d.y, d.z)
        sc.set(1, 1, d.len * (1 + flow * 5 + burst * 3))
        m.compose(pos, q, sc)
        lines.mesh.setMatrixAt(i, m)
        if (flash > 0 || since < 3.1) {
          col.copy(d.base).lerp(i % 2 ? PINK : ICE, flash).multiplyScalar(d.dim * (1 + flash))
          lines.mesh.setColorAt(i, col)
        }
      }
      lines.mesh.instanceMatrix.needsUpdate = true
      if (lines.mesh.instanceColor && since < 3.1) lines.mesh.instanceColor.needsUpdate = true

      cam.position.x += ((narrow ? 0 : tilt.x * 0.25) - cam.position.x) * Math.min(1, dt * 2)
      cam.lookAt(0, 0, 0)
      composer.render()
    }
    raf = requestAnimationFrame(frame)

    return () => {
      cancelAnimationFrame(raf)
      reduceQuery.removeEventListener('change', onReduce)
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener(SETTLED_EVENT, onSettled)
      v.dispose()
      lines.dispose()
      env.dispose()
      pmrem.dispose()
      composer.dispose()
      renderer.dispose()
    }
  }, [])

  return <canvas ref={canvasRef} className="scene-canvas" aria-hidden />
}
