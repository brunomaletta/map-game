// Category bit positions and feature IDs are part of the shared result format.
const featureGroups = ['Straits', 'Canals', 'Rivers', 'Lakes', 'Seas & gulfs', 'Mountains', 'Deserts', 'Islands']
const difficulties = ['Mixed', 'Easy', 'Medium', 'Hard']
const allFeatures = 255

function featureDeck(cards, filter) {
  return cards.filter(c => (filter & (1 << featureGroups.indexOf(c.region))) &&
    (!(filter >> 8) || c.difficulty === filter >> 8))
}

function featureQuiz(filter = allFeatures) {
  const countries = featureDeck(features, filter)
  const data = {physical: true, levels: world.levels, countries}
  return {id: 'features', key: 'features', name: 'World Features', singular: 'feature', plural: 'features',
    label: 'World Features · ' + difficulties[filter >> 8], data, countries, filter, capital: false}
}

function initFeatureFilters() {
  const list = $('#featureGroups')
  for (const [i, name] of featureGroups.entries()) {
    const label = element('label', '')
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.name = 'category'
    box.value = 1 << i
    label.append(box, element('span', '', name))
    list.append(label)
  }
  $('#selectAll').onclick = () => {
    const boxes = [...list.querySelectorAll('input')]
    const select = boxes.some(box => !box.checked)
    for (const box of boxes) box.checked = select
    list.dispatchEvent(new Event('change', {bubbles: true}))
  }
}

function setFeatureFilter(filter = allFeatures) {
  for (const box of document.querySelectorAll('[name=category]')) box.checked = !!(filter & box.value)
  $('#mapForm').elements.difficulty.value = filter >> 8
}

function readFeatureFilter() {
  let filter = $('#mapForm').elements.difficulty.value << 8
  for (const box of document.querySelectorAll('[name=category]:checked')) filter |= box.value
  $('#selectAll').textContent = (filter & allFeatures) === allFeatures ? 'Clear all' : 'Select all'
  return filter
}

// The deck contains no polygons spanning the antimeridian. Count crossings
// across all rings of each polygon, including holes for islands in water.
function inFeaturePolygon([x,y], rings) {
  let inside = false
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const [ax,ay] = ring[i-1], [bx,by] = ring[i]
      if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside
    }
  }
  return inside
}

function measureFeature(feature, location) {
  const {type, coordinates} = feature.geometry
  const polygons = type === 'Polygon' ? [coordinates] : type === 'MultiPolygon' ? coordinates : []
  if (polygons.some(rings => inFeaturePolygon(location, rings))) return {correct: true, km: 0, location}
  const paths = polygons.length ? polygons.flat() : type === 'Point' ? [[coordinates]] :
    type === 'LineString' ? [coordinates] : coordinates
  const nearest = nearestBoundary(location, paths)
  // Fixed geographic tolerances keep the score independent of zoom.
  const radius = type === 'Point' ? 5 : polygons.length ? .001 : 2
  return {...nearest, correct: nearest.km <= radius}
}

function featureZoom(country) {
  const zoom = {Canals: 48, Straits: 10, Mountains: 7, Lakes: 8, Islands: 6, Deserts: 3, Rivers: 4}
  return zoom[country.region] || 3
}

function paintFeatures(view, ctx, moving) {
  const current = view.feedback?.feature
  const answers = view.review ? view.answers : current ? [view.answers.at(-1)] : []
  for (const {country, correct} of answers) {
    const color = view.perfect.has(country.region) ? '#b2f55b' : correct ? '#52d5a1' : '#ff8274'
    const shape = new Path2D()
    const point = country.geometry.type === 'Point'
    const line = country.geometry.type.endsWith('LineString')
    if (point) {
      const center = view.project(country.focus)
      if (!view.onScreen(center)) continue
      shape.arc(...center, Math.max(5, view.radius * 5 / EARTH_RADIUS_KM), 0, Math.PI * 2)
    } else {
      geo.geoPath(view.projection, shape)(country.geometry)
    }
    ctx.strokeStyle = '#102737'
    ctx.lineWidth = line ? 5.5 : 3
    ctx.stroke(shape)
    if (!line) {
      ctx.fillStyle = color
      ctx.fill(shape, 'evenodd')
    }
    ctx.strokeStyle = color
    ctx.lineWidth = line ? 3 : 1.4
    ctx.stroke(shape)
    const dot = new Path2D()
    const xy = view.project(country.focus)
    if (!current && view.onScreen(xy) && !point) {
      dot.arc(...xy, 3.5, 0, Math.PI * 2)
      ctx.lineWidth = 2
      ctx.strokeStyle = '#102737'
      ctx.stroke(dot)
      ctx.fillStyle = color
      ctx.fill(dot)
    }
    if (!moving) view.played.set(country.id, {shape, dot, line})
  }
}

function inspectFeature(view, label, point) {
  const ctx = view.ctx
  ctx.save()
  ctx.resetTransform()
  ctx.lineWidth = 12
  const hit = label?.country || view.answers.findLast(({country}) => {
    const path = view.played.get(country.id)
    return path && (ctx.isPointInPath(path.dot,...point) ||
      (path.line ? ctx.isPointInStroke(path.shape,...point) : ctx.isPointInPath(path.shape,...point,'evenodd')))
  })?.country
  ctx.restore()
  if (!hit) return view.hideInspection()
  if (view.inspected !== hit) {
    view.inspected = hit
    view.marker.hidden = false
    view.marker.className = 'inspection'
    view.marker.textContent = hit.name
    view.marker.append(element('span','feature-category',hit.region))
  }
  view.placeMarker(...point)
}

// Photos are served locally. The single-file build embeds the same thumbnails.
const photoURL = c => 'assets/photos/' + c.photo
function linkTo(title, href) {
  const a = element('a','',title)
  a.href = href
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  return a
}

function showFeatureCard(answer) {
  const c = answer.country
  const teams = round instanceof TeamMatch
  const last = teams ? round.last : !round.queue.length
  const credit = c.credit
  const source = linkTo('Photo', credit.source)
  source.title = credit.author + ' · ' + credit.license
  const license = credit.url ? linkTo(credit.license, credit.url) : credit.license
  $('#photoCredit').replaceChildren(source, ' · ' + credit.author + ' · ', license)
  $('#aboutFeature').href = c.article
  $('#featurePhoto').src = photoURL(c)
  $('#featurePhoto').alt = c.name
  $('#featureTitle').textContent = c.name
  $('#featureFact').textContent = c.description
  $('#featureOutcome').textContent = distanceLabel(answer)
  $('#featureOutcome').className = answer.correct ? 'green' : 'red'
  $('#featureScore').textContent = '+' + pointsFormat.format(answer.points) + ' pts'
  $('#featureNext span').textContent = last ? 'Results' : 'Next'
  $('#featureTeam').textContent = teams ? round.current.name : ''
  if (teams) colorTeam($('#featureCard'), round.current.index)
  $('#featureCard').hidden = false
}

function advanceFeature() {
  if ($('#featureCard').hidden) return
  $('#featureCard').hidden = true
  if (round instanceof TeamMatch) {
    if (round.last) return finish()
    round.advance()
  }
  map.reset()
  next()
  syncClock()
}
