const root = document.documentElement
const hero = document.querySelector('.hero')
const motion = document.querySelector('#motion')
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const canvas = document.querySelector('canvas')
const ctx = canvas.getContext('2d')
let width, height, frame, previousTime
let visible = false
let paused = reducedMotion.matches

// Sparks travel parallel to the speed lines in the illustration.
const sparks = []
const colors = ['#ff277f', '#ff65b3', '#a681ff', '#fcf0ff']
function spark(x, y, burst = false) {
  const size = Math.random() ** 3
  const angle = burst ? Math.random() * Math.PI * 2 : -.66 + Math.random() * .18
  const speed = burst ? 180 + Math.random() * 640 : 38 + size * 190
  return {
    x, y, angle, speed, burst,
    length: burst ? 5 + size * 22 : 2 + size * 15,
    color: colors[Math.floor(Math.random() * colors.length)],
    age: 0,
  }
}

function resize() {
  width = canvas.clientWidth
  height = canvas.clientHeight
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

function render(dt) {
  ctx.clearRect(0, 0, width, height)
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
    const dim = s.x < width * .54 && s.y < height * .74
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
  hero.style.setProperty('--x', `${(event.clientX / width - .5) * 1.7}%`)
  hero.style.setProperty('--y', `${(event.pageY / height - .5) * 1.7}%`)
})
hero.addEventListener('pointerdown', event => {
  if (paused || event.target.closest('button')) return
  for (let i = 0; i < 28; i++) sparks.push(spark(event.clientX, event.pageY, true))
})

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
  ask: ['Explain how the router picks a model.', 'antigravity/gemini-4-neon', 'claude-code-cli/fable'],
  build: ['Add a dark mode toggle to the header.', 'openai-codex/gpt-6.3-astra', 'claude-code-cli/fable'],
  review: ['Check this patch for race conditions.', 'claude-code-cli/fable', 'openai-codex/gpt-6.3-astra'],
}
const roles = document.querySelectorAll('[data-role]')
const output = document.querySelector('.output')
const outage = document.querySelector('#outage')
let role = 'ask'
let offline = false
function route() {
  const [prompt, primary, fallback] = routes[role]
  document.querySelector('#prompt').textContent = prompt
  document.querySelector('#route').textContent = role
  document.querySelector('#destination').textContent = offline ? 'Fallback model' : 'Primary model'
  document.querySelector('#model').textContent = offline ? fallback : primary
  outage.querySelector('span').textContent = offline ? 'Restore primary' : 'Take primary offline'
  output.classList.add('routing')
}
output.addEventListener('animationend', () => output.classList.remove('routing'))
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
    statusMessage.textContent = 'Command selected. Use your device’s Copy command.'
  }
  feedbackTimer = setTimeout(() => { statusMessage.textContent = '' }, 3000)
}))
