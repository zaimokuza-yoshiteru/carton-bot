import { useEffect, useRef } from 'react'
import { parcelMesh } from './parcelMesh'

const positions = [
  [0.5, 0.145, 56],
  [0.054, 0.23, 48],
  [0.94, 0.22, 43],
  [0.06, 0.776, 44],
  [0.5, 0.856, 48],
  [0.943, 0.78, 55]
]

type Props = {
  paused: boolean
  light: boolean
  muted: boolean
  pointer: React.RefObject<[number, number] | null>
}

function samples(count: number) {
  let seed = 12345
  const random = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  return Array.from({ length: count }, () => ({
    left: random(),
    top: random(),
    phase: random() * 6.28,
    speed: 0.4 + random(),
    size: 0.25 + random() ** 4 * 1.45,
    offset: 14 + random() * 38
  }))
}

export default function PaperField({ paused, light, muted, pointer }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const time = useRef(0)
  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')!
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const dust = samples(530)
    let width = 0
    let height = 0
    let frame = 0
    let previous = 0

    const boxes = positions.map(() => ({ awake: false, open: 0 }))
    function draw(dt = 0) {
      const elapsed = time.current
      ctx.clearRect(0, 0, width, height)
      const ink = light ? '#776b54' : '#e7dfce'
      ctx.fillStyle = ctx.strokeStyle = ink
      const reach = Math.min(142, Math.max(74, Math.sqrt((width * height) / 43)))
      const amount = Math.min(126, Math.ceil((width * height) / 6600) + 20)
      const points: [number, number][] = []
      for (const [index, sample] of dust.entries()) {
        const phase = sample.phase + elapsed * sample.speed
        const offset = sample.offset * (index < amount ? 0.82 : 0.22)
        let left = sample.left * width + Math.cos(phase * 0.32) * offset
        let top = sample.top * height + Math.sin(phase * 0.28) * offset
        let nearby = 0
        if (pointer.current) {
          const [px, py] = pointer.current
          const dx = left - px
          const dy = top - py
          nearby = Math.max(0, 1 - Math.hypot(dx, dy) / 182)
          left += nearby * dx * 0.64
          top += nearby * dy * 0.64
        }
        if (index < amount) {
          for (const [otherX, otherY] of points) {
            const squared = (left - otherX) ** 2 + (top - otherY) ** 2
            if (squared > reach * reach) continue
            ctx.globalAlpha = (1 - squared / (reach * reach)) * (0.22 + nearby * 0.52)
            ctx.lineWidth = 0.75
            ctx.beginPath()
            ctx.moveTo(left, top)
            ctx.lineTo(otherX, otherY)
            ctx.stroke()
          }
          points.push([left, top])
          ctx.globalAlpha = 0.34 + nearby * 0.6
          ctx.fillRect(left - 1, top - 1, 2.2, 2.2)
        } else {
          ctx.globalAlpha = 0.12 + 0.05 * Math.sin(phase)
          ctx.fillRect(left, top, sample.size * 1.5, 0.95)
        }
      }
      const narrow = width <= 620
      boxes.forEach((box, index) => {
        if (narrow && index !== 0 && index !== 4) return
        const [posX, posY, size] = positions[index]
        const phase = elapsed * 0.53 + index * 4
        const x = width * posX + Math.cos(phase) * 4
        const y = height * (narrow ? (index === 0 ? 0.23 : 0.78) : posY) + Math.sin(phase) * 5
        const radius = Math.min(size * 0.35, width * (narrow ? 0.037 : 0.025))
        const distance = pointer.current
          ? Math.hypot(x - pointer.current[0], y - pointer.current[1])
          : Infinity
        box.awake = !paused && distance < radius * (box.awake ? 2.7 : 1.9)
        if (motion.matches || paused) box.open = Number(box.awake)
        else box.open = Math.min(1, Math.max(0, box.open + dt * (box.awake ? 2.6 : -3.7)))
        parcelMesh(ctx, points, x, y, radius, phase, box.open, (light ? 1.14 : 1) * (muted ? 0.55 : 1))
      })
      ctx.globalAlpha = 1
    }

    function animate(now: number) {
      if (now - previous >= 32) {
        const dt = Math.min(65, now - previous) / 1000
        time.current += dt
        previous = now
        draw(dt)
      }
      frame = requestAnimationFrame(animate)
    }
    function resize() {
      const ratio = Math.min(devicePixelRatio, 2)
      width = canvas.clientWidth
      height = canvas.clientHeight
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      draw()
    }
    function sync() {
      cancelAnimationFrame(frame)
      if (!paused && !motion.matches && !document.hidden) frame = requestAnimationFrame(animate)
      else draw()
    }
    function staticMove() {
      if (motion.matches && !paused) {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => draw())
      }
    }
    const panel = canvas.parentElement!
    panel.addEventListener('pointermove', staticMove)
    panel.addEventListener('pointerleave', staticMove)
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    motion.addEventListener('change', sync)
    document.addEventListener('visibilitychange', sync)
    sync()
    return () => {
      observer.disconnect()
      panel.removeEventListener('pointermove', staticMove)
      panel.removeEventListener('pointerleave', staticMove)
      cancelAnimationFrame(frame)
      motion.removeEventListener('change', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [paused, light, muted, pointer])
  return <canvas className="paper-field" ref={ref} aria-hidden="true" />
}
