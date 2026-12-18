const $ = selector => document.querySelector(selector)
const map = new Globe($('#map'), world, guess)
const promptCard = $('.prompt')
const skipButton = $('#skip')
const endButton = $('#end')
const pointsFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
let round
let ended
let feedbackTimer
let awardTimer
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

const regionViews = {
  Africa: [[18, 3], 1], Asia: [[90, 28], 1], Europe: [[17, 52], 1.45],
  'North Africa': [[10, 25], 1.6], 'West Africa': [[-4, 12], 2.25],
  'Central Africa': [[19, 1], 2.15], 'East Africa': [[43, -7], 1.7], 'Southern Africa': [[23, -25], 3.4],
  'West Asia': [[44, 28], 2.25], 'Central Asia': [[67, 44], 2.5], 'East Asia': [[110, 37], 1.6],
  'South Asia': [[77, 19], 2.25], 'Southeast Asia': [[115, 7], 1.85],
  'North America': [[-103, 47], 1], 'Central America': [[-85, 13], 5.8],
  Caribbean: [[-73, 17], 4], Oceania: [[155, -22], 1], 'South America': [[-60, -19], 1.15]
}

function checkPerfect(country) {
  const group = regionStats(world.countries, round.answers).find(g => g.name === country.region)
  if (!group.perfect) return
  map.perfect.add(group.name)
  const award = $('#award')
  award.textContent = '★  Perfect region!  ·  ' + group.name + '  ' + group.found + ' / ' + group.size
  award.hidden = false
  clearTimeout(awardTimer)
  awardTimer = setTimeout(() => { award.hidden = true }, 3000)
}

function showRegions(container, selected, answers, label = 'Regions') {
  const groups = regionStats(world.countries, answers, selected)
  const perfect = groups.filter(g => g.perfect)
  const heading = element('div', 'region-heading', label)
  if (perfect.length) heading.append(element('span', 'perfect-count', '★ ' + perfect.length + ' perfect'))
  const columns = element('div', 'region-grid label')
  for (const text of ['Region', 'Found', 'Points', 'Accuracy']) columns.append(element('span', '', text))
  container.replaceChildren(heading, columns)
  function regionRow(group, children) {
    const row = element('button', 'region-grid region-row')
    if (group.perfect) row.classList.add('perfect')
    row.title = 'View ' + group.name + ' on the globe'
    const name = element('span', 'region-name', group.name)
    if (group.perfect) name.append(element('span', 'star', ' ★'))
    if (children) {
      row.title = 'Show or hide regions in ' + group.name
      row.setAttribute('aria-expanded', 'false')
      name.prepend(element('span', 'expander', '›'))
      const stars = children.filter(g => g.perfect).length
      if (stars) name.append(element('span', 'lime', '  ★ ' + stars))
    }
    const bar = element('span', 'region-bar')
    bar.style.setProperty('--found', group.found / group.total * 100 + '%')
    bar.style.setProperty('--played', group.played / group.total * 100 + '%')
    name.append(bar)
    const accuracy = group.accuracy === null ? '—' : group.accuracy === 1 ? '100%' : (group.accuracy * 100).toFixed(1) + '%'
    row.append(name, element('span', '', group.found + ' / ' + group.total),
      element('span', '', group.played ? pointsFormat.format(group.points) : '—'), element('span', '', accuracy))
    row.onclick = () => {
      if (children) {
        const expand = row.getAttribute('aria-expanded') !== 'true'
        row.setAttribute('aria-expanded', String(expand))
        row.nextElementSibling.hidden = !expand
        if (!expand || $('#standings').open) return
      }
      if ($('#standings').open) $('#standings').close()
      map.flyTo(...regionViews[group.name])
    }
    return row
  }
  for (const continent of ['Africa', 'Asia']) {
    const children = groups.filter(g => g.name.endsWith(' ' + continent))
    if (!children.length) continue
    if (children.length === 1) {
      container.append(regionRow(children[0]))
      continue
    }
    const sum = key => children.reduce((n, g) => n + g[key], 0)
    const played = sum('played'), points = sum('points')
    const section = element('div', 'subregions')
    section.hidden = true
    for (const group of children) section.append(regionRow(group))
    container.append(regionRow({
      name: continent, total: sum('total'), found: sum('found'), played, points,
      accuracy: played ? points / (played * MAX_POINTS) : null
    }, children), section)
  }
  for (const group of groups) {
    if (!/ (Africa|Asia)$/.test(group.name)) container.append(regionRow(group))
  }
  return perfect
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

function start(countries, practice = false) {
  const game = new Round(countries)
  game.practice = practice
  begin(game)
}

function begin(game, sharedTime) {
  const shared = sharedTime !== undefined
  if (!shared && resultPrefix.test(location.hash)) history.replaceState(null, '', location.href.split('#')[0])
  clearTimeout(feedbackTimer)
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close()
  $('#award').hidden = true
  map.perfect.clear()
  map.review = false
  map.marker.hidden = true
  ended = started = false
  runningSince = null
  elapsed = (sharedTime ?? 0) * 1000
  round = game
  round.shared = shared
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
  if (shared) {
    finish()
    if (game.sample) map.flyTo([-78, 8], 1)
    return
  }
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
  if (correct) checkPerfect(country)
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
  map.review = true
  syncClock()
  $('dialog[open]')?.close()
  map.clearFeedback()
  map.reset()
  endButton.querySelector('span').textContent = endButton.title = 'Results'
  $('#flag').hidden = true
  promptCard.className = 'prompt'
  $('#turnPoints').hidden = true
  $('#award').hidden = true
  skipButton.disabled = false
  if (round instanceof TeamMatch) return finishMatch()
  const missed = round.answers.filter(a => !a.correct).map(a => a.country)
  const remaining = round.queue.length
  const duration = formatTime(seconds())
  const score = round.found + ' / ' + round.total
  const title = round.sample ? 'Sample round' : round.shared ? 'Shared result' :
    remaining ? 'Game ended' : missed.length ? 'Round complete' : 'Perfect round!'
  $('#resultTitle').textContent = title
  $('#score').textContent = score
  $('#finalPoints').textContent = $('#points').textContent + ' / ' + $('#maxPoints').textContent
  $('#finalAccuracy').textContent = $('#accuracy').textContent
  $('#detail').textContent = missed.length + ' missed · ' + (remaining ? remaining + ' unplayed · ' : '') + duration
  $('#best').hidden = true
  $('#best').open = false
  if (!remaining && !round.practice && !round.shared && !round.sample) {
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
  $('#practice').onclick = () => start(missed, true)
  $('#instruction').textContent = title
  $('#country').className = ''
  $('#country').textContent = score
  setAction('New game', 'Play all countries', false)
  const perfect = showRegions($('#regionResults'), round.countries, round.answers)
  map.perfect = new Set(perfect.map(group => group.name))
  $('#results').show()
  if (perfect.length) map.flyTo(...regionViews[perfect[0].name])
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
  if (ended) {
    if (round instanceof TeamMatch) return showStandings()
    return $('#results').open ? $('#results').close() : $('#results').show()
  }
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
  if (e.key === 'Escape' && $('#results').open && !$('dialog:modal')) $('#results').close()
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || ended || $('dialog[open]')) return
  if (e.key.toLowerCase() === 's') skip()
})
// A shareable example of a scored globe. Practice rounds cannot set records.
function previewResults() {
  const misses = {
    ES: 405, HU: 319, UA: 140, FI: 807, AL: 54, BG: 600, KZ: 270, TH: 990,
    IR: 820, JP: 332, NP: 201, SY: 59, KH: 620, AM: 192, MY: 84, PH: 87, MX: 230,
    CU: 408, BD: 746, GD: 62, BS: 1150, NZ: 601, TV: 2800, FJ: 460, SB: 900
  }
  start(world.countries, true)
  round.sample = true
  elapsed = (18 * 60 + 42) * 1000
  while (round.target) {
    const km = misses[round.target.id]
    round.answer(km === undefined, km)
  }
  updateStats()
  finish()
  map.flyTo([-78, 8], 1)
}

async function loadGame() {
  const hash = location.hash
  if (hash === '#preview') return previewResults()
  if (!resultPrefix.test(hash)) return start(world.countries)
  document.body.inert = true
  let shared
  try {
    shared = await decodeResult(hash, world.countries)
  } catch {
    start(world.countries)
    openDialog($('#badResult'))
    return
  } finally {
    document.body.inert = false
  }
  if (shared.game instanceof TeamMatch) {
    $('#teamCount').value = shared.game.teams.length
    resizeRoster()
    for (const {index, name, count} of shared.game.teams) {
      const row = $('#roster').children[index]
      row.querySelector('.team-name').value = name
      row.querySelector('.quota').value = count
    }
    document.querySelector('[name="turnOrder"][value="' + shared.game.turnOrder + '"]').checked = true
  }
  begin(shared.game, shared.time)
}

if (matchMedia('(pointer: coarse)').matches) $('#zoomTip').textContent = 'Pinch to zoom'
loadGame()
initTeams()
initSharing()
window.addEventListener('hashchange', () => {
  if (resultPrefix.test(location.hash)) loadGame()
})
