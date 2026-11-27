// Sky mode: the list's ground is the sky over LA right now. The colors follow the sun's real height
// and direction over downtown (worked out here, every minute), and the weather comes from Open-Meteo
// (free, no key), checked every 15 minutes, with smoke and dust days from the air quality reading.
// Text and chips flip between dark and light ink with how bright the sky is behind them.
// startSky() puts it up and returns a function that takes it down again.

// ---------- color, mixed in OKLab so gradients stay clean ----------
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const toLin = (c) => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
const toSrgb = (c) => (c <= .0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - .055)
function oklab([r, g, b]) {
  r = toLin(r); g = toLin(g); b = toLin(b)
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b), m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b), s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b)
  return [.2104542553 * l + .793617785 * m - .0040720468 * s, 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, .0259040371 * l + .7827717662 * m - .808675766 * s]
}
function rgb([L, a, b]) {
  const l = (L + .3963377774 * a + .2158037573 * b) ** 3, m = (L - .1055613458 * a - .0638541728 * b) ** 3, s = (L - .0894841775 * a - 1.291485548 * b) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.707614701 * s].map((c) => Math.min(1, Math.max(0, toSrgb(c))))
}
const mix = (p, q, t) => p.map((v, i) => v + (q[i] - v) * t)
const css = (lab, a = 1) => { const [r, g, b] = rgb(lab).map((v) => Math.round(v * 255)); return a < 1 ? `rgb(${r} ${g} ${b} / ${a.toFixed(3)})` : `rgb(${r} ${g} ${b})` }
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t) }

// ---------- sky palettes by sun height (degrees), top of the sky to the horizon ----------
// Mornings run cooler and bluer; LA evenings pinker and more orange.
const K = (e, ...h) => ({ e, s: h.map((x) => oklab(hex(x))) })
const RISING = [
  K(-18, '#04050b', '#070913', '#0a0d1b', '#0e1226'), K(-12, '#060919', '#0c132e', '#162043', '#202c58'),
  K(-6, '#0f1838', '#23366a', '#4a5892', '#8a80b2'), K(-2, '#1c2958', '#4a5998', '#c08ea9', '#f1b391'),
  K(0, '#33508f', '#8199c7', '#eab3a0', '#ffd09a'), K(6, '#5682c1', '#a3c0e2', '#f3d5bb', '#ffe3b6'),
  K(15, '#4b8bd4', '#8bbcea', '#c6e0f5', '#e9f2f7'), K(45, '#3a7fd5', '#73afeb', '#b4d7f6', '#e1edf7'),
]
const SETTING = [
  K(-18, '#04050b', '#070913', '#0a0d1b', '#0e1226'), K(-12, '#070818', '#110f2e', '#221a44', '#33234f'),
  K(-6, '#121838', '#2b2f68', '#674d8b', '#b07a9f'), K(-2, '#1d2452', '#55468a', '#d07098', '#f69a78'),
  K(0, '#30457d', '#8770a6', '#ef8a7c', '#ffb36c'), K(6, '#557cbe', '#adbde0', '#f6c8a2', '#ffbf86'),
  K(15, '#4b8bd4', '#8dbbe8', '#cfe0f0', '#f2efe6'), K(45, '#3a7fd5', '#73afeb', '#b4d7f6', '#e1edf7'),
]
const HAZE = oklab(hex('#c79a6d'))

function skyFor(elev, rising, weather) {
  const keys = rising ? RISING : SETTING
  let i = 0
  while (i < keys.length - 2 && elev > keys[i + 1].e) i++
  const a = keys[i], b = keys[i + 1], t = smooth(a.e, b.e, elev)
  let stops = a.s.map((s, k) => mix(s, b.s[k], t))
  const day = smooth(-6, 10, elev)
  let sun = { a: smooth(-5, 2, elev) * (1 - .55 * smooth(10, 40, elev)), warm: 1 - smooth(2, 25, elev), size: 1 }
  let stars = smooth(-3, -12, elev), clouds = 0, fog = 0, rain = 0
  if (weather === 'partly') { clouds = .45; stars *= .7 }
  if (weather === 'marine' || weather === 'fog' || weather === 'rain') {
    const avg = stops.reduce((p, s) => p.map((v, k) => v + s[k] / 4), [0, 0, 0])
    const grey = [avg[0] * (weather === 'rain' ? .78 : .95) + .02 * day, avg[1] * .25, avg[2] * .25]
    stops = stops.map((s, k) => mix(s, grey, .62 + k * .06))
    sun = { a: sun.a * .3, warm: sun.warm * .6, size: 2.2 }
    stars *= .04; clouds = .95
    if (weather === 'fog') fog = .78
    if (weather === 'rain') { rain = 1; stops = stops.map((s) => [s[0] * .86, s[1], s[2]]) }
  }
  if (weather === 'haze') {
    stops = stops.map((s, k) => mix(s, [HAZE[0] * (.25 + .75 * day), HAZE[1], HAZE[2]], (.2 + k * .1) * (.4 + .6 * day)))
    sun = { a: sun.a * .9, warm: Math.max(sun.warm, .75), size: .7 }
    stars *= .35; fog = .25
  }
  const behind = mix(stops[1], stops[2], .3)[0]
  return { stops, sun, stars, clouds, fog, rain, day, light: smooth(.52, .58, behind) }
}

// ---------- the sun over downtown LA ----------
const LAT = 34.0522, LON = -118.2437, R = Math.PI / 180
function sunAt(ms) {
  const n = ms / 864e5 + 2440587.5 - 2451545
  const L = (280.46 + .9856474 * n) % 360, g = ((357.528 + .9856003 * n) % 360) * R
  const lam = (L + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * R, eps = (23.439 - 4e-7 * n) * R
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)), dec = Math.asin(Math.sin(eps) * Math.sin(lam))
  const gmst = (18.697374558 + 24.06570982441908 * n) % 24
  const H = ((gmst * 15 + LON) * R) - ra, lat = LAT * R
  const elev = Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H)) / R
  const az = (Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat)) / R + 180 + 360) % 360
  return { elev, az }
}

// ---------- LA weather ----------
const WKEY = 'sky-weather'
function weatherOf(code, aqi) {
  let w = 'clear'
  if (code === 2) w = 'partly'
  else if (code === 3 || (code >= 71 && code <= 77) || code === 85 || code === 86) w = 'marine'
  else if (code === 45 || code === 48) w = 'fog'
  else if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95) w = 'rain'
  if (aqi > 100 && (w === 'clear' || w === 'partly')) w = 'haze'
  return w
}
async function fetchWeather() {
  const q = `latitude=${LAT}&longitude=${LON}`
  const [f, a] = await Promise.allSettled([
    fetch(`https://api.open-meteo.com/v1/forecast?${q}&current=weather_code&timezone=America%2FLos_Angeles`).then((r) => r.json()),
    fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?${q}&current=us_aqi`).then((r) => r.json()),
  ])
  if (f.status !== 'fulfilled' || f.value?.current?.weather_code == null) throw new Error('no weather')
  return weatherOf(f.value.current.weather_code, a.status === 'fulfilled' ? a.value?.current?.us_aqi ?? 0 : 0)
}

// ---------- the page's colors, from the sky ----------
const DARK_INK = { ink: '#16171f', muted: 'rgb(22 23 31 / .66)', faint: 'rgb(22 23 31 / .42)', chip: 'rgb(0 0 0 / .08)', band: 'rgb(0 0 0 / .06)', strong: 'rgb(0 0 0 / .14)', rule: 'rgb(0 0 0 / .14)', grid: 'rgb(0 0 0 / .05)', select: 'rgb(0 0 0 / .14)' }
const LIGHT_INK = { ink: '#ecebf3', muted: 'rgb(236 235 243 / .68)', faint: 'rgb(236 235 243 / .4)', chip: 'rgb(255 255 255 / .1)', band: 'rgb(255 255 255 / .07)', strong: 'rgb(255 255 255 / .16)', rule: 'rgb(255 255 255 / .14)', grid: 'rgb(255 255 255 / .045)', select: 'rgb(255 255 255 / .16)' }
const VARS = ['--ink', '--caret', '--muted', '--faint', '--chip', '--band', '--strong', '--rule', '--grid', '--select', '--paper', '--barbg', '--barink']

export function startSky() {
  const root = document.documentElement
  const sky = document.createElement('div'), fogEl = document.createElement('div'), cv = document.createElement('canvas')
  sky.className = 'sky-layer sky-grad'; fogEl.className = 'sky-layer sky-fog'; cv.className = 'sky-layer'
  for (const el of [sky, cv, fogEl]) { el.setAttribute('aria-hidden', 'true'); document.body.prepend(el) }
  const ctx = cv.getContext('2d')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches

  let weather = 'clear'
  try { const c = JSON.parse(localStorage.getItem(WKEY)); if (c?.w) weather = c.w } catch {}
  let alive = true, poll = 0
  async function refresh() {
    try {
      weather = await fetchWeather()
      try { localStorage.setItem(WKEY, JSON.stringify({ w: weather, at: Date.now() })) } catch {}
    } catch {}  // offline or blocked: keep the last reading
    if (alive) poll = setTimeout(refresh, 15 * 60e3)
  }
  refresh()

  let W = 0, H = 0, dpr = 1
  const stars = [], clouds = [], drops = []
  const star = (y) => { const near = Math.random() ** 2; return { x: Math.random(), y: y ?? Math.random(), r: .45 + near * 1.1, v: 4 + near * 14, tw: Math.random() * 6.28, tr: .6 + Math.random() * 1.8, base: .3 + near * .55, sway: Math.random() * 6.28 } }
  const cloud = (x) => ({ x, y: .08 + Math.random() * .45, w: .18 + Math.random() * .22, h: .04 + Math.random() * .05, v: .004 + Math.random() * .006, puffs: Array.from({ length: 5 }, () => [Math.random() - .5, Math.random() - .5, .5 + Math.random() * .6]) })
  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr)
    const want = Math.round(W * H / 8000)
    while (stars.length < want) stars.push(star())
    stars.length = want
    while (clouds.length < 9) clouds.push(cloud(Math.random() * 1.4 - .2))
    while (drops.length < 160) drops.push({ x: Math.random(), y: Math.random(), v: .9 + Math.random() * .6, l: 10 + Math.random() * 14 })
  }
  resize()

  // where things should be now; recomputed every 20 seconds (the sun moves slowly)
  let goal = null, goalAt = 0, shown = null
  function aim(now) {
    const t = Date.now(), { elev, az } = sunAt(t), later = sunAt(t + 6e5).elev
    goal = { ...skyFor(elev, later > elev, weather), elev, az, weather }
    goalAt = now
  }

  let raf = 0, last = performance.now(), clock = 0, inkSet = null
  function frame(now) {
    raf = requestAnimationFrame(frame)
    if (now - last < 32) return
    const dt = Math.min((now - last) / 1000, .1); last = now
    if (!reduced) clock += dt
    if (!goal || now - goalAt > 20e3 || goal.weather !== weather) aim(now)
    const k = shown ? Math.min(1, dt * .8) : 1   // weather changes cross-fade over a few seconds
    if (!shown) shown = structuredClone(goal)
    shown.stops = shown.stops.map((s, i) => mix(s, goal.stops[i], k))
    for (const key of ['stars', 'clouds', 'fog', 'rain', 'light', 'day', 'elev', 'az']) shown[key] += (goal[key] - shown[key]) * k
    for (const key of ['a', 'warm', 'size']) shown.sun[key] += (goal.sun[key] - shown.sun[key]) * k
    paint(shown, dt)
  }

  function paint(s, dt) {
    const [a, b, c, d] = s.stops
    sky.style.background = `linear-gradient(180deg, ${css(a)} 0%, ${css(b)} 38%, ${css(c)} 72%, ${css(d)} 100%)`
    fogEl.style.background = s.fog > .01 ? `linear-gradient(0deg, ${css(mix(d, [.92, 0, 0], .35), s.fog)} 0%, ${css(mix(c, [.9, 0, 0], .3), s.fog * .55)} 45%, transparent 85%)` : ''
    const dark = s.light > .5
    if (inkSet !== dark) {
      inkSet = dark
      const t = dark ? DARK_INK : LIGHT_INK
      for (const [k, v] of Object.entries(t)) root.style.setProperty(`--${k}`, v)
      root.style.setProperty('--caret', t.ink)
      root.style.colorScheme = dark ? 'light' : 'dark'
    }
    root.style.setProperty('--paper', css(a))
    root.style.setProperty('--barbg', css(a, .55))
    root.style.setProperty('--barink', a[0] > .6 ? DARK_INK.ink : LIGHT_INK.ink)
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', css(a))

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
    // the sun: east on the left, west on the right, at its real height
    const horizon = H * .86
    const sx = W * (.06 + .88 * clamp((s.az - 70) / 220)), sy = horizon - s.elev * (H * .9 / 60)
    if (s.sun.a > .01) {
      const warm = mix(oklab(hex('#fff4dc')), oklab(hex('#ffb070')), s.sun.warm)
      const rad = Math.max(W, H) * .5 * s.sun.size
      const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, rad)
      g.addColorStop(0, css(warm, .55 * s.sun.a)); g.addColorStop(.08, css(warm, .32 * s.sun.a)); g.addColorStop(.35, css(warm, .1 * s.sun.a)); g.addColorStop(1, css(warm, 0))
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
      if (s.sun.size < 2 && sy < H && s.elev < 18) { ctx.fillStyle = css(mix(warm, [1, 0, 0], .4), .9 * s.sun.a); ctx.beginPath(); ctx.arc(sx, sy, 9 + 5 * s.sun.warm, 0, 6.2832); ctx.fill() }
    }
    if (s.stars > .01) for (const st of stars) {
      if (!reduced) { st.y -= st.v * dt / H; if (st.y < -.01) Object.assign(st, star(1.01)) }
      const w = Math.sin(clock * st.tr + st.tw)
      const al = (st.base * (.55 + .45 * w) + (w > .97 ? .35 : 0)) * s.stars
      ctx.fillStyle = `rgba(255,255,255,${al.toFixed(3)})`
      ctx.beginPath(); ctx.arc(st.x * W + Math.sin(clock * .3 + st.sway) * 4, st.y * H, st.r, 0, 6.2832); ctx.fill()
    }
    if (s.clouds > .01) {
      const lit = mix(mix(s.stops[3], [.97, 0, 0], .55 * s.day), s.stops[1], .25)
      const shade = mix(s.stops[1], [s.stops[1][0] * .8, 0, 0], .4)
      for (const cl of clouds) {
        if (!reduced) { cl.x -= cl.v * dt; if (cl.x < -.4) Object.assign(cl, cloud(1.3)) }
        for (const [px, py, pr] of cl.puffs) {
          const x = (cl.x + px * cl.w) * W, y = (cl.y + py * cl.h) * H, r = pr * cl.w * W * .55
          const g = ctx.createRadialGradient(x, y - r * .2, 0, x, y, r)
          g.addColorStop(0, css(lit, .5 * s.clouds)); g.addColorStop(.6, css(shade, .22 * s.clouds)); g.addColorStop(1, css(shade, 0))
          ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(x, y, r, r * .55, 0, 0, 6.2832); ctx.fill()
        }
      }
    }
    if (s.rain > .01) {
      ctx.strokeStyle = s.light > .5 ? `rgba(40,50,70,${(.22 * s.rain).toFixed(3)})` : `rgba(210,220,240,${(.22 * s.rain).toFixed(3)})`
      ctx.lineWidth = 1; ctx.beginPath()
      for (const r of drops) {
        if (!reduced) { r.y += r.v * dt * 1.2; if (r.y > 1.05) { r.y = -.05; r.x = Math.random() } }
        ctx.moveTo(r.x * W, r.y * H); ctx.lineTo(r.x * W - r.l * .25, r.y * H + r.l)
      }
      ctx.stroke()
    }
  }

  raf = requestAnimationFrame(frame)
  addEventListener('resize', resize)
  return () => {
    alive = false
    clearTimeout(poll); cancelAnimationFrame(raf); removeEventListener('resize', resize)
    for (const el of [sky, cv, fogEl]) el.remove()
    for (const v of VARS) root.style.removeProperty(v)
    root.style.colorScheme = ''
  }
}
