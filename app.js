const $ = selector => document.querySelector(selector)
for (const board of [world, ...Object.values(regionalMaps)]) {
  for (const country of board.countries) {
    country.capital ??= capitals[country.id]
    country.capitalLocation = capitalLocations[country.id]
  }
}

const boards = {
  world: {name: 'World', question: 'Which country?', singular: 'country', plural: 'countries', example: ['Ottawa','Canada']},
  china: {name: 'China', question: 'Which province or region?', singular: 'province', plural: 'provinces', example: ['Chengdu','Sichuan']},
  brazil: {name: 'Brazil', question: 'Which state or district?', singular: 'state', plural: 'states', example: ['Salvador','Bahia']},
  canada: {name: 'Canada', question: 'Which province or territory?', singular: 'province', plural: 'provinces', example: ['Toronto','Ontario']},
  australia: {name: 'Australia', question: 'Which state or territory?', singular: 'state', plural: 'states', example: ['Brisbane','Queensland']}
}

function quizFor(id, filter) {
  if (id.startsWith('trivia')) return triviaQuiz(id)
  if (id === 'features') return featureQuiz(filter)
  if (id.startsWith('type-')) {
    const mode = quizFor(id.slice(5))
    return {...mode,id,typing:true,label:mode.name+' · Type '+(mode.capital ? 'capitals' : 'place names')}
  }
  const key = id === 'capitals' ? 'world' : id.split('-')[0]
  const board = boards[key]
  const data = key === 'world' ? world : regionalMaps[key]
  const capital = id.endsWith('capitals')
  const label = board.name + ' · ' + (capital ? 'Capital clues' : 'Place names')
  return {...board, id, key, capital, data, countries: data.countries, label}
}

let quiz = quizFor('world')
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

function initMapPicker() {
  initFeatureFilters()
  const dialog = $('#mapPicker')
  const form = $('#mapForm')
  const {board, clue} = form.elements
  const areaButtons = [...form.querySelectorAll('#whereAreas button')]
  const mix = $('#mixAreas')
  const areas = () => areaButtons.filter(b => b.value !== 'world' && b.getAttribute('aria-pressed') === 'true').map(b => b.value)
  function selectAreas(selected) {
    for (const button of areaButtons) {
      button.setAttribute('aria-pressed',button.value === 'world' ? !selected.length : selected.includes(button.value))
    }
  }
  mix.onchange = () => {
    if (!mix.checked) selectAreas(areas().slice(0,1))
  }
  function selectBoardArea(key) {
    mix.checked = false
    selectAreas(sceneAreas.includes(key) ? [key] : [])
  }
  for (const button of areaButtons) {
    button.onclick = () => {
      const selected = areas()
      const key = button.value
      if (!mix.checked || key === 'world') selectBoardArea(key)
      else selectAreas(selected.includes(key) ? selected.filter(a => a !== key) : [...selected,key])
      update()
    }
  }
  const choice = () => {
    if (board.value === 'trivia') {
      const {triviaMode, triviaCount} = form.elements
      const daily = triviaCount.value === 'daily'
      return triviaQuiz(triviaMode.value + (daily ? '-daily' : ''),+triviaCount.value)
    }
    if (board.value === 'where') {
      const {level,rounds,timer} = form.elements
      return panoramaQuiz(+level.value,+rounds.value,+timer.value,areas())
    }
    if (board.value === 'features') return featureQuiz(readFeatureFilter())
    const prefix = form.elements.direction.value === 'type' ? 'type-' : ''
    if (clue.value === 'name') return quizFor(prefix + board.value)
    return quizFor(prefix + (board.value === 'world' ? 'capitals' : board.value + '-capitals'))
  }
  function update() {
    const mode = choice()
    const example = $('#clueExample')
    $('#clueOptions').hidden = !!mode.trivia || !!mode.data.physical || !!mode.panorama
    $('#directionOptions').hidden = $('#clueOptions').hidden
    $('#clueLabel').textContent = mode.typing ? 'Answer' : 'Clue'
    $('#triviaOptions').hidden = !mode.trivia
    $('#whereOptions').hidden = !mode.panorama
    $('#featureOptions').hidden = !mode.data.physical
    $('#playSolo').disabled = !mode.countries.length
    $('#playTeams').disabled = mode.countries.length < 2
    if (mode.trivia) {
      updateLearningLinks()
      $('#playTeams').disabled = !!mode.daily
      example.textContent = (mode.choose ? 'Pick the true fact about the highlighted country.' : 'Read a fact and find its country on the globe.') +
        (mode.daily ? ' Daily solo · 5 new and 5 reviews when available. Resumes today’s game.' : ' Three facts per place. Teams choose their own counts.')
      return
    }
    if (mode.panorama) {
      for (const option of form.elements.rounds) option.disabled = +option.value > mode.countries.length
      form.elements.rounds.value = mode.count
      const scope = mode.areas.length === 1 ? boards[mode.areas[0]].name + ' only' :
        mode.areas.length ? mode.areas.length + ' countries on the globe' : 'World'
      example.textContent = scope + ' · ' + mode.countries.length + ' scenes. Aim within 25 km for 1,000 points.'
      return
    }
    if (mode.data.physical) {
      const n = mode.countries.length
      example.textContent = n ? n + (n === 1 ? ' feature · Solo only.' : ' features.') +
        ' Guess on land or water. See a picture and a short fact after each guess.' : 'Choose a category or change the difficulty to include more features.'
      return
    }
    const [city, place] = mode.example
    $('#nameOption').textContent = mode.singular[0].toUpperCase() + mode.singular.slice(1) + ' name'
    if (mode.typing) {
      example.textContent = 'If '+place+' is highlighted, type “'+(mode.capital ? city : place)+'”. Accents are optional and small typos count.'
    } else if (mode.id === 'world') {
      example.textContent = 'Find the country for 900 points. Aim near its capital for up to 100 more.'
    } else if (mode.capital) {
      example.textContent = 'See “' + city + '” and click anywhere in ' + place + '.' + (mode.key === 'world' ? ' Flags are hidden.' : '')
    } else {
      example.textContent = 'Find ' + place + ' on the map when its name appears. Borders appear as you play.'
    }
  }
  let previewsReady = false
  $('#chooseMap').onclick = () => {
    board.value = quiz.key
    $('#triviaPreview').src = triviaPhotoURL(triviaFacts.JO0.photo)
    if (quiz.trivia) {
      form.elements.triviaMode.value = quiz.choose ? 'trivia-fact' : 'trivia'
      form.elements.triviaCount.value = quiz.daily ? 'daily' : quiz.count
    }
    form.elements.direction.value = quiz.typing ? 'type' : 'click'
    if (quiz.panorama) {
      mix.checked = quiz.areas.length > 1
      selectAreas(quiz.areas)
      form.elements.level.value = quiz.difficulty
      form.elements.rounds.value = quiz.count
      form.elements.timer.value = quiz.timer
    } else selectBoardArea(quiz.key)
    setFeatureFilter(quiz.filter)
    $('#featuresPreview').src = photoURL(features.find(c => c.name === 'Denali'))
    clue.value = quiz.capital ? 'capital' : 'name'
    $('#replaceGame').hidden = ended || !started
    update()
    openDialog(dialog)
    if (previewsReady) return
    for (const key of Object.keys(boards)) {
      const canvas = $('#' + key + 'Preview')
      const {data} = quizFor(key)
      const preview = new Globe(canvas, data)
      preview.w = canvas.width
      preview.h = canvas.height
      preview.origin = [preview.w / 2, preview.h / 2]
      preview.base = data.home ? Math.min(preview.w * data.fit[0], preview.h * data.fit[1]) : preview.h * .46
      preview.zoom = 1
      preview.center = data.home || [13, 18]
      preview.orient()
      preview.paint(true)
    }
    previewsReady = true
  }
  form.onchange = e => {
    if (e.target.name === 'board' && board.value !== 'where') selectBoardArea(board.value)
    update()
  }
  form.onsubmit = e => {
    e.preventDefault()
    const mode = choice()
    begin(mode.panorama ? new PanoramaMatch(mode) : new Round(mode.countries), undefined, mode)
  }
  $('#playTeams').onclick = () => openTeamSetup(choice())
}

// Store accumulated play time separately so dialogs and hidden tabs pause it.
let elapsed = 0
let runningSince = null
let started = false

function seconds() {
  const current = runningSince === null ? 0 : performance.now() - runningSince
  return Math.floor((elapsed + current) / 1000)
}

function syncClock() {
  if (quiz.panorama) return syncPanoramaClock()
  const shouldRun = started && !ended && round instanceof Round && round.target && !round.typedAnswer && !round.triviaAnswer && $('#featureCard').hidden &&
    !document.hidden && !$('dialog[open]')
  if (shouldRun && runningSince === null) runningSince = performance.now()
  if (!shouldRun && runningSince !== null) {
    elapsed += performance.now() - runningSince
    runningSince = null
  }
  $('#time').textContent = formatTime(seconds())
}

setInterval(() => {
  if (quiz.panorama) return syncPanoramaClock()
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
  if (quiz.trivia && !answer.correct && !Number.isFinite(answer.km) && !quiz.choose) return 'Revealed'
  if (quiz.typing || quiz.choose) return answer.correct ? 'Correct' : 'Missed'
  if (answer.bonus != null) return pointsFormat.format(answer.km) + ' km'
  if (answer.correct) return 'Direct hit'
  return (answer.km < 1 ? '<1' : pointsFormat.format(Math.round(answer.km))) + ' km away'
}

function showPoints(answer) {
  if (answer.bonus != null) {
    const city = distanceLabel(answer) + ' from ' + answer.country.capital
    const total = element('strong', 'green', pointsFormat.format(answer.points) + ' pts')
    const bonus = element('strong', 'gold', '+' + answer.bonus + ' bonus')
    $('#turnPoints').replaceChildren(element('div', 'capital-distance', city), COUNTRY_POINTS + ' ', bonus, ' = ', total)
    $('#turnPoints').hidden = false
    return
  }
  const value = element('strong', answer.correct ? 'green' : 'gold', '+' + pointsFormat.format(answer.points) + ' pts')
  const detail = answer.correct ? HIT_BONUS + ' bonus included' : distanceLabel(answer)
  $('#turnPoints').replaceChildren(value, ' · ' + detail)
  $('#turnPoints').hidden = false
}

const regionViews = {
  North: [[-60, -4], 1.55], Northeast: [[-42, -9], 2.1], 'Central-West': [[-54, -14], 2.15],
  Southeast: [[-45, -19], 2.6], South: [[-52, -28], 3.1],
  'Western Canada': [[-112, 54], 1.5], 'Central Canada': [[-80, 52], 1.7],
  'Atlantic Canada': [[-61, 51], 2.35], 'Northern Canada': [[-102, 70], 1.54],
  'West & Central': [[125, -24], 1.42], 'Eastern Australia': [[146, -27], 1.08],
  'North China': [[111, 42], 1.7], 'Northeast China': [[126, 46], 2.6],
  'East China': [[118, 29], 2], 'Central China': [[112, 30], 2.9],
  'South China': [[111, 22], 2.8], 'Southwest China': [[94, 30], 1.7],
  'Northwest China': [[92, 39], 1.65],
  Africa: [[18, 3], 1], Asia: [[90, 28], 1], Europe: [[17, 52], 1.45], Americas: [[-87, 12], 1],
  'North Africa': [[10, 25], 1.6], 'West Africa': [[-4, 12], 2.25],
  'Central Africa': [[19, 1], 2.15], 'East Africa': [[43, -7], 1.7], 'Southern Africa': [[23, -25], 3.4],
  'West Asia': [[44, 28], 2.25], 'Central Asia': [[67, 44], 2.5], 'East Asia': [[110, 37], 1.6],
  'South Asia': [[77, 19], 2.25], 'Southeast Asia': [[115, 7], 1.85],
  'Northern Europe': [[6, 60], 3.1], 'Eastern Europe': [[28, 52], 2.9],
  'Southern Europe': [[9, 41], 3.5], 'Western Europe': [[6, 48], 5.1],
  'North America': [[-103, 47], 1], 'Central America': [[-85, 13], 5.8],
  Caribbean: [[-73, 17], 4], Oceania: [[155, -22], 1], 'South America': [[-60, -19], 1.15]
}

function checkPerfect(country) {
  const group = regionStats(quiz.countries, round.answers).find(g => g.name === country.region)
  if (!group.perfect) return
  map.perfect.add(group.name)
  const award = $('#award')
  award.textContent = (quiz.data.physical ? '★  Perfect category!  ·  ' : '★  Perfect region!  ·  ') + group.name + '  ' + group.found + ' / ' + group.size
  award.hidden = false
  clearTimeout(awardTimer)
  awardTimer = setTimeout(() => { award.hidden = true }, 3000)
}

function showRegions(container, selected, answers, label = 'Regions') {
  if (quiz.data.physical && label === 'Regions') label = 'Categories'
  const groups = regionStats(round.legacyCountries || quiz.countries, answers, selected)
  const perfect = groups.filter(g => g.perfect)
  const heading = element('div', 'region-heading', label)
  if (perfect.length) heading.append(element('span', 'perfect-count', '★ ' + perfect.length + ' perfect'))
  const columns = element('div', 'region-grid label')
  for (const text of [quiz.data.physical ? 'Category' : 'Region', 'Found', 'Points', 'Accuracy']) columns.append(element('span', '', text))
  container.replaceChildren(heading, columns)
  function regionRow(group, children) {
    const row = element('button', 'region-grid region-row')
    if (group.perfect) row.classList.add('perfect')
    row.title = 'View ' + group.name + ' on the globe'
    const answered = quiz.data.physical && answers.filter(a => a.country.region === group.name)
    if (quiz.data.physical) {
      row.title = 'Explore ' + group.name + ' on the globe'
      row.disabled = !answered.length
    }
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
      if (quiz.data.physical) {
        const target = answered.shift()
        answered.push(target)
        map.flyTo(target.country.focus, featureZoom(target.country))
        return
      }
      map.flyTo(...regionViews[group.name])
    }
    return row
  }
  const remaining = new Map(groups.map(g => [g.name, g]))
  for (const continent of ['Africa', 'Asia', 'Europe', 'Americas']) {
    const children = continent === 'Americas'
      ? ['North America', 'Central America', 'Caribbean', 'South America'].map(name => remaining.get(name)).filter(Boolean)
      : groups.filter(g => g.name.endsWith(' ' + continent))
    if (!children.length) continue
    for (const child of children) remaining.delete(child.name)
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
  for (const group of remaining.values()) container.append(regionRow(group))
  return perfect
}

function answerLabel(country, capital) {
  const pair = capital && country.capital !== country.name
  return {
    name: pair ? country.capital + ' → ' + country.name : country.name,
    chinese: pair && country.chinese ? country.capitalChinese + ' → ' + country.chinese : country.chinese
  }
}

function appendMandarin(node, text) {
  if (!text) return
  const reading = element('span', 'mandarin', text)
  reading.lang = 'zh-Hans'
  node.append(reading)
}

function next() {
  clearTimeout(feedbackTimer)
  feedbackTimer = null
  map.clearFeedback()
  promptCard.className = 'prompt'
  if (!round.target) return finish()
  $('#turnPoints').hidden = true
  if (quiz.trivia) return nextTrivia()
  if (quiz.typing) {
    typingClue()
    syncClock()
    return
  }
  const instruction = quiz.data.physical ? round.target.region + ' · ' + difficulties[round.target.difficulty] :
    round.capitalScoring ? 'Aim for the capital' : quiz.capital ? quiz.question :
    quiz.data.home ? 'Find on the map' : 'Find on the globe'
  if (round instanceof TeamMatch) {
    renderTeams()
    skipButton.disabled = !round.canSkip
    setAction('Skip', 'Move this clue to the end of this team’s list (S)')
    $('#instruction').textContent = round.current.name + ' · ' + (round.current.played + 1) + ' / ' + round.current.count
    $('#turnHint').textContent = 'Turn ' + (round.turn + 1) + ' of ' + round.total + ' · ' + instruction
  } else {
    skipButton.disabled = round.queue.length < 2
    $('#instruction').textContent = instruction
  }
  if (quiz.id === 'world') {
    $('#flag').src = flags[round.target.id]
    $('#flag').alt = 'Flag of ' + round.target.name
  }
  const text = quiz.capital ? round.target.capital : round.target.name
  if (quiz.data.physical) {
    $('#featurePhoto').src = photoURL(round.target)
    $('#featurePhoto').alt = ''
  }
  $('#country').textContent = text
  $('#mandarin').textContent = (quiz.capital ? round.target.capitalChinese : round.target.chinese) || ''
  $('#country').className = text.length > 13 ? 'long' : ''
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
  const mode = quiz.daily && !practice ? triviaQuiz(quiz.id.replace('-daily','')) : quiz
  begin(game,undefined,mode)
}

function begin(game, sharedTime, mode = quiz) {
  const leavingTrivia = quiz.trivia && !mode.trivia
  if (quiz.panorama) closePanorama()
  map.highlight = null
  map.drawOverlay = null
  const shared = sharedTime !== undefined
  if (!shared && mode.trivia) game = prepareTrivia(game,mode)
  quiz = mode
  $('#triviaCard').hidden = true
  $('#results [data-learning]').hidden = !mode.trivia || shared
  document.body.classList.toggle('trivia-mode',!!mode.trivia)
  game.quizId = mode.id
  game.filter = mode.filter
  if (!shared) game.capitalScoring = mode.id === 'world' && !game.sample
  if (!shared && (round || !['#teams','#preview'].includes(location.hash))) {
    const hash = quiz.id === 'world' ? '' : quiz.data.physical && quiz.filter !== allFeatures ?
      '#features-' + quiz.filter : '#' + quiz.id
    if (location.hash !== hash) history.replaceState(null, '', location.href.split('#')[0] + hash)
  }
  clearTimeout(feedbackTimer)
  feedbackTimer = null
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close()
  $('#mapName').textContent = quiz.name
  $('#featureCard').hidden = true
  $('#perfectLabel').textContent = quiz.data.physical ? 'Perfect category' : 'Perfect region'
  document.body.classList.toggle('feature-mode', !!quiz.data.physical)
  document.body.classList.toggle('where-mode', !!quiz.panorama)
  $('#typePrompt').hidden = !quiz.typing
  $('#tripStats').hidden = !quiz.panorama
  $('#teams').disabled = !!mode.daily || mode.countries.length < 2
  $('#capitalBadge').hidden = !quiz.capital
  $('#chooseMap').setAttribute('aria-label', 'Choose map and clues · ' + quiz.label)
  if (quiz.typing) $('#mapName').textContent += ' · Type'
  $('#map').setAttribute('aria-label', quiz.label + '. Click the matching area. Use plus and minus to zoom, arrow keys to move, or Home to reset the view.')
  if (quiz.typing || quiz.choose) $('#map').setAttribute('aria-label',quiz.label+'. The current area is highlighted in gold.')
  document.title = 'Borderless · ' + quiz.label
  map.clearFeedback()
  const board = resultMap(quiz.data, game)
  if (map.data !== board) {
    map.setData(board)
    map.resize()
  }
  $('#award').hidden = true
  map.perfect.clear()
  map.review = false
  map.hideInspection()
  ended = started = false
  runningSince = null
  elapsed = (sharedTime ?? game.daily?.time ?? 0) * 1000
  round = game
  round.shared = shared
  const teams = round instanceof TeamMatch
  document.body.classList.toggle('team-mode', teams)
  document.body.classList.toggle('regional-mode', !!quiz.data.home)
  $('.stats').hidden = teams || !!quiz.panorama
  $('#teamScores').hidden = !teams
  $('#turnHint').hidden = !teams
  $('#teams span').textContent = teams ? 'Scores' : 'Teams'
  map.answers = round.answers || []
  map.reset()
  endButton.querySelector('span').textContent = endButton.title = 'End game'
  $('#showFlags').closest('label').hidden = quiz.id !== 'world'
  $('#flag').hidden = quiz.id !== 'world' || !$('#showFlags').checked
  if (quiz.id !== 'world') {
    $('#flag').removeAttribute('src')
    $('#flag').alt = ''
  }
  setAction('Skip', 'Move this clue to the end (S)')
  if (quiz.panorama) return beginPanorama()
  syncClock()
  if (!teams) updateStats()
  if (shared) {
    finish()
    if (game.sample) map.flyTo([-78, 8], 1)
    return
  }
  next()
  if (leavingTrivia) map.resize()
}

function guess(point) {
  if (quiz.panorama) return placePin(point)
  if (quiz.typing || quiz.choose || round.triviaAnswer) return
  if (feedbackTimer || round.result || ended || !$('#featureCard').hidden || $('dialog[open]') || !map.canGuess(point)) return
  const country = round.target
  const hit = !quiz.data.physical && map.hit(country, point)
  const location = hit || map.projection.invert(point)
  const measurement = quiz.data.physical && measureFeature(country, location)
  const correct = measurement ? measurement.correct : !!hit
  const teams = round instanceof TeamMatch
  const nearest = measurement || (correct ? null : map.distanceTo(country, location))
  const km = correct && round.capitalScoring
    ? EARTH_RADIUS_KM * geo.geoDistance(location, country.capitalLocation) : nearest?.km
  started = true
  const answer = round.answer(correct, km)
  if (correct) checkPerfect(country)
  if (quiz.data.physical) showFeatureCard(answer)
  syncClock()
  updateStats()
  map.reveal(answer, location, nearest)
  chime(correct ? [523, 784] : [294, 220])
  if (quiz.data.physical) return
  if (quiz.trivia) return showTrivia(answer)
  showPoints(answer)
  if (quiz.capital && country.capital !== country.name) {
    const label = answerLabel(country, true)
    $('#country').textContent = label.name
    $('#mandarin').textContent = label.chinese || ''
    $('#country').className = 'long'
  }
  promptCard.classList.add(correct ? 'correct' : 'wrong')
  if (teams) showTurnResult()
  else {
    $('#instruction').textContent = correct ? 'Direct hit!' : 'Missed'
    skipButton.disabled = true
    const delay = round.capitalScoring ? 1600 : quiz.capital ? 1500 : 800
    feedbackTimer = setTimeout(next, correct ? delay : 2100)
  }
}

function skip() {
  if (quiz.trivia || skipButton.disabled || round.result || !$('#featureCard').hidden) return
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
  if (quiz.panorama) return finishPanorama()
  map.highlight = null
  map.drawOverlay = null
  $('#triviaCard').hidden = true
  if (quiz.trivia) updateLearningLinks()
  $('#typePrompt').hidden = true
  $('#featureCard').hidden = true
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
  $('#mandarin').textContent = ''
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
  $('#foundLabel').textContent = quiz.plural + ' found'
  $('#finalPoints').textContent = $('#points').textContent + ' / ' + $('#maxPoints').textContent
  $('#finalAccuracy').textContent = $('#accuracy').textContent
  $('#capitalSummary').hidden = !round.capitalScoring || !round.found
  if (!$('#capitalSummary').hidden) {
    const bonus = round.answers.reduce((sum, a) => sum + (a.bonus ?? 0), 0)
    const close = round.answers.filter(a => a.points === MAX_POINTS).length
    $('#capitalSummary').textContent = '★ ' + pointsFormat.format(bonus) + ' capital bonus pts · ' + close + ' within ' + CAPITAL_RADIUS + ' km'
  }
  $('#detail').textContent = (quiz.typing || quiz.trivia ? quiz.label+' · ' : quiz.capital ? 'Capital clues · ' : '') + missed.length + ' missed · ' +
    (remaining ? remaining + ' unplayed · ' : '') + duration
  $('#best').hidden = true
  $('#best').open = false
  if (!remaining && !round.practice && !round.shared && !round.sample) {
    try {
      const key = quiz.data.physical ? 'features-' + quiz.filter : quiz.id === 'world' ? round.total :
        quiz.key === 'world' || quiz.trivia ? quiz.id + '-' + round.total : quiz.id
      const found = saveBest('borderless.best.' + key, round.found, seconds())
      const pointsKey = round.capitalScoring ? 'world-capital-bonus-' + round.total : key
      const points = saveBest('borderless.best.points.' + pointsKey, round.points, seconds())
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
  setAction('New game', 'Play all ' + quiz.plural, false)
  const perfect = showRegions($('#regionResults'), round.countries, round.answers)
  map.perfect = new Set(perfect.map(group => group.name))
  $('#results').show()
  // Switching directly between results can close and reopen this panel
  // within one frame. ResizeObserver then sees no change in canvas size.
  if (map.w !== map.canvas.clientWidth || map.h !== map.canvas.clientHeight) map.resize()
  if (quiz.data.physical && round.answers.length) map.flyTo(round.answers[0].country.focus, 1.3)
  else if (perfect.length && !quiz.data.home) map.flyTo(...regionViews[perfect[0].name])
}

$('#featureNext').onclick = advanceFeature
$('#enlargePhoto').onclick = () => {
  $('#photoTitle').textContent = $('#fullPhoto').alt = $('#featureTitle').textContent
  $('#fullPhoto').src = $('#featurePhoto').src
  openDialog($('#photoViewer'))
}
skipButton.onclick = () => {
  if (ended) return round instanceof TeamMatch ? openTeamSetup() : start(quiz.countries)
  if (!round.result) return skip()
  if (round.last) return finish()
  round.advance()
  map.reset()
  next()
}
$('#restart').onclick = () => start(quiz.countries)
$('#finish').onclick = finish
$('#settings').onclick = () => openDialog($('#preferences'))
$('#help').onclick = () => openDialog($('#how'))
endButton.onclick = () => {
  if (quiz.panorama) {
    if (ended || round.history.length === round.total) return finishPanorama()
    $('#remaining').textContent = 'End this game? Only completed rounds will be scored.'
    return openDialog($('#confirm'))
  }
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
    + ' ' + quiz.plural + '. Unplayed places won’t count as misses.'
  openDialog($('#confirm'))
}
for (const input of document.querySelectorAll('#preferences input')) {
  const key = 'borderless.' + input.id
  try {
    input.checked = localStorage.getItem(key) !== 'false'
  } catch { /* Use the defaults when storage is unavailable. */ }
  input.onchange = () => {
    if (input.id === 'showFlags') $('#flag').hidden = ended || quiz.id !== 'world' || !input.checked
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
  if (quiz.trivia && !e.target.closest('a,button')) {
    if (e.key === 'Enter') advanceTrivia()
    if (/^[1-4]$/.test(e.key) && !round.triviaAnswer) $('#triviaChoices').children[+e.key-1]?.click()
  }
  if (e.key === 'Enter' && !$('#featureCard').hidden && !e.target.closest('a,button')) advanceFeature()
  if (e.key.toLowerCase() === 's' && !quiz.panorama && !quiz.typing) skip()
})
// A shareable example of a scored globe. Practice rounds cannot set records.
function previewResults() {
  const misses = {
    ES: 405, HU: 319, UA: 140, FI: 807, AL: 54, BG: 600, KZ: 270, TH: 990,
    IR: 820, JP: 332, NP: 201, SY: 59, KH: 620, AM: 192, MY: 84, PH: 87, MX: 230,
    CU: 408, BD: 746, GD: 62, BS: 1150, NZ: 601, TV: 2800, FJ: 460, SB: 900
  }
  const sample = new Round(world.countries)
  sample.sample = true
  begin(sample, undefined, quizFor('world'))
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
  if (hash === '#where' || hash.startsWith('#where-')) {
    const areas = hash.split('-').slice(1)
    const mode = panoramaQuiz(0,5,0,validSceneAreas(areas) ? areas : [])
    return begin(new PanoramaMatch(mode),undefined,mode)
  }
  if (hash.startsWith('#p1.')) {
    let game
    try { game = decodePanorama(hash) }
    catch {
      begin(new Round(world.countries),undefined,quizFor('world'))
      return openDialog($('#badResult'))
    }
    return begin(game,0,game.mode)
  }
  if (hash === '#preview') return previewResults()
  if (/^#features-\d{1,4}$/.test(hash)) {
    const filter = Number(hash.slice(10))
    const mode = featureQuiz(filter)
    if (mode.countries.length) return begin(new Round(mode.countries), undefined, mode)
  }
  if (!resultPrefix.test(hash)) {
    const mode = quizFor(validQuizId(hash.slice(1)) ? hash.slice(1) : 'world')
    return begin(new Round(mode.countries), undefined, mode)
  }
  document.body.inert = true
  let shared
  try {
    shared = await decodeResult(hash, world.countries, regionalMaps)
  } catch {
    begin(new Round(world.countries), undefined, quizFor('world'))
    openDialog($('#badResult'))
    return
  } finally {
    document.body.inert = false
  }
  const mode = quizFor(shared.game.quizId || 'world', shared.game.filter)
  if (shared.game instanceof TeamMatch) {
    $('#teamCount').value = shared.game.teams.length
    configureRoster(mode)
    for (const {index, name, count} of shared.game.teams) {
      const row = $('#roster').children[index]
      row.querySelector('.team-name').value = name
      row.querySelector('.quota').value = count
    }
    document.querySelector('[name="turnOrder"][value="' + shared.game.turnOrder + '"]').checked = true
  }
  begin(shared.game, shared.time, mode)
}

if (matchMedia('(pointer: coarse)').matches) $('#zoomTip').textContent = 'Pinch to zoom'
initPanorama()
initTyping()
initTrivia()
loadGame()
initTeams()
initSharing()
initMapPicker()
window.addEventListener('hashchange', () => {
  if (location.hash === '#where' || location.hash.startsWith('#where-') || location.hash.startsWith('#p1.') || (quiz.panorama && !location.hash)) return loadGame()
  if (resultPrefix.test(location.hash) || location.hash.startsWith('#features-') || validQuizId(location.hash.slice(1))) loadGame()
})
