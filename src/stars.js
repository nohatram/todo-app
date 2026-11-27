// Stars for the ideas page: small, sparse, twinkling slowly and drifting upward. One small canvas
// behind the page, drawn about 30 times a second; with reduced motion they hold still.
// startStars() puts them up and returns a function that takes them away again.
const TINTS = ['255,255,255', '255,255,255', '255,255,255', '214,190,240', '190,220,245', '220,240,200']

export function startStars() {
  const canvas = document.createElement('canvas')
  canvas.className = 'stars'
  canvas.setAttribute('aria-hidden', 'true')
  document.body.prepend(canvas)
  const ctx = canvas.getContext('2d')
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  let W = 0, H = 0, dpr = 1, stars = []

  const make = (y) => {
    const near = Math.random() ** 2  // most stars are small and slow; a few are closer
    return {
      x: Math.random() * W, y: y ?? Math.random() * H,
      r: .45 + near * 1.1,
      v: 4 + near * 14,                // px a second, upward
      sway: Math.random() * 6.28, swayAmt: 2 + Math.random() * 6,
      tw: Math.random() * 6.28, twRate: .6 + Math.random() * 1.8,
      base: .25 + near * .55,
      tint: TINTS[Math.floor(Math.random() * TINTS.length)],
    }
  }
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2)
    W = innerWidth; H = innerHeight
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr)
    const want = Math.round(W * H / 9000)  // about 110 on a laptop screen, 25 on a phone
    while (stars.length < want) stars.push(make())
    stars.length = want
  }
  resize()

  let raf = 0, last = performance.now(), t = 0
  function frame(now) {
    raf = requestAnimationFrame(frame)
    if (now - last < 30) return
    const dt = Math.min((now - last) / 1000, .1); last = now
    if (!still) t += dt
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
    for (const s of stars) {
      if (!still) {
        s.y -= s.v * dt
        if (s.y < -4) Object.assign(s, make(H + 4))
      }
      // twinkle: mostly a soft glow, now and then a brief brighter flash
      const w = Math.sin(t * s.twRate + s.tw)
      const a = s.base * (.55 + .45 * w) + (w > .97 ? .35 : 0)
      const x = s.x + Math.sin(t * .3 + s.sway) * s.swayAmt
      ctx.fillStyle = `rgba(${s.tint},${a.toFixed(3)})`
      ctx.beginPath(); ctx.arc(x, s.y, s.r, 0, 6.2832); ctx.fill()
      if (s.r > 1.1) { ctx.fillStyle = `rgba(${s.tint},${(a * .12).toFixed(3)})`; ctx.beginPath(); ctx.arc(x, s.y, s.r * 3, 0, 6.2832); ctx.fill() }
    }
  }
  raf = requestAnimationFrame(frame)
  addEventListener('resize', resize)
  return () => { cancelAnimationFrame(raf); removeEventListener('resize', resize); canvas.remove() }
}
