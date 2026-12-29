// Compare normal names, common English alternatives and local spellings.
// Short abbreviations and Chinese characters must match exactly.
const placeAliases = {
  US:['USA','US','United States of America'], GB:['UK','United Kingdom of Great Britain and Northern Ireland','Great Britain','Britain'],
  AE:['UAE'], BA:['Bosnia'], CF:['CAR'], CD:['DRC','DR Congo','Congo Kinshasa','Democratic Republic of Congo'],
  CG:['Congo','Congo Brazzaville','Republic of Congo'], CI:['Ivory Coast'], CV:['Cape Verde'], CZ:['Czech Republic'],
  EH:['Sahrawi Arab Democratic Republic','SADR'],
  FM:['Federated States of Micronesia'], KR:['Republic of Korea'], KP:['DPRK'], MM:['Burma'],
  SZ:['Swaziland'], TL:['East Timor'], TR:['Türkiye'], VA:['Vatican','Holy See'], RU:['Russian Federation'],
  'CA-BC':['BC'],'CA-PE':['PEI'],'CA-NT':['NWT'],'AU-ACT':['ACT'],'AU-NSW':['NSW'],
  'BR-DF':['Distrito Federal'],'CN-MO':['Macau'],'CN-NM':['Nei Mongol']
}
const cityAliases = {
  US:['Washington'], UA:['Kiev'], CN:['Peking'], TL:['Díli'], KR:['Seoul'], BO:['La Paz'],
  ZA:['Cape Town','Bloemfontein'], LK:['Sri Jayawardenepura','Kotte'], MX:['Ciudad de México'],
  MN:['Ulan Bator'], CZ:['Praha'], IT:['Roma'], AT:['Wien'], PL:['Warszawa'],
  EH:['El Aaiún','Bir Lehlou','Bir Lahlou'],
  'CA-QC':['Québec','Ville de Québec'],'CN-MO':['Macau'],'CN-XJ':['Urumchi']
}
function simplifyName(value) {
  return value.trim().toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'')
    .replace(/^the\s+/,'').replace(/\bst\.?\s+/g,'saint ').replaceAll('&','and')
    .replaceAll('ø','o').replaceAll('ł','l').replaceAll('đ','d').replace(/[^\p{L}]/gu,'')
}

function namesFor(country, city) {
  const key = city ? 'capital' : 'name'
  const alternatives = (city ? cityAliases : placeAliases)[country.id] || []
  const chinese = city ? country.capitalChinese : country.chinese
  return [country[key],...alternatives,...(chinese ? [chinese.split(' ')[0]] : [])]
}

// Restricted Damerau–Levenshtein distance counts swapping adjacent letters
// as a single typo. Only three rows are needed for transpositions.
function spellingDistance(a,b) {
  let previous, row = Array.from({length:b.length+1},(_,i)=>i)
  for (let i=1;i<=a.length;i++) {
    const next = [i]
    for (let j=1;j<=b.length;j++) {
      next[j] = Math.min(row[j]+1,next[j-1]+1,row[j-1]+(a[i-1]===b[j-1] ? 0 : 1))
      if (i>1 && j>1 && a[i-1]===b[j-2] && a[i-2]===b[j-1]) next[j] = Math.min(next[j],previous[j-2]+1)
    }
    previous = row
    row = next
  }
  return row[b.length]
}

function acceptsName(text, target, pool, city) {
  const input = simplifyName(text)
  if (!input) return false
  // Without tones both Shǎnxī and Shānxī reduce to "shanxi". Keep the
  // conventional English spelling Shaanxi and honor explicit tone marks.
  if (!city && input === 'shanxi') {
    const spelling = text.trim().normalize('NFC').toLowerCase()
    if (spelling === 'shǎnxī' || spelling === 'shānxī') return target.name === (spelling === 'shǎnxī' ? 'Shaanxi' : 'Shanxi')
  }
  const expected = namesFor(target,city).map(simplifyName)
  if (expected.includes(input)) return true
  if (input.length < 3 || /\p{Script=Han}/u.test(input)) return false
  let best = Infinity
  for (const name of expected) {
    const tolerance = name.length >= 15 ? 3 : name.length >= 8 ? 2 : name.length >= 4 ? 1 : 0
    if (Math.abs(name.length-input.length)>tolerance) continue
    const distance = spellingDistance(input,name)
    if (distance <= tolerance) best = Math.min(best,distance)
  }
  if (!Number.isFinite(best)) return false
  // Never turn a different valid answer or an equally plausible typo into a hit.
  return !pool.some(other => other.id !== target.id && namesFor(other,city).some(value => {
    const name = simplifyName(value)
    return Math.abs(name.length-input.length) <= best && spellingDistance(input,name) <= best
  }))
}

// Fit both the highlighted area and its capital. In island groups they can
// be hundreds of kilometres apart, even when the land area is small.
function typingView(country, mode, view) {
  const zoom = clamp(2600/Math.sqrt(country.area),1.12,mode.data.home ? 2.5 : 6)
  if (!mode.capital) return [country.focus,zoom]
  const route = geo.geoInterpolate(country.focus,country.capitalLocation)
  const room = Math.min(view.w/2, view.origin[1]) * .54
  const limit = room / (view.base*Math.sin(route.distance/2))
  return [route(.5),clamp(limit,1,zoom)]
}

function highlightArea() {
  if (ended || round.typedAnswer || !round.target) return
  const target = round.target
  const ctx = map.ctx
  ctx.save()
  const point = map.project(quiz.capital ? target.capitalLocation : target.focus)
  if (map.onScreen(point)) {
    ctx.translate(...point)
    ctx.beginPath()
    ctx.arc(0,0,10,0,2*Math.PI)
    ctx.lineWidth = 3
    ctx.strokeStyle = '#102737'
    ctx.stroke()
    ctx.lineWidth = 1.5
    ctx.strokeStyle = '#fff'
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(0,0,4,0,2*Math.PI)
    ctx.fillStyle = '#102737'
    ctx.fill()
  }
  ctx.restore()
}

function typingClue() {
  round.typedAnswer = null
  map.drawOverlay = highlightArea
  const target = round.target
  map.highlight = target
  const teams = round instanceof TeamMatch
  if (teams) renderTeams()
  const input = $('#typedName')
  input.value = ''
  input.placeholder = quiz.capital ? 'Type the capital' : 'Type the ' + quiz.singular
  input.setAttribute('aria-label',input.placeholder)
  $('#typeLabel').textContent = (teams ? round.current.name+' · ' : '') + (quiz.capital ? 'What is the capital?' : quiz.question)
  $('#typeFields').hidden = false
  $('#typeFeedback').hidden = true
  $('#typeSkip').disabled = teams ? !round.canSkip : round.queue.length < 2
  $('#typeSubmit').disabled = true
  $('#recenter').disabled = false
  $('#recenter').click()
  if (matchMedia('(pointer:fine)').matches) input.focus({preventScroll:true})
}

function initTyping() {
  const input = $('#typedName')
  $('#recenter').onclick = () => {
    map.flyTo(...typingView(round.target,quiz,map))
  }
  $('#typeSkip').onclick = () => {
    if (round.typedAnswer || $('#typeSkip').disabled) return
    started = true
    syncClock()
    round.skip()
    next()
  }
  input.oninput = () => { $('#typeSubmit').disabled = !simplifyName(input.value) }
  $('#typePrompt').onsubmit = event => {
    event.preventDefault()
    if (round.typedAnswer || ended || !quiz.typing || $('#typeSubmit').disabled) return
    const country = round.target
    const correct = acceptsName(input.value,country,quiz.countries,quiz.capital)
    map.highlight = null
    started = true
    const answer = round.typedAnswer = round.answer(correct)
    if (correct) checkPerfect(country)
    updateStats()
    syncClock()
    $('#typeFields').hidden = true
    $('#recenter').disabled = true
    $('#typeFeedback').hidden = false
    const result = $('#typeOutcome')
    result.textContent = correct ? 'Correct · +1,000 pts' : 'Missed · 0 pts'
    result.className = 'label '+(correct ? 'green':'red')
    const label = answerLabel(country,quiz.capital)
    $('#typeAnswer').textContent = label.name
    appendMandarin($('#typeAnswer'),label.chinese)
    $('#typeNext').textContent = (round instanceof TeamMatch ? round.last : !round.target) ? 'Results' : 'Next'
    map.reveal(answer,quiz.capital ? country.capitalLocation : country.focus,null)
    chime(correct ? [523,784] : [294,220])
    $('#typeNext').focus({preventScroll:true})
  }
  $('#typeNext').onclick = () => {
    if (round instanceof TeamMatch) {
      if (round.last) return finish()
      round.advance()
    }
    next()
  }
}
