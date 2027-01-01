const root = document.documentElement
const hero = document.querySelector('.hero')
const motion = document.querySelector('#motion')
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const canvas = document.querySelector('canvas')
const ctx = canvas.getContext('2d')
let width, height, mobile, frame, previousTime
let visible = false
let paused = reducedMotion.matches

// Sparks travel parallel to the speed lines in the illustration.
const sparks = []
const colors = ['#ff277f', '#ff65b3', '#a681ff', '#fcf0ff']
function randomColor() {
  return colors[Math.floor(Math.random() * colors.length)]
}

function spark(x, y, burst = false) {
  const size = Math.random() ** 3
  const angle = burst ? Math.random() * Math.PI * 2 : -.66 + Math.random() * .18
  const speed = burst ? 300 + Math.random() * 1080 : 85 + size * 410
  return {
    x, y, angle, speed, burst,
    length: burst ? 8 + size * 44 : 3 + size * 29,
    color: randomColor(),
    age: 0,
  }
}

function resize() {
  width = canvas.clientWidth
  height = canvas.clientHeight
  mobile = width <= 760
  const ratio = Math.min(devicePixelRatio, 1.5)
  canvas.width = width * ratio
  canvas.height = height * ratio
  ctx.scale(ratio, ratio)
  sparks.length = 0
  for (let i = 0; i < Math.min(125, width / 10); i++) {
    sparks.push(spark(Math.random() * width, Math.random() * height))
  }
  render(0)
}

// Perspective streaks accelerate away from a moving vanishing point.
const stars = Array.from({ length: 175 }, () => ({
  angle: Math.random() * Math.PI * 2,
  depth: Math.random(),
  speed: .25 + Math.random() * .72,
  color: randomColor(),
}))
let clock = 0
let impact
const trail = []

function warp(dt, boost) {
  const x = width * ((mobile ? .51 : .68) + .05 * Math.sin(clock * 1.6))
  const y = mobile ? width * .61 : height * (.56 + .08 * Math.cos(clock * 1.9))
  const speed = .85 + .65 * Math.cos(clock * 1.7) + boost * 4
  ctx.save()
  ctx.translate(x, y)
  ctx.globalCompositeOperation = 'lighter'
  for (const star of stars) {
    star.depth = (star.depth + star.speed * dt * speed) % 1
    const distance = star.depth ** 3
    const dx = Math.cos(star.angle) * width
    const dy = Math.sin(star.angle) * (mobile ? width : height)
    const end = .16 + distance
    const tail = end - distance * speed * .19
    const nearText = mobile ? dy > 0 : dx < 0 && Math.abs(dy) < height * .6
    ctx.globalAlpha = Math.min(1, distance * 2.5) * (nearText ? .17 : .7)
    ctx.strokeStyle = star.color
    ctx.lineWidth = .6 + distance * 3
    ctx.beginPath()
    ctx.moveTo(dx * tail, dy * tail)
    ctx.lineTo(dx * end, dy * end)
    ctx.stroke()
  }
  ctx.restore()
}

// A traveling electrical discharge with a bright core and a wide neon halo.
function arc(points, color, power) {
  ctx.beginPath()
  for (const point of points) ctx.lineTo(point.x, point.y)
  ctx.strokeStyle = color
  ctx.globalAlpha = power * .24
  ctx.lineWidth = 10
  ctx.shadowColor = color
  ctx.shadowBlur = 16
  ctx.stroke()
  ctx.shadowBlur = 0
  ctx.globalAlpha = power
  ctx.lineWidth = 4
  ctx.stroke()
  ctx.strokeStyle = '#fff'
  ctx.lineWidth = 1.4
  ctx.stroke()
}

function lightning(phase) {
  if (phase > 1) return
  const span = mobile ? width : height
  const points = []
  for (let i = 0; i <= 52; i++) {
    const t = i / 52
    const noise = Math.sin(i * 41 + clock * 7) * .019 + Math.sin(i * 75.8 - clock * 5) * .032
    const bend = .06 * Math.sin(t * 17 + phase * 8) + noise
    points.push({
      x: width * (mobile ? -.18 + t * .64 + bend : .34 + t * .49 + bend * .56),
      y: span * (1.13 - t * 1.29 + noise),
    })
  }
  const head = phase * 86
  const tail = Math.max(0, Math.floor(head) - 34)
  arc(points.slice(tail, Math.ceil(head)), '#9851ff', Math.sin(phase * Math.PI))
}

function drawImpact(boost) {
  ctx.strokeStyle = '#ff4aad'
  ctx.globalAlpha = boost
  ctx.lineWidth = 1 + boost * 5
  for (const radius of [150, 255, 270]) {
    ctx.beginPath()
    ctx.arc(impact.x, impact.y, radius * (1 - boost ** 3), 0, Math.PI * 2)
    ctx.stroke()
  }
}

function drawSparks(dt) {
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i]
    s.age += dt
    s.x += Math.cos(s.angle) * s.speed * dt
    s.y += Math.sin(s.angle) * s.speed * dt
    if (s.burst) {
      if (s.age > .65) {
        sparks.splice(i, 1)
        continue
      }
      s.speed *= Math.exp(-3 * dt)
    } else {
      if (s.x > width + 10) s.x = -10
      if (s.y < -10) s.y = height + 10
    }
    // Keep the copy clear even when the sparks pass over it.
    const dim = mobile ? s.y > width * .86 : s.x < width * .54 && s.y < height * .74
    ctx.globalAlpha = s.burst ? 1 - s.age / .65 : (dim ? .24 : .8) * (.7 + .3 * Math.sin(s.age * 4 + i))
    ctx.fillStyle = ctx.shadowColor = s.color
    ctx.shadowBlur = s.length > 7 ? 9 : 0
    ctx.save()
    ctx.translate(s.x, s.y)
    ctx.rotate(s.angle)
    ctx.beginPath()
    ctx.moveTo(-s.length, 0)
    ctx.lineTo(0, -1.7)
    ctx.lineTo(s.length * .3, 0)
    ctx.lineTo(-2, 1.3)
    ctx.fill()
    ctx.restore()
  }
}

function render(dt) {
  ctx.clearRect(0, 0, width, height)
  clock += dt
  ctx.save()
  if (!paused) {
    const boost = impact ? Math.max(0, 1 - (clock - impact.time) / .85) : 0
    warp(dt, boost)
    lightning(clock % 2.6)
    while (trail.length && clock - trail[0].time > .21) trail.shift()
    if (trail.length > 1) arc(trail, '#ff147d', .85 * (1 - (clock - trail.at(-1).time) / .21))
    if (boost) drawImpact(boost)
  }
  drawSparks(dt)
  ctx.restore()
}

function tick(time) {
  render(Math.min((time - previousTime) / 1000, .05))
  previousTime = time
  frame = requestAnimationFrame(tick)
}

function updateMotion() {
  root.classList.toggle('paused', paused)
  root.classList.toggle('playing', !paused)
  motion.title = paused ? 'Play animation' : 'Pause animation'
  motion.setAttribute('aria-label', motion.title)
  cancelAnimationFrame(frame)
  if (paused && width) {
    impact = undefined
    trail.length = 0
    while (sparks.at(-1)?.burst) sparks.pop()
    render(0)
  }
  if (visible && !paused) {
    previousTime = performance.now()
    frame = requestAnimationFrame(tick)
  }
}

new ResizeObserver(resize).observe(hero)
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting
  updateMotion()
}).observe(hero)
reducedMotion.addEventListener('change', () => {
  paused = reducedMotion.matches
  updateMotion()
})
motion.addEventListener('click', () => {
  paused = !paused
  updateMotion()
})
hero.addEventListener('pointermove', event => {
  if (paused || event.pointerType !== 'mouse') return
  hero.style.setProperty('--x', `${(event.clientX / width - .5) * 3}%`)
  hero.style.setProperty('--y', `${(event.pageY / height - .5) * 3}%`)
  trail.push({ x: event.clientX, y: event.pageY, time: clock })
  if (trail.length > 18) trail.shift()
})
hero.addEventListener('pointerdown', event => {
  if (paused || event.target.closest('button')) return
  impact = { x: event.clientX, y: event.pageY, time: clock }
  for (let i = 0; i < 55; i++) sparks.push(spark(impact.x, impact.y, true))
})

const sections = new IntersectionObserver(entries => {
  for (const entry of entries) entry.target.classList.toggle('enter', entry.isIntersecting && !paused)
}, { threshold: .12 })
document.querySelectorAll('.content').forEach(section => sections.observe(section))

// Opt-in arcade cues. No samples or background audio.
const sound = document.querySelector('#sound')
let audio
function chime(notes) {
  if (sound.getAttribute('aria-pressed') !== 'true') return
  notes.forEach((frequency, index) => {
    const start = audio.currentTime + index * .055
    const tone = audio.createOscillator()
    const volume = audio.createGain()
    tone.type = 'triangle'
    tone.frequency.value = frequency
    volume.gain.setValueAtTime(0, start)
    volume.gain.linearRampToValueAtTime(.09, start + .01)
    volume.gain.exponentialRampToValueAtTime(.0001, start + .32)
    tone.connect(volume).connect(audio.destination)
    tone.start(start)
    tone.stop(start + .33)
  })
}
sound.addEventListener('click', () => {
  audio ??= new AudioContext()
  audio.resume()
  const on = sound.getAttribute('aria-pressed') !== 'true'
  sound.setAttribute('aria-pressed', String(on))
  document.querySelector('#sound-state').textContent = on ? 'on' : 'off'
  chime([330, 494, 659, 988])
})
document.addEventListener('click', event => {
  if (!event.target.closest('#sound')) chime(event.target.closest('button, a') ? [494, 740] : [247])
})

// Illustrative routes from compainy.example.json, not live requests.
const routes = {
  general: ['Add a dark mode toggle to the header.', 'claude-code-cli/opus', 'openai-codex/gpt-6.3-astra'],
  research: ['Compare current SQLite WAL backup tools and limits.', 'antigravity/gemini-4-neon', 'claude-code-cli/opus'],
  review: ['Check this patch for race conditions.', 'openai-codex/gpt-6.3-astra', 'antigravity/gemini-4-neon'],
}
const roles = document.querySelectorAll('[data-role]')
const output = document.querySelector('.output')
const outage = document.querySelector('#outage')
let role = 'general'
let offline = false
function route() {
  const [prompt, primary, fallback] = routes[role]
  document.querySelector('#prompt').textContent = prompt
  document.querySelector('#route').textContent = role
  document.querySelector('#destination').textContent = offline ? 'Fallback model' : 'Primary model'
  document.querySelector('#model').textContent = offline ? fallback : primary
  outage.querySelector('span').textContent = offline ? 'Restore primary' : 'Take primary offline'
  if (!paused) output.classList.add('routing')
}
function finishRoute(event) {
  if (event.animationName === 'route') output.classList.remove('routing')
}
output.addEventListener('animationend', finishRoute)
output.addEventListener('animationcancel', finishRoute)
roles.forEach(button => button.addEventListener('click', () => {
  role = button.dataset.role
  roles.forEach(item => item.setAttribute('aria-pressed', String(item === button)))
  offline = false
  route()
}))
outage.addEventListener('click', () => {
  offline = !offline
  route()
})

const statusMessage = document.querySelector('#copy-status')
let feedbackTimer
document.querySelectorAll('[data-copy]').forEach(button => button.addEventListener('click', async () => {
  const command = document.getElementById(button.dataset.copy)
  clearTimeout(feedbackTimer)
  try {
    await navigator.clipboard.writeText(command.textContent)
    statusMessage.textContent = 'Copied to clipboard.'
  } catch {
    window.getSelection().selectAllChildren(command)
    statusMessage.textContent = 'Text selected. Choose Copy on your device.'
  }
  feedbackTimer = setTimeout(() => { statusMessage.textContent = '' }, 3000)
}))
