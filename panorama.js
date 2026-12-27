// Everyone plays the same scene. Keep the pending pins out of standings,
// history and shared results until the last team has submitted.
const sceneAreas = ['brazil','china','canada','australia']
const sceneCounts = [1,3,5,10]
const recentScenes = new Set()

function validSceneAreas(areas) {
  return Array.isArray(areas) && areas.every(a => sceneAreas.includes(a)) && new Set(areas).size === areas.length
}

function panoramaQuiz(difficulty = 0, count = 5, timer = 0, areas = []) {
  const countries = scenes.filter(s => (!difficulty || s.difficulty === difficulty) &&
    (!areas.length || areas.includes(s.country.toLowerCase())))
  const available = sceneCounts.filter(n => n <= countries.length)
  const names = areas.map(a => a[0].toUpperCase()+a.slice(1))
  const name = !areas.length ? 'Where am I?' : '360° · ' + (areas.length === 1 ? names[0] : areas.length + ' countries')
  const label = ['Where am I?', ...names].join(' · ')
  return {id:['where',...areas].join('-'), key:'where', label, name, areas,
    data:areas.length === 1 ? regionalMaps[areas[0]] : world,
    panorama:true, difficulty, count:Math.min(count,available.at(-1)), timer, countries, plural:'scenes'}
}

function panoramaDeck(pool, count, random, recent = recentScenes) {
  // Draw countries first so adding a large local pack doesn't overwhelm
  // World. Keep country counts even, then cycle through difficulties.
  const shuffled = pool.map(scene => ({scene, key:random()}))
    .sort((a,b) => a.key-b.key).map(entry => entry.scene)
  const levels = [...new Set(shuffled.map(s => s.difficulty))]
  const played = new Map()
  const nearest = new Map()
  return Array.from({length:count}, (_,i) => {
    const level = levels[i % levels.length]
    const times = country => played.get(country) || 0
    const fewest = Math.min(...shuffled.map(s => times(s.country)))
    const remaining = shuffled.filter(s => times(s.country) === fewest)
    // A country may have run out of this difficulty before its final turn.
    const preferred = remaining.filter(s => s.difficulty === level)
    const options = preferred.length ? preferred : remaining
    const eligible = [...new Set(options.map(s => s.country))]
    const country = eligible[Math.floor(random()*eligible.length)]
    // Prefer photos outside the 25 km full-score radius of previous pins.
    // Within dense areas, spread the prompts across different neighborhoods.
    const local = options.filter(s => s.country === country)
    const fresh = local.filter(s => !recent.has(s.id))
    const spread = s => Math.min(50,nearest.get(s) ?? Infinity)
    const scene = (fresh.length ? fresh : local).reduce((a,b) => spread(b) > spread(a) ? b : a)
    shuffled.splice(shuffled.indexOf(scene),1)
    for (const other of shuffled) {
      if (other.country !== country) continue
      const km = geo.geoDistance(other.focus,scene.focus) * EARTH_RADIUS_KM
      nearest.set(other,Math.min(nearest.get(other) ?? Infinity,km))
    }
    played.set(country,fewest+1)
    return scene
  })
}

function panoramaPoints(km) {
  if (km <= 25) return 1000
  return Math.min(999, Math.round(1000 * 2 ** (-(km-25)/1500)))
}

class PanoramaMatch {
  constructor(mode, names = [], random = Math.random) {
    this.mode = mode
    this.deck = panoramaDeck(mode.countries,mode.count,random)
    this.teams = (names.length ? names : ['You']).map((name,index) => ({name,index,points:0}))
    this.history = []
    this.pending = []
  }
  get multi() { return this.teams.length > 1 }
  get current() { return this.teams[this.pending.length] }
  get target() { return this.deck[this.history.length] }
  get total() { return this.mode.count }
  standings() { return [...this.teams].sort((a,b) => b.points-a.points) }
  lock(pin) {
    if (!this.target) return
    const team = this.current
    const location = pin?.map(n => Math.round(n*10000)/10000) ?? null
    const km = location ? EARTH_RADIUS_KM * geo.geoDistance(location,this.target.focus) : Infinity
    this.pending.push({team,location,km,points:panoramaPoints(km)})
    if (this.pending.length < this.teams.length) return
    const result = {scene:this.target, guesses:this.pending}
    for (const guess of this.pending) guess.team.points += guess.points
    this.history.push(result)
    this.pending = []
    return result
  }
  get outcome() {
    const [first,second] = this.standings()
    if (!this.multi) return 'Solo'
    return first.points === second.points ? 'Tie' : first.name + ' wins'
  }
  get score() {
    return pointsFormat.format(this.standings()[0].points) + ' / ' + pointsFormat.format(this.history.length*1000) + ' pts'
  }
  summary() { return this.outcome + ' · ' + this.score }
}

// Store only scene IDs and pins. The reader recalculates all scores, and
// never sees the next scene or a partially played team's guesses.
async function encodePanorama(game) {
  const {difficulty,count,timer} = game.mode
  const rows = game.history.map(({scene,guesses}) => [scene.id,...guesses.map(g =>
    g.location && g.location.map(n => Math.round(n*10000)))])
  const data = [difficulty,count,timer,game.teams.map(t=>t.name),rows]
  if (game.mode.areas.length) data.push(game.mode.areas)
  const bytes = new TextEncoder().encode(JSON.stringify(data))
  return '#p1.' + btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
}

function decodePanorama(hash) {
  checkResult(hash.length < 20000)
  const binary = atob(hash.slice(4).replaceAll('-','+').replaceAll('_','/'))
  const [level,count,timer,names,rows,areas=[]] = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary,ch=>ch.charCodeAt(0))))
  checkResult([0,1,2,3].includes(level) && sceneCounts.includes(count) && [0,30,60,120].includes(timer) && validSceneAreas(areas))
  checkResult(Array.isArray(names) && names.length >= 1 && names.length <= 12 &&
    names.every(n => typeof n === 'string' && n.trim() && n.length <= 18 && !/[\x00-\x1f]/.test(n)) &&
    new Set(names.map(n => n.toLowerCase())).size === names.length)
  checkResult(Array.isArray(rows) && rows.length > 0 && rows.length <= count)
  const mode = panoramaQuiz(level,count,timer,areas)
  checkResult(mode.count === count)
  const game = new PanoramaMatch(mode,names)
  game.deck = rows.map(([id]) => mode.countries.find(s => s.id === id))
  checkResult(game.deck.every(Boolean) && new Set(game.deck).size === rows.length)
  for (const [, ...pins] of rows) {
    checkResult(pins.length === names.length)
    for (const pin of pins) {
      checkResult(pin === null || (Array.isArray(pin) && pin.length === 2 &&
        pin.every(Number.isInteger) && Math.abs(pin[0]) <= 1800000 && Math.abs(pin[1]) <= 900000))
      game.lock(pin && pin.map(n => n/10000))
    }
  }
  return game
}

// Each WebP holds six square faces in front, right, back, left, up, down
// order. The camera sits at the center, so panning only changes transforms.
const sceneURL = id => 'assets/scenes/' + id + '.webp'
// Sample rays through the viewport. The largest axis tells us which cube
// face is under the ray. Request the central face first, including at a pole.
function visibleSceneFaces(yaw, pitch, halfWidth, halfHeight) {
  const sy = Math.sin(yaw*DEG), cy = Math.cos(yaw*DEG)
  const sp = Math.sin(pitch*DEG), cp = Math.cos(pitch*DEG)
  const faces = new Set()
  for (const v of [0,-1,1,-.5,.5]) {
    const y = v * halfHeight
    const forward = cp - y*sp
    const up = sp + y*cp
    for (const u of [0,-1,1,-.5,.5]) {
      const x = u * halfWidth
      const front = forward*cy - x*sy
      const right = forward*sy + x*cy
      const axes = [front,right,-front,-right,up,-up]
      faces.add(axes.indexOf(Math.max(...axes)))
    }
  }
  return faces
}

let view360
function panoramaViewer() {
  const view = $('#look'), cube = $('#cube')
  let yaw, pitch, zoom, focal, scene, frame
  const fingers = new Map()
  const quality = $('#lookHD')
  const loaded = new Map()
  quality.hidden = typeof embeddedScenes !== 'undefined'
  let hd = !navigator.connection?.saveData
  try {
    const pref = localStorage.getItem('panoramaHD')
    if (pref !== null) hd = pref === 'true'
  } catch {}
  function clearFaces() {
    loaded.clear()
    for (const face of cube.children) {
      face.style.removeProperty('background-image')
      face.classList.remove('hd')
    }
  }
  function loadFace(index) {
    if (loaded.has(index)) return
    const image = new Image()
    loaded.set(index,image)
    image.src = 'assets/scenes/hd/'+scene.id+'-'+index+'.webp'
    image.decode().then(() => {
      // A new scene or a switch to standard quality invalidates pending work.
      if (loaded.get(index) !== image) return
      const face = cube.children[index]
      face.style.backgroundImage = 'url("'+image.src+'")'
      face.classList.add('hd')
    }).catch(() => {}) // Keep the atlas visible if the HD request fails.
  }
  quality.setAttribute('aria-pressed',hd)
  quality.onclick = () => {
    hd = !hd
    quality.setAttribute('aria-pressed',hd)
    try { localStorage.setItem('panoramaHD',hd) } catch {}
    if (!hd) clearFaces()
    draw()
  }
  function draw() {
    frame = null
    if (!scene || !view.clientWidth || !view.clientHeight) return
    const w = view.clientWidth, h = view.clientHeight
    focal = Math.max(w*.46,h*.68) * zoom
    if (hd && !quality.hidden) {
      for (const index of visibleSceneFaces(yaw,pitch,w/(2*focal),h/(2*focal))) loadFace(index)
    }
    // Shift the center of the cube from the screen to the CSS eye point.
    cube.style.setProperty('--camera', 'perspective('+focal+'px) translateZ('+focal+'px) rotateX('+pitch+'deg) rotateY('+yaw+'deg)')
    $('#lookIn').disabled = zoom >= 4
    $('#lookOut').disabled = zoom <= 1
  }
  function move(dx,dy,scale = 1) {
    yaw = (yaw - dx) % 360
    pitch = clamp(pitch + dy,-88,88)
    zoom = clamp(zoom*scale,1,4)
    frame ??= requestAnimationFrame(draw)
  }
  function reset() {
    if (!scene) return
    yaw = scene.yaw
    pitch = scene.pitch
    zoom = 1
    draw()
  }
  function gesture() {
    const [a,b] = fingers.values()
    if (!b) return [...a,1]
    return [(a[0]+b[0])/2,(a[1]+b[1])/2,Math.max(1,Math.hypot(a[0]-b[0],a[1]-b[1]))]
  }
  view.onpointerdown = e => {
    if (e.button !== 0 || !scene) return
    view.setPointerCapture(e.pointerId)
    fingers.set(e.pointerId,[e.clientX,e.clientY])
  }
  view.onpointermove = e => {
    if (!fingers.has(e.pointerId)) return
    const [x,y,d] = gesture()
    fingers.set(e.pointerId,[e.clientX,e.clientY])
    const [u,v,s] = gesture()
    move((u-x)/focal/DEG,(v-y)/focal/DEG,s/d)
  }
  view.onpointerup = view.onpointercancel = view.onlostpointercapture = e => fingers.delete(e.pointerId)
  view.onwheel = e => {
    e.preventDefault()
    move(0,0,Math.exp(clamp(-e.deltaY*.002,-.55,.55)))
  }
  document.addEventListener('keydown', e => {
    if (!scene || $('#panorama').hidden || !$('#sceneCover').hidden || $('dialog[open]') || e.ctrlKey || e.altKey || e.metaKey) return
    const step = 12 / zoom
    const actions = {ArrowLeft:[step,0], ArrowRight:[-step,0], ArrowUp:[0,step], ArrowDown:[0,-step],
      '+':[0,0,1.3], '=':[0,0,1.3], '-':[0,0,1/1.3]}
    if (e.key === 'Home') reset()
    else if (Object.hasOwn(actions,e.key)) move(...actions[e.key])
    else return
    e.preventDefault()
  })
  $('#lookIn').onclick = () => move(0,0,1.5)
  $('#lookOut').onclick = () => move(0,0,1/1.5)
  $('#lookReset').onclick = reset
  new ResizeObserver(draw).observe(view)
  return {
    show(next, url) {
      if (scene === next) return draw()
      clearFaces()
      scene = next
      cube.style.setProperty('--scene','url("' + url + '")')
      reset()
    },
    clear() {
      fingers.clear()
      clearFaces()
      scene = null
      cube.style.removeProperty('--scene')
    }, reset
  }
}

let sceneRequest = 0
function closePanorama() {
  sceneRequest++
  view360.clear()
  map.drawOverlay = null
  $('#panorama').hidden = $('#pinControls').hidden = $('#pinReveal').hidden = true
}

function beginPanorama() {
  map.drawOverlay = drawPanoramaPins
  $('#map').setAttribute('aria-label','Drag the map and click to place a pin. Use arrows to move and Enter to pin the center.')
  $('#teams span').textContent = round.multi ? 'Scores' : 'Teams'
  $('#lookZoom').textContent = $('#zoomTip').textContent
  // A static, neutral globe so the preview can't give away a previous pin.
  const canvas = $('#openGlobe canvas')
  const thumbnail = new Globe(canvas,quiz.data)
  const fit = quiz.data.fit
  const base = fit ? Math.min(320*fit[0],182*fit[1]) : 122
  Object.assign(thumbnail,{w:320,h:182,base,origin:[160,fit ? 91 : 146],center:quiz.data.home || HOME,zoom:1})
  thumbnail.orient()
  thumbnail.paint(true)
  if (round.shared) return finishPanorama()
  startScene()
}

function sceneHeader() {
  const {history,review,total,current,multi} = round
  $('#sceneNumber').textContent = (review ? history.indexOf(review)+1 : Math.min(history.length+1,total)) + ' / ' + total
  $('#scenePlayer').textContent = multi ? review ? 'Leader' : 'Your turn' : 'Score'
  const [leader,second] = round.standings()
  $('#sceneScore').textContent = multi ? review ? leader.points === second.points ? 'Tie' : leader.name : current.name
    : pointsFormat.format(leader.points) + ' pts'
  $('#sceneTimeLabel').textContent = quiz.timer && !review ? 'Time left' : 'Difficulty'
  $('#sceneTime').classList.remove('red')
  $('#sceneTime').textContent = difficulties[(review?.scene || round.target)?.difficulty || 0]
  if (quiz.timer && !review) syncPanoramaClock()
}

function syncPanoramaClock() {
  if (!quiz.timer || ended || round.review) return
  const now = performance.now()
  if (round.tick != null) round.remaining -= now - round.tick
  round.tick = round.ready && !document.hidden && !$('dialog[open]') ? now : null
  $('#sceneTime').textContent = formatTime(Math.max(0,Math.ceil(round.remaining/1000)))
  $('#sceneTime').classList.toggle('red',round.remaining <= 10000)
  if (round.tick !== null && round.remaining <= 0) lockScene()
}

function sceneCover(label,title,action,go) {
  $('#sceneCover').hidden = false
  $('#coverLabel').textContent = label
  $('#coverTitle').textContent = title
  $('#sceneReady').hidden = !go
  $('#sceneReady').textContent = action || ''
  $('#sceneReady').onclick = go || null
  $('#viewTools').inert = $('#openGlobe').inert = $('#look').inert = true
}

function startScene() {
  round.review = round.pin = round.tick = null
  round.ready = false
  round.remaining = quiz.timer*1000
  map.reset()
  sceneHeader()
  $('#pinControls').hidden = $('#pinReveal').hidden = true
  $('#panorama').hidden = false
  if (round.multi) {
    sceneCover('Pass the screen to',round.current.name,'Ready',showScene)
    return
  }
  showScene()
}

async function showScene() {
  const scene = round.review?.scene || round.target
  const request = ++sceneRequest
  $('#panorama').hidden = false
  $('#pinControls').hidden = $('#pinReveal').hidden = true
  sceneCover('Where am I?', 'Loading scene…')
  const image = new Image()
  image.src = sceneURL(scene.id)
  try {
    await image.decode()
  } catch {
    if (request !== sceneRequest) return
    sceneCover('Scene unavailable','Couldn’t load this photo',round.review ? 'Back to map' : 'Retry',round.review ? showPinMap : showScene)
    return
  }
  if (request !== sceneRequest) return
  view360.show(scene,image.src)
  if (!round.pin) view360.reset()
  $('#sceneCover').hidden = true
  $('#viewTools').inert = $('#openGlobe').inert = $('#look').inert = false
  $('#openGlobe span').textContent = round.review ? 'Back to map' : round.pin ? 'View pin' : 'Place a pin'
  if (!round.review) {
    // A team handoff or a trip back from the map still counts as one view.
    recentScenes.add(scene.id)
    if (recentScenes.size > 10) recentScenes.delete(recentScenes.values().next().value)
    started = round.ready = true
    syncPanoramaClock()
  }
}

function showPinMap() {
  $('#panorama').hidden = true
  if (round.review) {
    $('#pinReveal').hidden = false
    return
  }
  $('#pinControls').hidden = false
  $('#lockPin').disabled = !round.pin
  $('#pinHint').textContent = round.pin ? 'Tap to move pin' : 'Tap to place pin'
  map.resize()
  map.canvas.focus({preventScroll:true})
}

function placePin(point) {
  if (!round.ready || ended || round.review || !$('#panorama').hidden || $('dialog[open]')) return
  if (Math.hypot(point[0]-map.origin[0],point[1]-map.origin[1]) > map.radius) return
  round.pin = map.projection.invert(point)
  $('#lockPin').disabled = false
  $('#pinHint').textContent = 'Tap to move pin'
  map.update()
}

function lockScene() {
  if (!round.ready || ended || round.review) return
  sceneRequest++
  round.ready = false
  round.tick = null
  const result = round.lock(round.pin)
  round.pin = null
  if (!result) return startScene()
  chime([523,784])
  revealScene(result)
}

function frameGuesses(result, guesses = result.guesses) {
  const target = result.scene.focus
  const pins = guesses.filter(g=>g.location).map(g=>g.location)
  const far = pins.sort((a,b)=>geo.geoDistance(target,b)-geo.geoDistance(target,a))[0]
  const center = far ? geo.geoInterpolate(target,far)(.5) : target
  const radius = Math.max(...[target,...pins].map(p=>geo.geoDistance(center,p)))
  const room = Math.min(...map.origin)
  const padding = clamp(1-44/room,.5,.77) * room / map.base
  map.flyTo(radius > Math.PI/2 ? target : center,clamp(padding / Math.sin(Math.min(Math.PI/2,radius)),1,14))
}

function drawPanoramaPins() {
  const result = round.review
  if (result) paintPins(map,result)
  else if (round.pin) drawMapPin(map,round.pin,teamColors[round.current.index % teamColors.length],'')
}

function drawMapPin(globe,location,color,number) {
  const point = globe.project(location)
  if (!globe.onScreen(point)) return
  const [x,y] = point
  const ctx = globe.ctx
  ctx.save()
  ctx.translate(x,y)
  ctx.beginPath()
  ctx.moveTo(0,0)
  ctx.bezierCurveTo(-4,-7,-12,-13,-12,-21)
  ctx.arc(0,-21,12,Math.PI,Math.PI*2)
  ctx.bezierCurveTo(12,-13,4,-7,0,0)
  ctx.fillStyle = color
  ctx.strokeStyle = '#102737'
  ctx.lineWidth = 2
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = ctx.strokeStyle
  if (number) {
    ctx.textAlign = 'center'
    ctx.font = 'bold 14px Outfit, sans-serif'
    ctx.fillText(number,0,-16)
  } else {
    ctx.beginPath()
    ctx.arc(0,-21,5,0,2*Math.PI)
    ctx.fill()
  }
  ctx.restore()
}

function paintPins(globe,result) {
  const ctx = globe.ctx, target = result.scene.focus
  ctx.save()
  ctx.setLineDash([6,5])
  for (const {location,team} of result.guesses) {
    if (!location) continue
    ctx.beginPath()
    geo.geoPath(globe.projection,ctx)({type:'LineString',coordinates:[location,target]})
    ctx.strokeStyle = '#102737'
    ctx.lineWidth = 4
    ctx.stroke()
    ctx.strokeStyle = teamColors[team.index % teamColors.length]
    ctx.lineWidth = 2
    ctx.stroke()
  }
  ctx.restore()
  for (const {location,team} of result.guesses) {
    if (location) drawMapPin(globe,location,teamColors[team.index % teamColors.length],team.index+1)
  }
  const xy = globe.project(target)
  if (!globe.onScreen(xy)) return
  ctx.save()
  ctx.beginPath()
  ctx.arc(...xy,9,0,Math.PI*2)
  ctx.fillStyle = '#ffce58'
  ctx.fill()
  ctx.strokeStyle = '#102737'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.fillStyle = '#102737'
  ctx.beginPath()
  ctx.arc(...xy,3,0,Math.PI*2)
  ctx.fill()
  ctx.restore()
}

function pinDistance({location,km}) {
  return !location ? 'No pin' : km < 1 ? '<1 km' : pointsFormat.format(Math.round(km)) + ' km'
}

function revealScene(result) {
  round.review = result
  sceneHeader()
  const {scene,guesses} = result
  $('#panorama').hidden = $('#pinControls').hidden = true
  $('#pinReveal').hidden = false
  $('#answerPlace').textContent = scene.name
  $('#answerCountry').textContent = '● ' + scene.country + (scene.approximate ? ' · Approximate' : '')
  $('#sceneFact').textContent = scene.fact
  $('#sceneNext').textContent = ended || !round.target ? 'Results' : 'Next round'
  const rows = $('#pinRows')
  rows.replaceChildren()
  for (const guess of guesses) {
    const {team,points} = guess
    const line = element('button','guess-row')
    colorTeam(line,team.index)
    line.append(element('span','pin-number',team.index+1),element('strong','',team.name),
      element('span','',pinDistance(guess)),element('b','gold','+'+pointsFormat.format(points)+' pts'))
    line.title = 'Show this guess on the map'
    line.onclick = () => frameGuesses(result,[guess])
    rows.append(line)
  }
  rows.scrollTop = 0
  map.resize()
  frameGuesses(result)
}

function showTripScores() {
  const {history,multi,total} = round
  $('#tripTitle').textContent = !ended ? 'Standings' : !history.length ? 'Game ended' : multi ? round.outcome : round.score
  $('#tripRanking').replaceChildren()
  if (multi) {
    for (const team of round.standings()) {
      const row = element('div','trip-row')
      colorTeam(row,team.index)
      row.append(teamLabel(team),element('strong','gold',pointsFormat.format(team.points)+' pts'))
      $('#tripRanking').append(row)
    }
  }
  $('#tripDetail').textContent = history.length+' of '+total+' round'+(total === 1 ? '' : 's')+' scored.' +
    (ended && history.length ? (multi ? ' Best guess per scene. Tap to see all pins.' : ' Select a place to review your pin.') : '')
  $('#sceneList').replaceChildren()
  if (ended) history.forEach((result,i) => {
    const line = element('button','trip-row')
    const best = [...result.guesses].sort((a,b)=>a.km-b.km)[0]
    line.append(element('span','',i+1+'. '+result.scene.name),element('span','',pinDistance(best)),
      element('strong','gold',pointsFormat.format(best.points)+' pts'))
    line.onclick = () => {
      $('#tripResults').close()
      revealScene(result)
    }
    $('#sceneList').append(line)
  })
  $('#shareTrip').hidden = !ended || !history.length
  $('#tripSetup').hidden = !ended
  $('#tripRestart').textContent = !ended ? 'Keep playing' : multi ? 'Rematch' : 'Play again'
  if (!$('#tripResults').open) openDialog($('#tripResults'))
}

function finishPanorama() {
  if (!ended) {
    ended = true
    sceneRequest++
    round.ready = false
    round.pending = []
    round.pin = null
    $('dialog[open]')?.close()
    endButton.querySelector('span').textContent = endButton.title = 'Results'
    if (round.history.length) revealScene(round.history.at(-1))
    else {
      $('#pinControls').hidden = true
      $('#panorama').hidden = false
      sceneCover('Game ended','No rounds completed','Play again',restartPanorama)
      map.update()
    }
  }
  showTripScores()
}

function restartPanorama() {
  begin(new PanoramaMatch(quiz,round.teams.map(t=>t.name)))
}

function initPanorama() {
  view360 = panoramaViewer()
  $('#openGlobe').onclick = showPinMap
  $('#backToScene').onclick = $('#seeAgain').onclick = showScene
  $('#lockPin').onclick = lockScene
  $('#sceneNext').onclick = () => ended || !round.target ? finishPanorama() : startScene()
  $('#tripRestart').onclick = () => ended ? restartPanorama() : $('#tripResults').close()
  $('#tripSetup').onclick = () => {
    $('#tripResults').close()
    $('#chooseMap').click()
  }
  $('#sceneCredits').onclick = () => {
    const scene = round.review.scene
    $('#creditTitle').textContent = scene.name
    const site = scene.source.includes('polyhaven.com') ? 'Poly Haven' :
      scene.source.includes('://panoramax.') ? 'Panoramax' : 'Wikimedia Commons'
    const license = {'CC BY 4.0':'licenses/by/4.0/', 'CC BY-SA 4.0':'licenses/by-sa/4.0/', CC0:'publicdomain/zero/1.0/',
      'CC BY 2.0':'licenses/by/2.0/', 'CC BY-SA 2.0':'licenses/by-sa/2.0/',
      'CC BY-SA 3.0':'licenses/by-sa/3.0/', 'CC BY-SA 3.0 au':'licenses/by-sa/3.0/au/'}
    $('#sceneSource').replaceChildren(scene.author + ' · ', linkTo(site,scene.source),' · ',
      license[scene.license] ? linkTo(scene.license,'https://creativecommons.org/'+license[scene.license]) : scene.license)
    $('#sourceNote').textContent = 'Converted to a WebP cube map for this viewer. The photograph retains its original license.'
    openDialog($('#creditDialog'))
  }
  map.canvas.addEventListener('keydown',e => {
    if (quiz.panorama && e.key === 'Enter') placePin(map.origin)
  })
}
