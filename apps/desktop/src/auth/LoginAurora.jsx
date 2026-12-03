import { useEffect, useRef } from 'react'

// Login backdrop: silky light ribbons drawn in SVG (no raster asset, sharp at
// any size). Each ribbon path lives once in <defs> and is morphed every frame
// by a requestAnimationFrame loop (SMIL stalled intermittently in Chromium);
// the glow band and the hairline fan are <use> copies of it. The ribbons also
// bend toward the pointer. Dark-only by design: the login forces dark mode.

const RIBBONS = [
  {
    id: 'cool',
    d: [
      'M -120 640 C 260 520 520 780 840 610 S 1300 170 1720 110',
      'M -120 560 C 320 620 560 680 880 540 S 1260 260 1720 160',
      'M -120 680 C 220 480 600 820 800 660 S 1340 140 1720 80',
    ],
    stops: ['#22d3ee', '#3b82f6', '#8b5cf6', '#c026d3'],
    glow: 0.55,
    morph: 12,
    flow: 14,
    wave: 0,
  },
  {
    id: 'warm',
    d: [
      'M -120 790 C 240 650 560 900 920 720 S 1360 430 1720 480',
      'M -120 730 C 300 760 620 800 960 660 S 1320 520 1720 420',
      'M -120 830 C 200 620 520 940 880 760 S 1400 380 1720 520',
    ],
    stops: ['#f97316', '#fb7185', '#d946ef', '#6366f1'],
    glow: 0.6,
    morph: 14,
    flow: 17,
    wave: 2.1,
  },
  {
    id: 'top',
    d: [
      'M 380 -60 C 640 150 900 110 1120 300 S 1420 520 1720 400',
      'M 320 -60 C 600 90 940 190 1160 250 S 1460 440 1720 460',
      'M 420 -60 C 680 200 860 60 1100 340 S 1400 560 1720 360',
    ],
    stops: ['#1d4ed8', '#3b82f6', '#a855f7', '#ec4899'],
    glow: 0.4,
    morph: 16,
    flow: 20,
    wave: 4.2,
  },
]

const SHAPES = RIBBONS.map((r) => r.d.map((d) => d.match(/-?\d+(?:\.\d+)?/g).map(Number)))
const HAIRLINES = Array.from({ length: 12 }, (_, i) => i)
const WAVE_AMP = 38
const PULL = 0.42 // fraction of the distance a control point moves toward the pointer
const SIGMA2 = 2 * 280 * 280 // pointer influence radius (viewBox units), squared x2

const smooth = (u) => u * u * (3 - 2 * u)

// All three shapes share "M x y C x y x y x y S x y x y" (12 numbers).
function pathFrom(n) {
  const f = n.map((v) => v.toFixed(1))
  return `M ${f[0]} ${f[1]} C ${f[2]} ${f[3]} ${f[4]} ${f[5]} ${f[6]} ${f[7]} S ${f[8]} ${f[9]} ${f[10]} ${f[11]}`
}

// Numbers of ribbon `ri` at time t (s), with pointer p = {x, y, k} in viewBox units (k = strength 0..1).
function ribbonAt(ri, t, p) {
  const shapes = SHAPES[ri]
  const { morph, wave } = RIBBONS[ri]
  const pos = ((t / morph) % 1) * shapes.length
  const a = shapes[Math.floor(pos)]
  const b = shapes[(Math.floor(pos) + 1) % shapes.length]
  const u = smooth(pos % 1)
  const out = new Array(a.length)
  for (let i = 0; i < a.length; i += 2) {
    const x = a[i] + (b[i] - a[i]) * u
    let y = a[i + 1] + (b[i + 1] - a[i + 1]) * u
    // Travelling wave keeps the ribbon alive between keyframes.
    y += WAVE_AMP * Math.sin(x * 0.0045 + t * 0.9 + wave)
    if (p.k > 0.001) {
      const dx = x - p.x
      const dy = y - p.y
      y += (p.y - y) * PULL * p.k * Math.exp(-(dx * dx + dy * dy) / SIGMA2)
    }
    out[i] = x
    out[i + 1] = y
  }
  return out
}

function prefersReducedMotion() {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches }
  catch { return false }
}

export function LoginAurora() {
  const svgRef = useRef(null)
  const glowRef = useRef(null)
  const pathRefs = useRef([])
  const gradRefs = useRef([])

  useEffect(() => {
    if (prefersReducedMotion()) return undefined
    const svg = svgRef.current
    const target = { x: 0, y: 0, k: 0 }
    const cur = { x: 0, y: 0, k: 0 }
    let inverse = null
    let frame = 0

    const measure = () => { inverse = svg.getScreenCTM()?.inverse() ?? null }
    const onMove = (e) => {
      if (cur.k < 0.01) { cur.x = e.clientX; cur.y = e.clientY } // no glide in from the corner
      target.x = e.clientX
      target.y = e.clientY
      target.k = 1
    }
    const onLeave = () => { target.k = 0 }
    const onUp = (e) => { if (e.pointerType !== 'mouse') target.k = 0 } // a lifted finger stops pulling

    const tick = (now) => {
      const t = now / 1000
      cur.x += (target.x - cur.x) * 0.08
      cur.y += (target.y - cur.y) * 0.08
      cur.k += (target.k - cur.k) * 0.05
      let p = { x: 0, y: 0, k: 0 }
      if (inverse && cur.k > 0.001) {
        const v = new DOMPoint(cur.x, cur.y).matrixTransform(inverse)
        p = { x: v.x, y: v.y, k: cur.k }
      }
      RIBBONS.forEach((r, i) => {
        pathRefs.current[i]?.setAttribute('d', pathFrom(ribbonAt(i, t, p)))
        gradRefs.current[i]?.setAttribute('gradientTransform', `translate(${(0.12 * Math.sin((t / r.flow) * Math.PI * 2)).toFixed(4)} 0)`)
      })
      if (glowRef.current) {
        glowRef.current.style.transform = `translate3d(${cur.x}px, ${cur.y}px, 0) translate(-50%, -50%)`
        glowRef.current.style.opacity = String(cur.k * 0.9)
      }
      frame = requestAnimationFrame(tick)
    }

    measure()
    window.addEventListener('resize', measure)
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerdown', onMove, { passive: true })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onLeave)
    document.documentElement.addEventListener('pointerleave', onLeave)
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', measure)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onLeave)
      document.documentElement.removeEventListener('pointerleave', onLeave)
    }
  }, [])

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden bg-[#050a1c]">
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(60% 50% at 20% 85%, rgba(249,115,22,.18), transparent 70%), radial-gradient(50% 45% at 75% 15%, rgba(59,130,246,.18), transparent 70%), radial-gradient(40% 40% at 95% 95%, rgba(236,72,153,.16), transparent 70%)',
        }}
      />
      <svg ref={svgRef} className="absolute inset-0 w-full h-full" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice">
        <defs>
          {RIBBONS.map((r, ri) => (
            <g key={r.id}>
              {/* Colors drift along the ribbon; reflect keeps the edges filled. */}
              <linearGradient
                ref={(el) => { gradRefs.current[ri] = el }}
                id={`aurora-grad-${r.id}`}
                x1="0" y1="0" x2="1" y2="0"
                spreadMethod="reflect"
              >
                {r.stops.map((c, i) => (
                  <stop key={c} offset={i / (r.stops.length - 1)} stopColor={c} />
                ))}
              </linearGradient>
              <path ref={(el) => { pathRefs.current[ri] = el }} id={`aurora-${r.id}`} d={r.d[0]} />
            </g>
          ))}
          <filter id="aurora-blur" x="-20%" y="-50%" width="140%" height="200%">
            <feGaussianBlur stdDeviation="22" />
          </filter>
        </defs>
        {RIBBONS.map((r) => {
          const href = `#aurora-${r.id}`
          const stroke = `url(#aurora-grad-${r.id})`
          return (
            <g key={r.id} fill="none">
              <use href={href} stroke={stroke} strokeWidth="90" strokeOpacity={r.glow} filter="url(#aurora-blur)" />
              {HAIRLINES.map((i) => (
                <use
                  key={i}
                  href={href}
                  transform={`translate(0 ${i * 6 - 33})`}
                  stroke={stroke}
                  strokeWidth={i === 5 ? 2.2 : 1}
                  strokeOpacity={0.9 - Math.abs(i - 5) * 0.12}
                />
              ))}
            </g>
          )
        })}
      </svg>
      {/* Soft light that follows the pointer and lights the ribbons it bends. */}
      <div
        ref={glowRef}
        className="absolute left-0 top-0 h-[480px] w-[480px] rounded-full opacity-0 mix-blend-screen will-change-transform"
        style={{ background: 'radial-gradient(closest-side, rgba(236,72,153,.22), rgba(59,130,246,.10) 55%, transparent)' }}
      />
      {/* Bottom vignette keeps the footer legible over the ribbons. */}
      <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-[#050a1c]/80 to-transparent" />
    </div>
  )
}
