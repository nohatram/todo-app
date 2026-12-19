import './style.css'
import { createClient, Conflict, AuthError } from './github.js'
import { createEditor } from './editor.js'
import { startCrazy } from './crazy.js'
import { startStars } from './stars.js'
import { createLocalClient } from 'virtual:local'

// The artifact build keeps files in this browser instead of GitHub (see local.js).
const LOCAL = import.meta.env.MODE === 'artifact'

const HOME = 'todo.md'
// The hidden ideas page: not linked from anywhere. Cmd/Ctrl+Shift+. (or +) or holding ~/todo opens it.
const IDEAS = 'ideas.md'
// The journal: one page a day at journal/YYYY-MM-DD.md, opened with the book in the bar or Cmd/Ctrl+J.
const isDay = (p) => /^journal\/\d{4}-\d{2}-\d{2}\.md$/.test(p || '')
const ymd = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const dayPath = (day) => `journal/${day}.md`
const dayOfPath = (p) => p.slice(8, 18)
const dayName = (day, short) => {
  const [y, m, d] = day.split('-').map(Number)
  const o = short ? { month: 'short', day: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric' }
  if (y !== new Date().getFullYear()) o.year = 'numeric'
  return new Date(y, m - 1, d).toLocaleDateString('en-US', o).toLowerCase()
}
const SAVE_DELAY = 1200
const $ = (id) => document.getElementById(id)

const store = {
  get: (k, d = null) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} },
  del: (k) => { try { localStorage.removeItem(k) } catch {} },
}

let gh = null
let doc = { path: null, sha: null, saved: '' } // what GitHub has
let timer = null
let saving = null
let conflict = false

const editor = createEditor($('editor'), {
  onChange: changed,
  onLink: openTask,
  onBack: () => back(),
  onImage: saveImage,
  loadImage,
})

// ---------- images ----------
// Images are saved to assets/ in the repo and linked with normal markdown, relative to the page.
const imageUrls = new Map() // repo path -> object URL
const MAX_SIDE = 1600

function repoPathOf(src) {
  if (/^(https?:|data:|blob:)/.test(src)) return null
  const dir = doc.path.includes('/') ? doc.path.slice(0, doc.path.lastIndexOf('/') + 1) : ''
  return decodeURIComponent(new URL(src, `https://repo/${dir}`).pathname.slice(1))
}

async function loadImage(src) {
  const path = repoPathOf(src)
  if (!path) return src
  if (imageUrls.has(path)) return imageUrls.get(path)
  const blob = await gh.getBlob(path)
  if (!blob) throw new Error('missing')
  const u = URL.createObjectURL(blob)
  imageUrls.set(path, u)
  return u
}

// Phone photos are huge; keep the long side to 1600px so the repo stays small and pages load fast.
async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
    if (scale === 1 && file.size < 700_000) return { blob: file, ext: (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg') }
    const c = document.createElement('canvas')
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale)
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height) // transparent areas become white, not black
    ctx.drawImage(bmp, 0, 0, c.width, c.height)
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85))
    return { blob, ext: 'jpg' }
  } catch {
    return { blob: file, ext: (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg') }
  }
}

async function saveImage(file) {
  if (!gh || !doc.path) return null
  const { blob, ext } = await shrink(file)
  const d = new Date(), p = (n) => String(n).padStart(2, '0')
  const name = `assets/${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${Math.random().toString(36).slice(2, 6)}.${ext}`
  imageUrls.set(name, URL.createObjectURL(blob)) // shows right away while it uploads
  upload(name, blob)
  return doc.path.includes('/') ? `../${name}` : name
}

async function upload(name, blob) {
  status('Saving image')
  try {
    await gh.putFile(name, blob, `add image ${name}`)
    status(store.get(draftKey(doc.path)) ? 'Editing' : 'Saved', 'quiet')
  } catch (e) {
    status('Image not saved', 'warn')
    banner(e instanceof AuthError ? e.message : "Couldn't save the image to GitHub. It's only on this device until it uploads.", [['Try again', () => { banner(''); upload(name, blob) }]])
  }
}


// ---------- status + banner ----------
function status(text, tone = '') {
  const s = $('status')
  s.textContent = text
  s.dataset.tone = tone
}
function banner(text, actions = []) {
  const b = $('banner')
  b.hidden = !text
  b.replaceChildren()
  if (!text) return
  const p = document.createElement('p')
  p.textContent = text
  b.append(p)
  for (const [label, fn] of actions) {
    const btn = document.createElement('button')
    btn.textContent = label
    btn.onclick = fn
    b.append(btn)
  }
}

// ---------- routing ----------
const pathFromHash = () => decodeURIComponent(location.hash.replace(/^#\/?/, '')) || HOME
const slugify = (s) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const titleOf = (path) => {
  if (path === HOME) return 'List'
  if (isDay(path)) return dayName(dayOfPath(path))
  const words = path.replace(/^tasks\//, '').replace(/\.md$/, '').replace(/-/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// ---------- the trail of pages you came through ----------
// Opening a page from another page remembers where you were, so Esc steps back one level at a time.
// Kept for the session, so a reload deep in the trail still knows the way back.
let trail = (() => { try { return JSON.parse(sessionStorage.getItem('trail')) || [] } catch { return [] } })()
const saveTrail = () => { try { sessionStorage.setItem('trail', JSON.stringify(trail)) } catch {} }

function openTask(slug, area) {
  const path = `tasks/${slugify(slug)}.md`
  if (path === doc.path) return
  // a page opened from another page takes its work/personal tag; pages under the ideas page are tagged ideas
  if (doc.path === IDEAS) area = 'ideas'
  else if (!area && doc.path !== HOME) area = /^area:\s*(\w+)/m.exec(editor.text())?.[1] || ''
  store.set(`area:${path}`, area)
  trail.push(doc.path); saveTrail()
  go(path)
}

let stopStars = null
function toggleIdeas() {
  if (doc.path === IDEAS) return back()
  trail.push(doc.path); saveTrail()
  go(IDEAS)
  return true
}

function back() {
  if (doc.path === HOME) return false
  const prev = trail.pop() ?? HOME
  saveTrail()
  go(prev)
  return true
}

// jump straight to a level above: everything below it is forgotten
function jumpTo(path) {
  const i = trail.lastIndexOf(path)
  trail = path === HOME || i < 0 ? [] : trail.slice(0, i)
  saveTrail()
  go(path)
}

const nameOf = (path) => (path === HOME ? 'todo' : path === 'journal' ? 'journal' : isDay(path) ? dayName(dayOfPath(path), true) : path.replace(/^tasks\//, '').replace(/\.md$/, ''))
function renderPath(path) {
  const nav = $('path')
  nav.replaceChildren()
  // a journal day always reads ~/todo / journal / dec 19; "journal" opens the list of days
  let chain = path === HOME ? [HOME] : isDay(path) ? [HOME, 'journal', path] : [...(trail[0] === HOME ? [] : [HOME]), ...trail, path]
  // long trails keep the first level and the last two
  const hidden = chain.length > 4
  if (hidden) chain = [chain[0], null, ...chain.slice(-3)]
  chain.forEach((p, i) => {
    if (i) nav.append(Object.assign(document.createElement('span'), { className: 'sep', textContent: '/' }))
    if (p === null) { nav.append(Object.assign(document.createElement('span'), { className: 'gap', textContent: '…' })); return }
    const here = i === chain.length - 1
    const b = Object.assign(document.createElement('button'), { className: here ? 'crumb here' : 'crumb', textContent: nameOf(p) })
    b.onclick = here ? () => window.scrollTo({ top: 0, behavior: 'smooth' }) : p === 'journal' ? () => toggleDays() : () => jumpTo(p)
    if (here) b.setAttribute('aria-current', 'page')
    nav.append(b)
  })
}

// The artifact frame doesn't allow path-style hashes, so it navigates in memory.
function go(path, replace) {
  if (LOCAL) open(path)
  else if (replace) { history.replaceState(null, '', path === HOME ? location.pathname : `#/${path}`); open(path) }
  else location.hash = path === HOME ? '' : `/${path}`
}

// The browser's own back and forward buttons keep the trail in step.
if (!LOCAL) window.addEventListener('hashchange', () => {
  const path = pathFromHash()
  if (path === HOME) trail = []
  else if (trail[trail.length - 1] === path) trail.pop()
  saveTrail()
  open(path)
})

// ---------- load + save ----------
const draftKey = (p) => `draft:${p}`

function template(path) {
  if (isDay(path)) return `# ${dayName(dayOfPath(path))}\n\n`
  const area = store.get(`area:${path}`, '')
  return `---\narea: ${area}\nstatus: open\n---\n# ${titleOf(path)}\n\n`
}

// The ideas page and every page under it share its night sky: the page itself, anything opened from it,
// anything it links to, and any page tagged area: ideas.
function isSecret(path, text = '') {
  if (path === HOME || isDay(path)) return false
  if (path === IDEAS || trail.includes(IDEAS) || store.get(`area:${path}`) === 'ideas') return true
  if (/^area:\s*ideas\s*$/m.test(text.split(/\n---\s*\n/)[0])) return true
  const ideas = store.get(`cache:${IDEAS}`)?.text || ''
  for (const m of ideas.matchAll(/\[\[([^\]\n]+)\]\]/g)) if (`tasks/${slugify(m[1])}.md` === path) return true
  return false
}
function setSecret(on) {
  const root = document.documentElement, meta = document.querySelector('meta[name=theme-color]')
  if (on) {
    if (!('secret' in root.dataset)) { meta && (meta.dataset.was = meta.content); root.dataset.secret = '' }
    meta?.setAttribute('content', '#08090e')
    stopStars ??= startStars()
  } else if ('secret' in root.dataset) {
    delete root.dataset.secret
    if (meta?.dataset.was) meta.content = meta.dataset.was
    stopStars?.(); stopStars = null
  }
}

// Where the cursor goes when a page opens: back where you left the list, or under Notes on a task page.
const cursors = {}
function settle(path, focus) {
  const text = editor.text()
  let at = cursors[path]
  if (at == null && path !== HOME) {
    const notes = text.indexOf('## Notes\n')
    at = notes < 0 ? text.length : notes + '## Notes\n'.length
  }
  editor.place(Math.min(at ?? 0, text.length), focus)
}

async function open(path) {
  // Keep keyboard focus across pages on a computer; on a phone, don't pop the keyboard.
  const focus = editor.view.hasFocus && matchMedia('(pointer: fine)').matches
  if (doc.path) cursors[doc.path] = editor.view.state.selection.main.head
  await flush()
  try { await load(path) } finally { if (doc.path === path) settle(path, focus) }
}

async function load(path) {
  clearTimeout(timer)
  conflict = false
  banner('')
  $('back').hidden = path === HOME
  document.body.classList.toggle('is-task', path !== HOME)
  if (path === HOME) { trail = []; saveTrail() }
  const draft0 = store.get(draftKey(path)), cached0 = store.get(`cache:${path}`)
  setSecret(isSecret(path, draft0?.text ?? cached0?.text ?? ''))
  setJournal(isDay(path))
  renderPath(path)
  document.title = titleOf(path)

  // Show the local copy instantly, then reconcile with GitHub.
  const draft = store.get(draftKey(path))
  const cached = store.get(`cache:${path}`)
  doc = { path, sha: cached?.sha ?? null, saved: cached?.text ?? '' }
  editor.load(draft?.text ?? cached?.text ?? '', { fresh: true })
  status('Loading')

  try {
    const remote = await gh.get(path)
    if (doc.path !== path) return
    if (!remote) {
      doc = { path, sha: null, saved: '' }
      if (!draft) editor.load(path === HOME ? '## Today\n\n## Work\n\n## Personal\n' : path === IDEAS ? '# Ideas\n\n' : template(path), { fresh: true })
      status(draft ? 'Unsaved' : 'New page', 'quiet')
      if (draft) schedule()
      return
    }
    adopt(remote, draft)
    if (doc.path === path && !('secret' in document.documentElement.dataset) && isSecret(path, editor.text())) setSecret(true)
  } catch (e) {
    fail(e)
  }
}

// Take what GitHub has, unless there's a local draft worth keeping.
function adopt(remote, draft = store.get(draftKey(doc.path))) {
  const sameBase = draft && draft.base === remote.sha
  doc.sha = remote.sha
  doc.saved = remote.text
  store.set(`cache:${doc.path}`, remote)
  if (!draft || draft.text === remote.text) {
    store.del(draftKey(doc.path))
    if (editor.text() !== remote.text) editor.load(remote.text)
    status('Saved', 'quiet')
  } else if (sameBase) {
    if (editor.text() !== draft.text) editor.load(draft.text)
    schedule(0)
  } else {
    showConflict(remote)
  }
}

function changed(text) {
  store.set(draftKey(doc.path), { text, base: doc.sha })
  if (conflict) return
  status('Editing', 'quiet')
  schedule()
}

function schedule(ms = SAVE_DELAY) {
  clearTimeout(timer)
  timer = setTimeout(save, ms)
}

async function save() {
  if (saving) return saving
  const path = doc.path
  const text = editor.text()
  if (text === doc.saved && doc.sha) { store.del(draftKey(path)); status('Saved', 'quiet'); return }
  status('Saving')
  saving = (async () => {
    try {
      const sha = await gh.put(path, text, doc.sha, `edit ${path}`)
      if (isDay(path)) addDay(dayOfPath(path), sha)
      if (doc.path !== path) return
      doc.sha = sha
      doc.saved = text
      store.set(`cache:${path}`, { text, sha })
      const now = editor.text()
      if (now === text) { store.del(draftKey(path)); status('Saved', 'quiet') }
      else { store.set(draftKey(path), { text: now, base: sha }); schedule() }
    } catch (e) {
      if (e instanceof Conflict) {
        const remote = await gh.get(path).catch(() => null)
        if (remote) showConflict(remote)
        else fail(e)
      } else fail(e)
    } finally {
      saving = null
    }
  })()
  return saving
}

async function flush() {
  if (!doc.path || conflict) return
  clearTimeout(timer)
  if (store.get(draftKey(doc.path))) await save()
}

function showConflict(remote) {
  conflict = true
  clearTimeout(timer)
  status('Not saved', 'warn')
  banner('This page changed somewhere else while you were editing.', [
    ['Keep mine', async () => {
      conflict = false
      banner('')
      doc.sha = remote.sha
      store.set(draftKey(doc.path), { text: editor.text(), base: remote.sha })
      await save()
    }],
    ['Use the other version', () => {
      conflict = false
      banner('')
      store.set(`backup:${doc.path}`, { text: editor.text(), at: Date.now() })
      store.del(draftKey(doc.path))
      adopt(remote, null)
    }],
  ])
}

function fail(e) {
  if (e instanceof AuthError) { status('Not saved', 'warn'); banner(e.message, [['Open settings', showSettings]]); return }
  if (!navigator.onLine || e instanceof TypeError) { status('Offline, saved on this device', 'warn'); return }
  status('Not saved', 'warn')
  banner(`Couldn't reach GitHub (${e.message}). Your edits are kept on this device.`, [['Try again', () => { banner(''); save() }]])
}

// Pick up edits made elsewhere (another device, or Claude) when the app comes back into view.
async function refresh() {
  if (!gh || !doc.path || conflict || saving || store.get(draftKey(doc.path))) return
  try {
    const remote = await gh.get(doc.path)
    if (remote && remote.sha !== doc.sha) adopt(remote, null)
  } catch {}
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refresh()
  else flush()
})
window.addEventListener('focus', refresh)
window.addEventListener('online', () => { if (store.get(draftKey(doc.path))) save(); else refresh() })
window.addEventListener('pagehide', () => { flush() })

// ---------- settings ----------
function showSettings() {
  const cfg = store.get('config', {})
  $('repo').value = cfg.repo || 'nohatram/todo'
  $('token').value = cfg.token || ''
  $('branch').value = cfg.branch || 'main'
  $('cancel').hidden = !cfg.token
  $('settings').hidden = false
  $('app').hidden = true
}

$('settings-form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const cfg = { repo: $('repo').value.trim(), token: $('token').value.trim(), branch: $('branch').value.trim() || 'main' }
  $('settings-error').textContent = ''
  try {
    const test = createClient(cfg)
    await test.get(HOME)
    store.set('config', cfg)
    gh = test
    $('settings').hidden = true
    $('app').hidden = false
    banner('')
    open(pathFromHash())
  } catch (err) {
    $('settings-error').textContent = err instanceof AuthError
      ? 'GitHub rejected that token. It needs read and write access to Contents on this repo.'
      : `Couldn't reach ${cfg.repo}: ${err.message}.`
  }
})
$('cancel').onclick = () => { $('settings').hidden = true; $('app').hidden = false }
$('menu').onclick = showSettings
// While Cmd/Ctrl is held, links look clickable.
const modDown = (on) => document.documentElement.classList.toggle('mod-down', on)
window.addEventListener('keydown', (e) => { if (e.key === 'Meta' || e.key === 'Control') modDown(true) })
window.addEventListener('keyup', (e) => { if (e.key === 'Meta' || e.key === 'Control') modDown(false) })
window.addEventListener('blur', () => modDown(false))
$('addimg').onclick = () => $('imgpick').click()
$('imgpick').onchange = (e) => { editor.insertImages(e.target.files); e.target.value = '' }

// ---------- light / dark / crazy ----------
// The button cycles light, dark, crazy and shows where it takes you next:
// a moon in light mode, a chain of orbs in dark mode, a sun in crazy mode.
// (Sky mode lives in sky.js, switched off for now: add `sky` back to THEMES to bring it back.)
const MOON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M12.6 10.4A5.6 5.6 0 0 1 5.6 3.4a5.6 5.6 0 1 0 7 7Z" fill="currentColor"/></svg>'
const SUN = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="3" fill="currentColor"/><g stroke="currentColor" stroke-width="1.5" stroke-linecap="square"><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1"/></g></svg>'
const ORBS = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="4.6" cy="4.2" r="3.1" fill="currentColor"/><circle cx="8.6" cy="8" r="3.1" fill="currentColor" opacity=".7"/><circle cx="11.6" cy="12.2" r="3.1" fill="currentColor" opacity=".45"/></svg>'
const CLOCK = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 4.4V8l2.6 1.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/></svg>'
const THEMES = {
  light: { next: 'dark', icon: MOON, label: 'Switch to dark mode', color: '#f7f7f7' },
  dark: { next: 'crazy', icon: ORBS, label: 'Switch to crazy mode', color: '#161616' },
  crazy: { next: 'light', icon: SUN, label: 'Switch to light mode', color: '#999999' },
}
let crazy = null
// The journal has no crazy mode: there the button goes light and dark only, and crazy shows as light.
let journalOn = false
const JOURNAL_COLOR = { light: '#f5f1e8', dark: '#110f0c' }
const savedTheme = () => { try { return localStorage.getItem('theme') } catch { return null } }
function applyTheme(name) {
  let theme = THEMES[name] ? name : 'light'
  if (journalOn && theme === 'crazy') theme = 'light'
  const t = journalOn && THEMES[theme].next === 'crazy' ? { ...THEMES[theme], icon: THEMES.crazy.icon, label: THEMES.crazy.label } : THEMES[theme]
  if (theme === 'light') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = theme
  $('theme').innerHTML = t.icon
  $('theme').setAttribute('aria-label', t.label)
  // the ideas sky keeps its own bar color; it takes this one back when it closes
  const meta = document.querySelector('meta[name=theme-color]'), color = journalOn ? JOURNAL_COLOR[theme] : t.color
  if (meta) { if ('secret' in document.documentElement.dataset) meta.dataset.was = color; else meta.content = color }
  if (theme === 'crazy' && !crazy) crazy = startCrazy()
  if (theme !== 'crazy' && crazy) { crazy.stop(); crazy = null }
  $('tune').hidden = theme !== 'crazy'
  $('tune').setAttribute('aria-expanded', 'false')
}
applyTheme(savedTheme())
$('theme').onclick = () => {
  let next = THEMES[document.documentElement.dataset.theme || 'light']?.next || 'dark'
  if (journalOn && next === 'crazy') next = 'light'
  try { localStorage.setItem('theme', next) } catch {}
  applyTheme(next)
}
// crazy mode's tuning panel
$('tune').onclick = () => { const open = crazy?.tune(); $('tune').setAttribute('aria-expanded', String(!!open)) }
$('back').onclick = () => back()

// ---------- the journal ----------
let days = null // the days that have a page, oldest first: [{ day, sha }]
async function loadDays(force) {
  if (days && !force) return days
  try {
    const files = await gh.list('journal')
    days = files.filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f.name)).map((f) => ({ day: f.name.slice(0, 10), sha: f.sha })).sort((a, b) => (a.day < b.day ? -1 : 1))
  } catch { days ??= [] }
  return days
}
function addDay(day, sha) {
  if (!days) return
  const d = days.find((x) => x.day === day)
  if (d) d.sha = sha
  else { days.push({ day, sha }); days.sort((a, b) => (a.day < b.day ? -1 : 1)) }
  if (isDay(doc.path)) updateDayNav()
}
// the days you can step through: every day with a page, and today
const stepDays = () => [...new Set([...(days || []).map((d) => d.day), ymd()])].sort()
function updateDayNav() {
  const list = stepDays(), i = list.indexOf(dayOfPath(doc.path))
  $('prevday').disabled = i <= 0
  $('nextday').disabled = i < 0 || i >= list.length - 1
}
function setJournal(on) {
  const root = document.documentElement
  if (on) root.dataset.journal = ''
  else delete root.dataset.journal
  if (journalOn !== on) { journalOn = on; applyTheme(savedTheme()) }
  $('journal').setAttribute('aria-pressed', String(on))
  $('daynav').hidden = !on
  hideDays()
  if (on) { updateDayNav(); loadDays().then(() => isDay(doc.path) && updateDayNav()) }
}
function openJournal() {
  if (isDay(doc.path)) return back()
  trail.push(doc.path); saveTrail()
  go(dayPath(ymd()))
  return true
}
// stepping between days swaps the page in place, so Esc still goes back to where you came from
async function stepDay(dir) {
  if (!isDay(doc.path)) return
  await loadDays()
  const list = stepDays(), i = list.indexOf(dayOfPath(doc.path)), to = list[i + dir]
  if (to) go(dayPath(to), true)
}
$('journal').onclick = () => openJournal()
$('prevday').onclick = () => stepDay(-1)
$('nextday').onclick = () => stepDay(1)

// the list of days, newest first, each with its first line
function hideDays() {
  if ($('days').hidden) return
  $('days').hidden = true
  $('editor').hidden = false
}
async function toggleDays() {
  if (!$('days').hidden) return hideDays()
  const ol = $('days-list')
  const row = (d, first) => {
    const li = document.createElement('li')
    const b = Object.assign(document.createElement('button'), { className: 'day' + (dayPath(d.day) === doc.path ? ' here' : '') })
    b.append(Object.assign(document.createElement('span'), { className: 'day-date', textContent: dayName(d.day) }),
      Object.assign(document.createElement('span'), { className: 'day-first', textContent: first ?? '' }))
    b.onclick = () => { hideDays(); if (dayPath(d.day) !== doc.path) go(dayPath(d.day), true) }
    li.append(b)
    return li
  }
  ol.replaceChildren(Object.assign(document.createElement('li'), { className: 'day-none', textContent: 'Loading' }))
  $('editor').hidden = true
  $('days').hidden = false
  const list = [...(await loadDays(true))].reverse()
  if (isDay(doc.path)) updateDayNav()
  if ($('days').hidden) return
  if (!list.length) { ol.replaceChildren(Object.assign(document.createElement('li'), { className: 'day-none', textContent: 'No days yet. Today starts when you write on it.' })); return }
  const firstLine = (text) => text.split('\n').map((l) => l.trim()).find((l) => l && !/^#/.test(l) && !/^---$/.test(l))?.replace(/^[-*>]\s+/, '') ?? ''
  const rows = list.slice(0, 60).map((d) => {
    const c = store.get(`cache:${dayPath(d.day)}`)
    const li = row(d, c?.sha === d.sha ? firstLine(c.text) : '')
    if (c?.sha !== d.sha) gh.get(dayPath(d.day)).then((r) => { if (r) { store.set(`cache:${dayPath(d.day)}`, r); li.querySelector('.day-first').textContent = firstLine(r.text) } }).catch(() => {})
    return li
  })
  ol.replaceChildren(...rows)
}
// Cmd/Ctrl+J opens today's page, and closes the journal again
window.addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.code !== 'KeyJ') return
  e.preventDefault()
  openJournal()
}, true)

// ---------- the way into the ideas page ----------
// Cmd/Ctrl+Shift+. or Cmd/Ctrl+Shift+plus, from anywhere; the same again (or Esc) takes you back.
window.addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey) return
  if (e.code !== 'Period' && e.code !== 'Equal' && e.code !== 'NumpadAdd') return
  e.preventDefault()
  toggleIdeas()
}, true)
// Esc steps back even when the list itself doesn't have focus (after a click in the bar, say).
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  if (!$('days').hidden) { hideDays(); e.preventDefault(); return }
  if (editor.view.hasFocus || e.target.closest?.('input, textarea, select, .tune, #settings')) return
  if (back()) e.preventDefault()
})
// Or press and hold ~/todo in the top bar for a moment, on a computer or a phone.
{
  const nav = $('path')
  let hold = 0, held = false
  const cancel = () => clearTimeout(hold)
  nav.addEventListener('pointerdown', (e) => {
    if (e.button) return
    held = false
    cancel()
    hold = setTimeout(() => { held = true; navigator.vibrate?.(12); toggleIdeas() }, 650)
  })
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) nav.addEventListener(ev, cancel)
  // the click that ends a hold isn't a click on the crumb
  nav.addEventListener('click', (e) => { if (held) { e.stopPropagation(); e.preventDefault(); held = false } }, true)
  nav.addEventListener('contextmenu', (e) => e.preventDefault())
}

// ---------- start ----------
const cfg = store.get('config')
if (LOCAL) {
  document.documentElement.classList.add('is-artifact')
  $('menu').hidden = true
  gh = createLocalClient()
  open(HOME)
} else if (cfg?.token) {
  gh = createClient(cfg)
  open(pathFromHash())
} else {
  showSettings()
}
