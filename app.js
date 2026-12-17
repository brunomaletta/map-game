const $ = selector => document.querySelector(selector)
const map = new Globe($('#map'), world, guess)
const promptCard = $('.prompt')
const skipButton = $('#skip')
const endButton = $('#end')
let round
let ended
let feedbackTimer
let audio

// Store accumulated play time separately so dialogs and hidden tabs pause it.
let elapsed = 0
let runningSince = null
let started = false

function seconds() {
  const current = runningSince === null ? 0 : performance.now() - runningSince
  return Math.floor((elapsed + current) / 1000)
}

function syncClock() {
  const shouldRun = started && !ended && round.target && !document.hidden && !$('dialog[open]')
  if (shouldRun && runningSince === null) runningSince = performance.now()
  if (!shouldRun && runningSince !== null) {
    elapsed += performance.now() - runningSince
    runningSince = null
  }
  $('#time').textContent = formatTime(seconds())
}

setInterval(() => {
  if (runningSince !== null) $('#time').textContent = formatTime(seconds())
}, 250)
document.addEventListener('visibilitychange', syncClock)

function chime(frequencies) {
  if (!$('#sound').checked || !window.AudioContext) return
  audio ??= new AudioContext()
  if (audio.state === 'suspended') audio.resume()
  frequencies.forEach((hz, i) => {
    const tone = audio.createOscillator()
    const volume = audio.createGain()
    const start = audio.currentTime + i * .09
    tone.frequency.value = hz
    volume.gain.setValueAtTime(.001, start)
    volume.gain.exponentialRampToValueAtTime(.08, start + .01)
    volume.gain.exponentialRampToValueAtTime(.001, start + .24)
    tone.connect(volume).connect(audio.destination)
    tone.start(start)
    tone.stop(start + .25)
  })
}

function updateStats() {
  $('#found').textContent = round.found
  $('#total').textContent = round.total
  $('#missed').textContent = round.missed
}

function next() {
  clearTimeout(feedbackTimer)
  feedbackTimer = null
  map.clearFeedback()
  promptCard.className = 'prompt'
  if (!round.target) return finish()
  skipButton.disabled = round.queue.length < 2
  $('#instruction').textContent = 'Find on the globe'
  $('#flag').src = flags[round.target.id]
  $('#flag').alt = 'Flag of ' + round.target.name
  $('#country').textContent = round.target.name
  $('#country').className = round.target.name.length > 13 ? 'long' : ''
  for (const el of [$('#flag'), $('.target')]) {
    el.classList.remove('reveal')
    void el.offsetWidth
    el.classList.add('reveal')
  }
}

function start(countries) {
  $('dialog[open]')?.close()
  ended = started = false
  runningSince = null
  elapsed = 0
  round = new Round(countries)
  map.answers = round.answers
  map.reset()
  endButton.querySelector('span').textContent = 'End game'
  $('#flag').hidden = !$('#showFlags').checked
  skipButton.querySelector('span').textContent = 'Skip'
  skipButton.title = 'Move this country to the end (S)'
  skipButton.querySelector('svg').hidden = false
  syncClock()
  updateStats()
  next()
}

function guess(point, touch) {
  if (feedbackTimer || ended || $('dialog[open]') || !map.canGuess(point)) return
  const country = round.target
  const correct = map.hit(country, point, touch)
  started = true
  round.answer(correct)
  syncClock()
  updateStats()
  map.reveal(country, correct, point)
  promptCard.classList.add(correct ? 'correct' : 'wrong')
  $('#instruction').textContent = correct ? 'Correct!' : 'Missed'
  skipButton.disabled = true
  feedbackTimer = setTimeout(next, correct ? 800 : 2100)
  chime(correct ? [523, 784] : [294, 220])
}

function skip() {
  if (ended) return start(world.countries)
  if (skipButton.disabled) return
  started = true
  syncClock()
  round.skip()
  next()
}

function openDialog(dialog) {
  dialog.showModal()
  syncClock()
}

function finish() {
  clearTimeout(feedbackTimer)
  feedbackTimer = null
  ended = true
  syncClock()
  $('dialog[open]')?.close()
  map.clearFeedback()
  map.reset()
  const missed = round.answers.filter(a => !a.correct).map(a => a.country)
  const remaining = round.queue.length
  const duration = formatTime(seconds())
  const score = round.found + ' / ' + round.total
  const title = remaining ? 'Game ended' : missed.length ? 'Round complete' : 'Perfect round!'
  $('#resultTitle').textContent = title
  $('#score').textContent = score
  $('#detail').textContent = missed.length + ' missed · ' + remaining + ' unplayed · ' + duration
  $('#best').hidden = true
  if (!remaining && round.total === world.countries.length) {
    try {
      const key = 'borderless.best.' + round.total
      let best = JSON.parse(localStorage.getItem(key))
      if (!best || round.found > best.score || (round.found === best.score && seconds() < best.time)) {
        best = { score: round.found, time: seconds() }
        localStorage.setItem(key, JSON.stringify(best))
      }
      $('#best').textContent = 'Best score  ·  ' + best.score + ' / ' + round.total + ' in ' + formatTime(best.time)
      $('#best').hidden = false
    } catch { /* Storage can be unavailable on local files or in private browsing. */ }
  }
  $('#practice').hidden = !missed.length
  $('#practice').onclick = () => start(missed)
  endButton.querySelector('span').textContent = 'Results'
  $('#flag').hidden = true
  promptCard.className = 'prompt'
  $('#instruction').textContent = title
  $('#country').className = ''
  $('#country').textContent = score
  skipButton.disabled = false
  skipButton.querySelector('span').textContent = 'New game'
  skipButton.title = 'Play all countries'
  skipButton.querySelector('svg').hidden = true
  openDialog($('#results'))
}

skipButton.onclick = skip
$('#restart').onclick = () => start(world.countries)
$('#finish').onclick = finish
$('#settings').onclick = () => openDialog($('#preferences'))
$('#help').onclick = () => openDialog($('#how'))
endButton.onclick = () => {
  if (ended) return openDialog($('#results'))
  if (!round.target) return finish()
  $('#remaining').textContent = 'You’ve found ' + round.found + ' of ' + round.total
    + ' countries. Unplayed countries won’t count as misses.'
  openDialog($('#confirm'))
}
for (const input of document.querySelectorAll('#preferences input')) {
  const key = 'borderless.' + input.id
  try {
    input.checked = localStorage.getItem(key) !== 'false'
  } catch { /* Use the defaults when storage is unavailable. */ }
  input.onchange = () => {
    if (input.id === 'showFlags') $('#flag').hidden = ended || !input.checked
    if (input.id === 'sound') chime([660])
    try {
      localStorage.setItem(key, String(input.checked))
    } catch { /* The setting still applies for this session. */ }
  }
}
for (const button of document.querySelectorAll('[data-close]')) {
  button.onclick = () => button.closest('dialog').close()
}
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.onclose = syncClock
}
document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || ended || $('dialog[open]')) return
  if (e.key.toLowerCase() === 's') skip()
})
if (matchMedia('(pointer: coarse)').matches) $('#zoomTip').textContent = 'Pinch to zoom'
start(world.countries)
