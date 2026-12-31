// Team setup and shared-screen scoreboard. The match rules live in game.js.
const teamColors = ['#61e0ae', '#8ccaff', '#fca2b4', '#ffce58', '#c7a9ff', '#ffab79']
// Keep setup independent of the active round until Start match is pressed.
let setupQuiz

function configureRoster(mode) {
  const changed = setupQuiz?.data !== mode.data || setupQuiz?.panorama !== mode.panorama
  setupQuiz = mode
  $('#teamMap').textContent = mode.label + ' · Take turns on one screen.'
  $('#setup').classList.toggle('common-scene', !!mode.panorama)
  $('#rankingRule').textContent = mode.panorama ? 'Highest total wins.' : 'Highest average wins.'
  $('#missScoring').hidden = !!mode.data.physical || !!mode.panorama || !!mode.typing || !!mode.choose
  $('#teamScoring').textContent = mode.panorama
    ? 'Everyone plays each scene. Look away while another team places its pin. Scores appear after everyone locks in.'
    : mode.trivia ? (mode.choose ? 'Pick the correct fact' : 'Find the country from its fact') + ' for 1,000 points. Team answers leave your learning globe unchanged.'
    : mode.typing ? 'Name the highlighted place' + (mode.capital ? '’s capital' : '') + ' for 1,000 points. Small typos count.'
    : mode.data.physical
    ? 'Teams draw similar difficulty levels. A direct hit earns 1,000 points. At 100 km away you earn 700 points.'
    : mode.id === 'world'
    ? 'Get 900 for the right country and up to 100 more for proximity to its capital. Aim within 25 km for full points.'
    : 'A direct hit earns 1,000 points.'
  $('#quotaLabel').textContent = mode.plural
  const count = $('#teamCount')
  count.max = mode.panorama ? 12 : mode.countries.length
  if (count.valueAsNumber > +count.max) count.value = count.max
  resizeRoster()
  if (changed || mode.panorama) {
    const perTeam = Math.min(5, Math.floor(mode.countries.length / count.valueAsNumber))
    for (const input of document.querySelectorAll('#roster .quota')) input.value = mode.panorama ? mode.count : perTeam
  }
}

function colorTeam(element, index) {
  element.style.setProperty('--team', teamColors[index % teamColors.length])
}

function teamNames() {
  return Array.from($('#roster').children, row => {
    const field = row.querySelector('.team-name')
    return { name: field.value.trim() || field.placeholder, count: row.querySelector('.quota').valueAsNumber }
  })
}

function resizeRoster() {
  const field = $('#teamCount')
  const roster = $('#roster')
  if (!field.validity.valid) return
  while (roster.childElementCount > field.valueAsNumber) roster.lastElementChild.remove()
  while (roster.childElementCount < field.valueAsNumber) {
    const index = roster.childElementCount
    const row = $('#teamRow').content.firstElementChild.cloneNode(true)
    colorTeam(row, index)
    const name = 'Team ' + (index + 1)
    row.querySelector('.team-name').placeholder = name
    row.querySelector('.team-name').setAttribute('aria-label', name + ' name')
    roster.append(row)
  }
  for (const [i, row] of [...roster.children].entries()) {
    const count = row.querySelector('.quota')
    count.disabled = !!setupQuiz.panorama
    const name = 'Team ' + (i + 1)
    count.max = setupQuiz.countries.length - 1
    count.setAttribute('aria-label', name + ' ' + setupQuiz.plural)
    row.querySelector('[data-step="-1"]').setAttribute('aria-label', 'Fewer ' + setupQuiz.plural + ' for ' + name)
    row.querySelector('[data-step="1"]').setAttribute('aria-label', 'More ' + setupQuiz.plural + ' for ' + name)
  }
}

function validateMatch() {
  const teams = teamNames()
  const total = teams.reduce((n, t) => n + t.count, 0)
  const max = +$('#teamCount').max
  const common = setupQuiz.panorama
  const names = new Set(teams.map(t => t.name.toLowerCase()))
  let error = ''
  if (!$('#teamCount').validity.valid) error = 'Choose between 2 and ' + max + ' teams.'
  else if (!$('#teamForm').checkValidity()) error = 'Choose between 1 and ' + (max - 1) + ' ' + setupQuiz.plural + ' per team.'
  else if (!common && total > max) error = 'Choose ' + (total - max) + ' fewer ' + setupQuiz.plural + '. The limit is ' + max + '.'
  else if (names.size < teams.length) error = 'Give each team a different name.'
  $('#matchSize').textContent = error || (common ? setupQuiz.count + ' shared round' + (setupQuiz.count === 1 ? '' : 's') +
    ' · ' + difficulties[setupQuiz.difficulty] + ' · ' + (setupQuiz.timer ? setupQuiz.timer + 's per guess' : 'No timer')
    : total + ' of ' + max + ' ' + setupQuiz.plural + ' · No repeats')
  $('#matchSize').classList.toggle('red', !!error)
  $('#startMatch').disabled = !!error
  for (const field of document.querySelectorAll('.stepper input')) {
    field.previousElementSibling.disabled = field.valueAsNumber <= Number(field.min)
    field.nextElementSibling.disabled = field.valueAsNumber >= Number(field.max)
  }
  return !error
}

function openTeamSetup(mode = quiz) {
  $('dialog[open]')?.close()
  $('#replaceSolo').hidden = !started || ended
  $('#replaceSolo').textContent = 'Starting a match ends your current game.'
  configureRoster(mode)
  validateMatch()
  openDialog($('#setup'))
}

function initTeams() {
  new ResizeObserver(centerActiveTeam).observe($('#teamScores'))
  $('#teamCount').max = quiz.countries.length
  $('#teams').onclick = () => {
    if (quiz.panorama && round.multi) return showTripScores()
    return round instanceof TeamMatch ? showStandings() : openTeamSetup()
  }
  $('#editTeams').onclick = () => openTeamSetup()
  $('#rematch').onclick = () => begin(new TeamMatch(quiz.countries, round.teams, { turnOrder: round.turnOrder }))
  $('#solo').onclick = () => start(quiz.countries)
  $('#teamForm').oninput = e => {
    if (e.target === $('#teamCount')) resizeRoster()
    validateMatch()
  }
  $('#teamForm').onclick = e => {
    const button = e.target.closest('[data-step]')
    if (!button) return
    const field = button.parentElement.querySelector('input')
    if (button.dataset.step === '1') field.stepUp()
    else field.stepDown()
    field.dispatchEvent(new Event('input', { bubbles: true }))
    if (field === $('#teamCount')) $('#roster').scrollTop = $('#roster').scrollHeight
  }
  $('#teamForm').onsubmit = e => {
    e.preventDefault()
    const turnOrder = e.currentTarget.elements.turnOrder.value
    if (!validateMatch()) return
    const match = setupQuiz.panorama ? new PanoramaMatch(setupQuiz,teamNames().map(t=>t.name)) :
      new TeamMatch(setupQuiz.countries, teamNames(), { turnOrder })
    begin(match, undefined, setupQuiz)
  }
  if (location.hash === '#teams') openTeamSetup()
}

function element(tag, className, text) {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function teamLabel(team) {
  const label = element('span', 'team-label')
  label.append(element('i', 'team-dot'), element('span', '', team.name))
  return label
}

function average(team) {
  return team.played ? pointsFormat.format(team.average) : '—'
}

function renderTeams() {
  const strip = $('#teamScores')
  strip.replaceChildren()
  for (const team of round.teams) {
    const item = element('button', 'team-stat')
    colorTeam(item, team.index)
    if (!ended && team === round.current) item.setAttribute('aria-current', 'step')
    item.title = team.name + ' · ' + team.played + ' / ' + team.count + ' played · View scores'
    item.onclick = showStandings
    const score = element('strong', '', average(team))
    score.append(element('small', '', ' avg'))
    item.append(teamLabel(team), score)
    strip.append(item)
  }
  colorTeam(promptCard, round.current.index)
  centerActiveTeam()
}

function centerActiveTeam() {
  const strip = $('#teamScores')
  if (!strip.clientWidth) return
  // Fit whole scores so a partly visible number can't be misread.
  const style = getComputedStyle(strip)
  const gap = parseFloat(style.columnGap)
  const available = strip.clientWidth + gap
  const visible = Math.max(1, Math.floor(available / (parseFloat(style.getPropertyValue('--min-score')) + gap)))
  const stride = strip.childElementCount <= visible ? Math.min(175 + gap, available / strip.childElementCount) : available / visible
  strip.style.setProperty('--score-width', (stride - gap) + 'px')
  if (!ended) strip.scrollLeft = Math.max(0, round.current.index - Math.floor(visible / 2)) * stride
}

function showTurnResult() {
  skipButton.disabled = false
  setAction(round.last ? 'Results' : 'Next', round.last ? 'See final scores' : 'Next turn')
  $('#turnHint').textContent = round.last ? 'All turns complete' :
    'Up next · ' + round.teams[round.turns[round.turn + 1].team].name
}

function matchTitle() {
  if (round.answers.length < round.total) return 'Match ended'
  const [first, second] = round.standings()
  return first.average === second.average ? 'Tie for first!' : first.name + ' wins!'
}

function showStandings() {
  $('#boardStatus').textContent = (round.shared ? 'Shared · ' : '') + quiz.label + ' · ' + round.answers.length + ' of ' + round.total + ' turns played'
  $('#shareTeams').hidden = !ended
  $('#boardTitle').textContent = ended ? matchTitle() : 'Standings'
  const ranking = $('#ranking')
  $('#teamRegions').hidden = !ended
  if (ended) {
    const perfect = showRegions($('#teamRegions'), round.turns.map(t => t.country), round.answers, 'All teams')
    map.perfect = new Set(perfect.map(group => group.name))
  }
  ranking.replaceChildren()
  for (const team of round.standings()) {
    const row = element('details', 'rank-row')
    colorTeam(row, team.index)
    const summary = element('summary', '')
    summary.append(teamLabel(team), element('span', '', team.hits + ' / ' + team.played),
      element('strong', 'gold', average(team)))
    row.append(summary)
    const info = pointsFormat.format(team.points) + ' pts · ' + team.played + ' of ' + team.count + ' played'
    row.append(element('div', 'team-info', info))
    if (ended) {
      const breakdown = element('div', 'team-breakdown')
      const countries = round.turns.filter(t => t.team === team.index).map(t => t.country)
      showRegions(breakdown, countries, round.answers.filter(a => a.team === team.index))
      row.append(breakdown)
    }
    for (const answer of round.answers) {
      if (answer.team !== team.index) continue
      const line = element('div', 'answer-row')
      const label = answerLabel(answer.country, quiz.capital)
      const place = element('span', '', label.name)
      appendMandarin(place, label.chinese)
      if (answer.bonus != null) {
        line.classList.add('capital-answer')
        place.append(element('small', '', answer.country.capital + ' · +' + answer.bonus + ' bonus'))
      }
      line.append(place, element('span', '', distanceLabel(answer)),
        element('b', answer.correct ? 'green' : '', '+' + pointsFormat.format(answer.points)))
      row.append(line)
    }
    ranking.append(row)
  }
  $('#resume').hidden = ended
  $('#matchActions').hidden = !ended
  openDialog($('#standings'))
}

function finishMatch() {
  renderTeams()
  $('#turnHint').hidden = true
  $('#instruction').textContent = 'Team match'
  const title = matchTitle()
  $('#country').className = title.length > 13 ? 'long' : ''
  $('#country').textContent = title
  setAction('New match', 'Set up a team match', false)
  showStandings()
}
