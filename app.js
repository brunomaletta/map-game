const $ = selector => document.querySelector(selector)
const map = new Globe($('#map'), world, guess)
const promptCard = $('.prompt')
const skipButton = $('#skip')
const endButton = $('#end')
const pointsFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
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
  const shouldRun = started && !ended && round instanceof Round && round.target && !document.hidden && !$('dialog[open]')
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
  if (round instanceof TeamMatch) return renderTeams()
  $('#found').textContent = round.found
  $('#total').textContent = round.total
  $('#missed').textContent = round.missed
  $('#points').textContent = pointsFormat.format(round.points)
  $('#maxPoints').textContent = pointsFormat.format(round.maxPoints)
  $('#accuracy').textContent = round.accuracy === null ? '—' : (round.accuracy * 100).toFixed(1) + '%'
}

function distanceLabel(answer) {
  if (answer.correct) return 'Direct hit'
  return (answer.km < 1 ? '<1' : pointsFormat.format(Math.round(answer.km))) + ' km away'
}

function showPoints(answer) {
  const value = element('strong', answer.correct ? 'green' : 'gold', '+' + pointsFormat.format(answer.points) + ' pts')
  const detail = answer.correct ? HIT_BONUS + ' bonus included' : distanceLabel(answer)
  $('#turnPoints').replaceChildren(value, ' · ' + detail)
  $('#turnPoints').hidden = false
}

function next() {
  clearTimeout(feedbackTimer)
  feedbackTimer = null
  map.clearFeedback()
  promptCard.className = 'prompt'
  if (!round.target) return finish()
  $('#turnPoints').hidden = true
  if (round instanceof TeamMatch) {
    renderTeams()
    skipButton.disabled = !round.canSkip
    setAction('Skip', 'Move this country to the end of this team’s list (S)')
    $('#instruction').textContent = round.current.name + ' · ' + (round.current.played + 1) + ' / ' + round.current.count
    $('#turnHint').textContent = 'Turn ' + (round.turn + 1) + ' of ' + round.total + ' · Find the country on the globe'
  } else {
    skipButton.disabled = round.queue.length < 2
    $('#instruction').textContent = 'Find on the globe'
  }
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

function setAction(label, title, arrow = true) {
  skipButton.querySelector('span').textContent = label
  skipButton.title = title
  skipButton.querySelector('svg').hidden = !arrow
}

function start(countries) {
  const game = new Round(countries)
  game.practice = countries !== world.countries
  begin(game)
}

function begin(game) {
  $('dialog[open]')?.close()
  ended = started = false
  runningSince = null
  elapsed = 0
  round = game
  const teams = round instanceof TeamMatch
  document.body.classList.toggle('team-mode', teams)
  $('.stats').hidden = teams
  $('#teamScores').hidden = !teams
  $('#turnHint').hidden = !teams
  $('#teams span').textContent = teams ? 'Scores' : 'Teams'
  map.answers = round.answers
  map.reset()
  endButton.querySelector('span').textContent = endButton.title = 'End game'
  $('#flag').hidden = !$('#showFlags').checked
  setAction('Skip', 'Move this country to the end (S)')
  syncClock()
  if (!teams) updateStats()
  next()
}

function guess(point) {
  if (feedbackTimer || round.result || ended || $('dialog[open]') || !map.canGuess(point)) return
  const country = round.target
  const correct = map.hit(country, point)
  const teams = round instanceof TeamMatch
  const nearest = correct ? null : map.distanceTo(country, point)
  started = true
  const answer = round.answer(correct, nearest?.km)
  syncClock()
  updateStats()
  showPoints(answer)
  map.reveal(country, correct, point, nearest)
  promptCard.classList.add(correct ? 'correct' : 'wrong')
  if (teams) showTurnResult()
  else {
    $('#instruction').textContent = correct ? 'Direct hit!' : 'Missed'
    skipButton.disabled = true
    feedbackTimer = setTimeout(next, correct ? 800 : 2100)
  }
  chime(correct ? [523, 784] : [294, 220])
}

function skip() {
  if (skipButton.disabled || round.result) return
  started = true
  syncClock()
  round.skip()
  next()
}

function openDialog(dialog) {
  dialog.showModal()
  syncClock()
}

function saveBest(key, score, time) {
  let best
  try {
    best = JSON.parse(localStorage.getItem(key))
  } catch { /* Replace an unreadable record. */ }
  if (Number.isFinite(best?.score) && Number.isFinite(best.time) &&
      (best.score > score || (best.score === score && best.time <= time))) return best
  best = { score, time }
  localStorage.setItem(key, JSON.stringify(best))
  return best
}

function finish() {
  clearTimeout(feedbackTimer)
  feedbackTimer = null
  ended = true
  syncClock()
  $('dialog[open]')?.close()
  map.clearFeedback()
  map.reset()
  endButton.querySelector('span').textContent = endButton.title = 'Results'
  $('#flag').hidden = true
  promptCard.className = 'prompt'
  $('#turnPoints').hidden = true
  skipButton.disabled = false
  if (round instanceof TeamMatch) return finishMatch()
  const missed = round.answers.filter(a => !a.correct).map(a => a.country)
  const remaining = round.queue.length
  const duration = formatTime(seconds())
  const score = round.found + ' / ' + round.total
  const title = remaining ? 'Game ended' : missed.length ? 'Round complete' : 'Perfect round!'
  $('#resultTitle').textContent = title
  $('#score').textContent = score
  $('#finalPoints').textContent = $('#points').textContent + ' / ' + $('#maxPoints').textContent
  $('#finalAccuracy').textContent = $('#accuracy').textContent
  $('#detail').textContent = missed.length + ' missed · ' + remaining + ' unplayed · ' + duration
  $('#best').hidden = true
  if (!remaining && !round.practice) {
    try {
      // Keep the original country-count record across the scoring update.
      const found = saveBest('borderless.best.' + round.total, round.found, seconds())
      const points = saveBest('borderless.best.points.' + round.total, round.points, seconds())
      $('#bestFound').textContent = found.score + ' / ' + round.total + ' in ' + formatTime(found.time)
      $('#bestPoints').textContent = pointsFormat.format(points.score) + ' in ' + formatTime(points.time)
      $('#best').hidden = false
    } catch { /* Storage can be unavailable on local files or in private browsing. */ }
  }
  $('#practice').hidden = !missed.length
  $('#practice').onclick = () => start(missed)
  $('#instruction').textContent = title
  $('#country').className = ''
  $('#country').textContent = score
  setAction('New game', 'Play all countries', false)
  openDialog($('#results'))
}

skipButton.onclick = () => {
  if (ended) return round instanceof TeamMatch ? openTeamSetup() : start(world.countries)
  if (!round.result) return skip()
  if (round.last) return finish()
  round.advance()
  map.reset()
  next()
}
$('#restart').onclick = () => start(world.countries)
$('#finish').onclick = finish
$('#settings').onclick = () => openDialog($('#preferences'))
$('#help').onclick = () => openDialog($('#how'))
endButton.onclick = () => {
  if (ended) return round instanceof TeamMatch ? showStandings() : openDialog($('#results'))
  if (round instanceof TeamMatch) {
    if (round.result && round.last) return finish()
    $('#remaining').textContent = round.answers.length + ' of ' + round.total + ' turns played. Show the standings now?'
    return openDialog($('#confirm'))
  }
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
initTeams()
