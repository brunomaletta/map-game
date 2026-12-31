// Each place has three stable question numbers shared by both directions.
function triviaQuiz(id, count = 10) {
  const choose = id.startsWith('trivia-fact')
  const daily = id.endsWith('-daily')
  const label = (daily ? 'Daily · ' : 'Trivia · ') + (choose ? 'Guess the fact' : 'Guess the country')
  return {id, key:'trivia', name:daily ? 'Daily trivia' : 'Trivia', label, choose, daily, trivia:true,
    count: daily ? 10 : count, data:world, countries:world.countries, singular:'country', plural:'countries'}
}

function shuffled(items, random = Math.random) {
  const list = [...items]
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[list[i], list[j]] = [list[j], list[i]]
  }
  return list
}

function triviaProgress(country, history) {
  const seen = [0,1,2].map(i => history[country.id + i]).filter(Boolean)
  const right = seen.filter(item => item.correct).length
  const stage = !seen.length ? 0 : !right ? 1 : right === 3 ? 3 : 2
  return {stage, right, seen:seen.length}
}

// Leave one slot per country. Learn one fact everywhere before moving on
// to second facts, with a separate stream for missed and older questions.
function triviaDeal(countries, history, count, daily, random = Math.random) {
  const fresh = [], reviews = []
  for (const country of shuffled(countries,random)) {
    const progress = triviaProgress(country,history)
    const indices = shuffled([0,1,2],random)
    const record = i => history[country.id+i]
    const index = indices.find(i => !record(i))
    if (index !== undefined) fresh.push({country,index,seen:progress.seen})
    for (const i of indices) {
      const item = record(i)
      if (item) reviews.push({country,index:i,...item})
    }
  }
  fresh.sort((a,b) => a.seen-b.seen)
  reviews.sort((a,b) => Number(a.correct)-Number(b.correct) || a.last-b.last)
  const picks = new Map()
  function take(list,limit) {
    for (const card of list) {
      if (picks.size >= limit) break
      if (!picks.has(card.country.id)) picks.set(card.country.id,card)
    }
  }
  // Preserve enough countries for new facts when reviews overlap them.
  const unseen = fresh.filter(c => !c.seen)
  const quota = daily ? 5 : Math.min(Math.floor(count/4),reviews.filter(c => !c.correct).length)
  take(unseen,count-quota)
  take(reviews,picks.size+Math.min(quota,count-picks.size))
  take(fresh,count)
  take(reviews,count)
  return shuffled(picks.values(),random)
}

function triviaOptions(country, index, countries, assigned = {}, random = Math.random) {
  // One regional alternative makes geography useful without giving away
  // another team's question in the same match.
  const pool = shuffled(countries.filter(c => c.id !== country.id),random)
  const near = pool.find(c => c.region === country.region)
  const others = near ? [near,...pool.filter(c => c !== near).slice(0,2)] : pool.slice(0,3)
  const choices = others.map(country => ({
    country, index:shuffled([0,1,2],random).find(i => i !== assigned[country.id])
  }))
  return shuffled([{country,index},...choices],random)
}

const triviaStorageKey = 'borderless.trivia.1'
let triviaSaved = true
function readTrivia() {
  try {
    const data = JSON.parse(localStorage.getItem(triviaStorageKey))
    if (data?.history && typeof data.history === 'object' && data.daily) return data
  } catch { triviaSaved = false }
  return {history:{}, daily:{}}
}

let journal = readTrivia()
function saveTrivia() {
  try {
    localStorage.setItem(triviaStorageKey,JSON.stringify(journal))
    triviaSaved = true
  } catch { triviaSaved = false }
}

function prepareTrivia(game, mode) {
  if (game instanceof TeamMatch) {
    game.facts = Object.fromEntries(game.turns.map(t => [t.country.id,Math.floor(Math.random()*3)]))
    return game
  }
  if (game.practice) {
    game.facts = round.facts
    return game
  }
  const day = new Date().toDateString()
  const saved = journal.daily[mode.id]
  const byId = new Map(mode.countries.map(c => [c.id,c]))
  const resume = mode.daily && saved?.day === day && Array.isArray(saved.deck) && saved.deck.length === 10 &&
    Array.isArray(saved.answers) && saved.answers.length <= 10 &&
    saved.deck.every(([id,i]) => byId.has(id) && [0,1,2].includes(i))
  const deck = resume ? saved.deck.map(([id,index]) => ({country:byId.get(id), index})) :
    triviaDeal(mode.countries,journal.history,mode.count,mode.daily)
  const match = new Round(deck.map(c => c.country))
  match.queue = [...match.countries]
  match.facts = Object.fromEntries(deck.map(c => [c.country.id,c.index]))
  if (mode.daily) {
    match.daily = resume ? saved : {day,deck:Object.entries(match.facts),answers:[],time:0}
    journal.daily[mode.id] = match.daily
    for (const [correct,km] of match.daily.answers) match.answer(correct,km ?? undefined)
    saveTrivia()
  }
  return match
}

function triviaPhotoURL(photo) {
  return 'assets/trivia/' + photo
}

function triviaLink(article, photo = false) {
  const domain = photo ? 'commons.wikimedia.org' : 'en.wikipedia.org'
  return 'https://' + domain + '/wiki/' + encodeURIComponent(article.replaceAll(' ','_'))
}

function triviaCard(country) {
  return triviaFacts[country.id + round.facts[country.id]]
}

function updateLearningLinks() {
  const total = world.countries.filter(c => triviaProgress(c,journal.history).right).length
  for (const button of document.querySelectorAll('[data-learning]')) {
    button.textContent = 'Learning globe · ' + total + '/' + world.countries.length
  }
}

function nextTrivia() {
  const country = round.target
  started = true
  const teams = round instanceof TeamMatch
  if (teams) renderTeams()
  round.triviaAnswer = null
  $('#triviaCard').scrollTop = 0
  $('#triviaCard').hidden = $('#triviaQuestion').hidden = false
  $('#triviaReveal').hidden = true
  $('#triviaStep').textContent = (teams ? round.current.name+' · ' : quiz.daily ? 'Daily · ' : '') +
    (quiz.choose ? 'Guess the fact' : 'Find on the globe') + ' · ' + (round.answers.length+1) + '/' + round.total
  $('#triviaCard [data-learning]').hidden = teams
  $('#triviaClue').textContent = quiz.choose ? 'Which fact describes ' + country.name + '?' : triviaCard(country).clue
  $('#triviaPass').hidden = quiz.choose
  const choices = $('#triviaChoices')
  choices.replaceChildren()
  if (quiz.choose) {
    map.highlight = country
    map.drawOverlay = highlightArea
    const options = triviaOptions(country,round.facts[country.id],quiz.countries,round.facts)
    options.forEach(({country:option,index},i) => {
      const btn = element('button','')
      btn.append(element('b','', 'ABCD'[i]),triviaFacts[option.id+index].clue)
      btn.onclick = () => answerTrivia(option)
      choices.append(btn)
    })
    map.flyTo(...typingView(country,quiz,map))
  }
  updateLearningLinks()
  syncClock()
}

function answerTrivia(choice) {
  if (round.triviaAnswer || ended || !quiz.trivia || $('dialog[open]')) return
  const correct = choice === round.target
  const answer = round.answer(correct)
  started = true
  map.highlight = map.drawOverlay = null
  if (correct) checkPerfect(answer.country)
  map.flyTo(...typingView(answer.country,quiz,map))
  chime(correct ? [523,784] : [294,220])
  updateStats()
  showTrivia(answer,choice)
}

function showTrivia(answer, choice) {
  const {country,correct,points} = answer
  const teams = round instanceof TeamMatch
  const card = triviaCard(country)
  round.triviaAnswer = answer
  syncClock()
  if (!teams) {
    journal.history[country.id+round.facts[country.id]] = {correct,last:Date.now()}
    if (round.daily) {
      round.daily.answers.push([correct,Number.isFinite(answer.km) ? answer.km : null])
      round.daily.time = seconds()
    }
    saveTrivia()
    updateLearningLinks()
  }
  $('#triviaCard').scrollTop = 0
  $('#triviaReveal').hidden = false
  $('#triviaQuestion').hidden = true
  const outcome = $('#triviaOutcome')
  outcome.className = correct ? 'green' : 'red'
  outcome.textContent = (correct ? 'Correct!' : !Number.isFinite(answer.km) && !choice ? 'Revealed' :
    quiz.choose ? 'Missed' : distanceLabel(answer)) + ' · +' + pointsFormat.format(points) + ' pts'
  $('#triviaPlace').textContent = country.name
  $('#triviaPhoto').src = triviaPhotoURL(card.photo)
  $('#triviaPhoto').alt = triviaImageTitle(card)
  $('#triviaText').textContent = card.clue + ' ' + card.detail
  $('#triviaCorrection').textContent = choice && !correct ? 'Your choice describes ' + choice.name + '.' : ''
  $('#triviaSource').href = card.source || triviaLink(card.article)
  $('#triviaNext').textContent = round.answers.length === round.total ? 'Results' : 'Next →'
}

function advanceTrivia() {
  if (!round.triviaAnswer || ended || !quiz.trivia) return
  if (round.answers.length === round.total) return finish()
  if (round instanceof TeamMatch) round.advance()
  if (!quiz.choose) map.reset()
  next()
}

function triviaImageTitle(card) {
  return card.file.slice(5).replace(/\.[^.]+$/, '')
}

function showTriviaImage() {
  const card = triviaCard(round.triviaAnswer.country)
  $('#photoTitle').textContent = card.article
  $('#fullPhoto').alt = triviaImageTitle(card)
  $('#fullPhoto').src = triviaPhotoURL(card.photo)
  const photo = element('a','',triviaImageTitle(card)+' · Wikimedia Commons')
  photo.href = triviaLink(card.file,true)
  const license = element(card.url ? 'a' : 'span','',card.license)
  if (card.url) license.href = card.url
  for (const a of [photo,license]) {
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
  }
  $('#photoCredit').replaceChildren(card.author + ' · ',license,' · ',photo)
  openDialog($('#photoViewer'))
}

function initTrivia() {
  $('#triviaPass').onclick = () => answerTrivia()
  $('#triviaNext').onclick = advanceTrivia
  $('#expandTrivia').onclick = $('#triviaCredits').onclick = showTriviaImage
  const canvas = $('#learningMap')
  let globe, drag
  function paint() {
    globe.orient()
    globe.ctx.clearRect(0,0,globe.w,globe.h)
    globe.paint(true)
  }
  function rotate(x,y) {
    globe.center = [wrap(globe.center[0]+x),clamp(globe.center[1]+y,-88,88)]
    paint()
  }
  canvas.onpointerdown = e => {
    canvas.setPointerCapture(e.pointerId)
    drag = [e.clientX,e.clientY]
  }
  canvas.onlostpointercapture = () => { drag = null }
  canvas.onpointermove = e => {
    if (!drag) return
    const scale = 160/canvas.clientWidth
    rotate((drag[0]-e.clientX)*scale,(e.clientY-drag[1])*scale)
    drag = [e.clientX,e.clientY]
  }
  canvas.onkeydown = e => {
    const delta = {ArrowLeft:[-25,0], ArrowRight:[25,0], ArrowUp:[0,20], ArrowDown:[0,-20]}[e.key]
    if (delta) { e.preventDefault(); rotate(...delta) }
  }
  function learningGlobe() {
    if (!globe) {
      globe = new Globe(canvas,world)
      Object.assign(globe,{w:canvas.width,h:canvas.height,origin:[340,300],base:290,zoom:1})
    }
    const colors = ['#fff1cf','#ff974f','#52d5a1','#ffce58']
    const counts = [0,0,0,0]
    const notebook = $('#notebook')
    notebook.replaceChildren()
    globe.answers = []
    let right = 0
    for (const country of [...world.countries].sort((a,b) => a.name.localeCompare(b.name))) {
      const progress = triviaProgress(country,journal.history)
      counts[progress.stage]++
      if (!progress.seen) continue
      right += progress.right
      globe.answers.push({country,color:colors[progress.stage]})
      const entry = element('details','')
      entry.append(element('summary','',country.name + ' · ' + progress.right + '/3'))
      for (let i=0;i<3;i++) {
        const key = country.id+i
        const record = journal.history[key]
        if (!record) continue
        const card = triviaFacts[key]
        const link = element('a',record.correct ? 'green':'gold',record.correct ? '✓ Read more ↗':'Review ↗')
        link.href = card.source || triviaLink(card.article)
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        const fact = element('p','',card.clue+' '+card.detail+' ')
        fact.append(link)
        entry.append(fact)
      }
      notebook.append(entry)
    }
    notebook.parentElement.hidden = !globe.answers.length
    notebook.parentElement.open = false
    const latest = Object.keys(journal.history).sort((a,b) => journal.history[b].last-journal.history[a].last)[0]
    globe.center = world.countries.find(c => c.id === latest?.slice(0,2))?.focus.slice() || [15,16]
    paint()
    const labels = ['Unseen','Needs review','1–2 correct','All 3 correct']
    $('#learningLegend').replaceChildren(...labels.map((text,i) => {
      const label = element('span','',counts[i]+' '+text)
      label.style.color = colors[i]
      return label
    }))
    $('#learningStats').textContent = (counts[2]+counts[3]) + ' / ' + world.countries.length + ' places · ' + right + ' / ' + Object.keys(triviaFacts).length + ' facts correct'
    $('#learningNote').textContent = 'Drag to rotate. Your latest solo answer counts for each fact. ' +
      (triviaSaved ? 'Saved in this browser.' : 'Storage unavailable. Progress lasts until you leave.')
    openDialog($('#learning'))
  }
  for (const button of document.querySelectorAll('[data-learning]')) button.onclick = learningGlobe
}
