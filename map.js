// All positions on the globe are longitude/latitude pairs in degrees.
// Projected paths use CSS pixels so drawing and picking share a coordinate system.
const MAX_ZOOM = 100
const EARTH_RADIUS_KM = 6371
const DEG = Math.PI / 180
const clamp = (n, min, max) => Math.max(min, Math.min(n, max))
const wrap = lon => ((lon + 180) % 360 + 360) % 360 - 180
const HOME = [13, 18]

function geography(topology) {
  const { land, regions } = topology.objects
  const features = geo.feature(topology, regions).features
  let borderKey, borders
  return {
    land: geo.feature(topology, land),
    countries: new Map(features.map(f => [f.id, f])),
    borders(played, key) {
      if (key !== borderKey) {
        borders = geo.mesh(topology, regions, (a, b) =>
          a !== b && played.has(a.id) && played.has(b.id))
        borderKey = key
      }
      return borders
    }
  }
}

function visibleGeography(tiles, view, extent) {
  // Cells span at most ten degrees. Eight degrees covers all four corners
  // regardless of latitude or orientation.
  const pad = 8 * DEG
  const margin = view.radius * pad
  const visible = []
  const land = []
  const countries = new Map()
  for (const tile of tiles) {
    const distance = geo.geoDistance(view.center, tile.center)
    if (distance > extent + pad) continue
    const [x, y] = view.projection(tile.center)
    if (x < -margin || y < -margin || x > view.w + margin || y > view.h + margin) continue
    const data = tile.decoded ??= geography(tile.topology)
    const clip = distance + pad >= Math.PI / 2
    visible.push({data, clip})
    land.push({geometry: data.land.geometry, clip})
    for (const [id, feature] of data.countries) {
      if (!countries.has(id)) countries.set(id, [])
      countries.get(id).push({geometry: feature.geometry, clip})
    }
  }
  return {
    land, countries,
    borders(played) {
      const key = [...played.keys()].join(',')
      return visible.map(({data, clip}) => ({geometry: data.borders(played, key), clip}))
    }
  }
}

// For tiles that lie entirely on the visible hemisphere, project
// cached unit vectors onto the camera axes instead of clipping every ring
// against the horizon and evaluating trigonometry for every vertex per frame.
const vectors = new WeakMap()
function unitVectors(points) {
  let line = vectors.get(points)
  if (line) return line
  const coords = []
  for (const [lon, lat] of points) {
    const cosLat = Math.cos(lat * DEG)
    const x = cosLat * Math.cos(lon * DEG)
    const y = cosLat * Math.sin(lon * DEG)
    const z = Math.sin(lat * DEG)
    // Normalizing points along a chord puts them on the great circle.
    // Keep each segment under .01 radians, including long tile edges.
    const i = coords.length - 3
    if (i >= 0) {
      const dx = x - coords[i], dy = y - coords[i+1], dz = z - coords[i+2]
      const n = Math.ceil(Math.sqrt(dx*dx + dy*dy + dz*dz) / .01)
      for (let j = 1; j < n; j++) {
        const a = coords[i] + dx*j/n, b = coords[i+1] + dy*j/n, c = coords[i+2] + dz*j/n
        const length = Math.sqrt(a*a + b*b + c*c)
        coords.push(a / length, b / length, c / length)
      }
    }
    coords.push(x, y, z)
  }
  line = Float64Array.from(coords)
  vectors.set(points, line)
  return line
}

// Find the closest point on a spherical boundary, including segment interiors.
// Comparing unit-vector dot products works across the date line and near poles.
function nearestBoundary(guess, rings) {
  const [px, py, pz] = unitVectors([guess])
  let best = -Infinity
  let nearest
  function consider(x, y, z) {
    const dot = px*x + py*y + pz*z
    if (dot > best) {
      best = dot
      nearest = [x, y, z]
    }
    return dot
  }
  for (const ring of rings) {
    const v = unitVectors(ring)
    let pa = consider(v[0], v[1], v[2])
    for (let i = 3; i < v.length; i += 3) {
      const ax = v[i-3], ay = v[i-2], az = v[i-1]
      const bx = v[i], by = v[i+1], bz = v[i+2]
      const pb = consider(bx, by, bz)
      const ab = ax*bx + ay*by + az*bz
      // Project the guess onto the plane of the arc. Positive weights
      // mean the closest direction lies between its endpoints.
      const u = pa - ab*pb, w = pb - ab*pa
      if (u > 0 && w > 0) {
        const x = u*ax + w*bx, y = u*ay + w*by, z = u*az + w*bz
        const length = Math.hypot(x, y, z)
        consider(x / length, y / length, z / length)
      }
      pa = pb
    }
  }
  const [x, y, z] = nearest
  return {
    km: EARTH_RADIUS_KM * Math.acos(clamp(best, -1, 1)),
    location: [Math.atan2(y, x) / DEG, Math.atan2(z, Math.hypot(x, y)) / DEG]
  }
}

if (typeof module !== 'undefined') module.exports = { nearestBoundary }

function tileProjection([lon, lat], [cx, cy], r) {
  const sin = Math.sin(lon * DEG), cos = Math.cos(lon * DEG)
  const xx = -r * sin, xy = r * cos
  const yx = r * Math.sin(lat * DEG) * cos, yy = r * Math.sin(lat * DEG) * sin
  const yz = -r * Math.cos(lat * DEG)
  return (geometry, path) => {
    function line(points) {
      const v = unitVectors(points)
      for (let i = 0; i < v.length; i += 3) {
        const x = cx + xx*v[i] + xy*v[i+1]
        const y = cy + yx*v[i] + yy*v[i+1] + yz*v[i+2]
        if (i === 0) path.moveTo(x, y)
        else path.lineTo(x, y)
      }
    }
    if (geometry.type === 'MultiLineString') {
      for (const points of geometry.coordinates) line(points)
    } else {
      for (const polygon of geometry.coordinates) {
        for (const ring of polygon) {
          line(ring)
          path.closePath()
        }
      }
    }
  }
}

function addPaperTexture() {
  const tile = document.createElement('canvas')
  const ctx = tile.getContext('2d')
  tile.width = 641
  tile.height = 557
  for (let i = 0; i < 170; i++) {
    ctx.fillStyle = 'rgba(212,239,255,' + (.16 + Math.random() * .59) + ')'
    ctx.beginPath()
    ctx.arc(Math.random()*tile.width, Math.random()*tile.height, .35 + Math.random()**4, 0, 2*Math.PI)
    ctx.fill()
  }
  document.querySelector('#sky').style.setProperty('--stars', 'url(' + tile.toDataURL() + ')')
  tile.width = tile.height = 180
  const pixels = ctx.createImageData(tile.width, tile.height)
  for (let i = 0; i < pixels.data.length; i += 4) {
    const n = Math.random() * 255
    pixels.data.set([n, n, n, 255], i)
  }
  ctx.putImageData(pixels, 0, 0)
  document.querySelector('#grain').style.backgroundImage = 'url(' + tile.toDataURL() + ')'
}

class Globe {
  constructor(canvas, data, onGuess) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')
    this.buffer = document.createElement('canvas').getContext('2d')
    this.projection = geo.geoOrthographic().precision(.2)
    this.grid = geo.geoGraticule().step([15, 15])()
    this.data = data
    this.islands = data.countries.filter(c => c.islandRadius)
    this.microstates = data.countries.filter(c => !c.islandRadius && c.area < 500)
    this.answers = []
    this.onGuess = onGuess
    this.marker = document.querySelector('#marker')
    this.errorMark = document.querySelector('#errorMark')
    this.reset()
    addPaperTexture()
    this.bindControls()
    new ResizeObserver(() => this.resize()).observe(canvas)
    this.resize()
  }

  resize() {
    this.w = this.canvas.clientWidth
    this.h = this.canvas.clientHeight
    const dock = document.querySelector('.dock')
    const room = this.h - dock.offsetHeight - parseFloat(getComputedStyle(dock).bottom)
    this.origin = [this.w / 2, room / 2]
    this.base = Math.max(1, Math.min(this.w, room) * .465)
    const sky = document.querySelector('#sky')
    sky.style.setProperty('--cy', this.origin[1] + 'px')
    sky.style.setProperty('--radius', this.base + 'px')
    // Supersample on standard displays and keep a bounded scratch surface
    // even on large, high-density screens.
    const dpr = Math.min(devicePixelRatio, 3)
    const extra = clamp(Math.sqrt(12000000 / (this.w * this.h)) / dpr, 1, 2)
    for (const [layer, ratio] of [[this.canvas, dpr], [this.buffer.canvas, dpr * extra]]) {
      layer.width = Math.round(this.w * ratio)
      layer.height = Math.round(this.h * ratio)
    }
    this.update()
  }

  get radius() { return this.base * this.zoom }

  reset() {
    this.flight = null
    this.center = [...HOME]
    this.zoom = 1
    if (this.origin) this.update()
  }

  orient() {
    this.projection.translate(this.origin).scale(this.radius)
      .rotate([-this.center[0], -this.center[1]])
  }

  project(location) {
    if (geo.geoDistance(this.center, location) > Math.PI / 2) return null
    return this.projection(location)
  }

  onScreen(point) {
    return point && point[0] >= 0 && point[0] <= this.w && point[1] >= 0 && point[1] <= this.h
  }

  move(from, to, factor = 1) {
    this.flight = null
    const [cx, cy] = this.origin
    const inside = Math.hypot(from[0] - cx, from[1] - cy) < this.radius
    const anchor = inside && this.projection.invert(from)
    const oldRadius = this.radius
    this.zoom = clamp(this.zoom * factor, 1, MAX_ZOOM)
    const u = (to[0] - cx) / this.radius
    const v = (cy - to[1]) / this.radius
    const z = Math.sqrt(Math.max(0, 1 - u*u - v*v))
    // Keep the point under the pointer fixed as a zoom or drag rotates
    // the sphere. Outside the limb, use the drag distance instead.
    const sinLat = anchor && Math.sin(anchor[1] * DEG)
    const span = Math.hypot(v, z)
    if (anchor && z > .05 && Math.abs(sinLat) < span) {
      const phi = Math.asin(sinLat / span) - Math.atan2(v, z)
      const delta = Math.atan2(u, z * Math.cos(phi) - v * Math.sin(phi))
      if (Math.abs(phi / DEG - this.center[1]) < 75 && Math.abs(phi) <= Math.PI / 2) {
        this.center = [wrap(anchor[0] - delta / DEG), phi / DEG]
      } else {
        this.drag(from, to, oldRadius)
      }
    } else {
      this.drag(from, to, oldRadius)
    }
    clearTimeout(this.settle)
    this.settle = setTimeout(() => {
      this.settle = null
      this.update()
    }, 170)
    this.update()
  }

  drag(from, to, radius) {
    const [lon, lat] = this.center
    const scale = radius * DEG
    this.center = [
      wrap(lon - (to[0] - from[0]) / (scale * Math.max(.28, Math.cos(lat * DEG)))),
      clamp(lat + (to[1] - from[1]) / scale, -90, 90)
    ]
  }

  flyTo(location) {
    const zoom = Math.min(this.zoom, 1.6)
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.center = location.slice()
      this.zoom = zoom
    } else {
      this.flight = { start: performance.now(), from: this.center, to: location, zoom, initial: this.zoom }
    }
  }

  update() {
    this.orient()
    if (this.request) return
    this.request = requestAnimationFrame(now => {
      this.request = null
      if (this.flight) {
        const { start, from, to, zoom, initial } = this.flight
        const t = clamp((now - start) / 540, 0, 1)
        const ease = t*t*(3 - 2*t)
        this.center = [wrap(from[0] + ease * wrap(to[0] - from[0])), from[1] + ease * (to[1] - from[1])]
        this.zoom = initial * (zoom / initial) ** ease
        if (t === 1) this.flight = null
        this.orient()
      }
      this.draw()
      if (this.flight) this.update()
    })
  }

  path(pieces) {
    const path = new Path2D()
    if (!pieces) return path
    // Grow small paths individually. Appending thousands of rings straight
    // into one large canvas path gets progressively slower in Chrome.
    for (const {geometry, clip} of pieces) {
      const piece = new Path2D()
      if (clip) geo.geoPath(this.projection, piece)(geometry)
      else this.tilePath(geometry, piece)
      path.addPath(piece)
    }
    return path
  }

  // Keep isolated islands visible without revealing any inland borders.
  dot(path, country, answered) {
    const size = country.islandRadius ?? Math.sqrt(country.area) / 111
    const radius = answered ? 2.5 : 1.4
    if (size * DEG * this.radius >= radius) return
    const xy = this.project(country.focus)
    if (!xy) return
    path.moveTo(xy[0] + radius, xy[1])
    path.arc(...xy, radius, 0, 2 * Math.PI, true)
  }

  // A tiny enclave can disappear between pixels once its neighbor is
  // colored. Keep an ivory patch on the land, using the very same path
  // for picking. On untouched land it blends into the blank globe.
  drawMicrostates(ctx) {
    this.openDots = new Map()
    const maxRadius = matchMedia('(pointer: coarse)').matches ? 11 : 7
    // Limit markers to 50 km when zoomed out so neighboring spots
    // such as Vatican City and San Marino stay distinct.
    const pixelsPerKm = this.radius / EARTH_RADIUS_KM
    const radius = Math.min(maxRadius, 50 * pixelsPerKm)
    for (const country of this.microstates) {
      if (this.played.has(country.id)) continue
      if (Math.sqrt(country.area / Math.PI) * pixelsPerKm >= radius) continue
      const xy = this.project(country.focus)
      if (!this.onScreen(xy)) continue
      const dot = new Path2D()
      dot.arc(...xy, radius, 0, Math.PI * 2)
      this.openDots.set(country.id, dot)
    }
    if (!this.openDots.size || !this.played.size) return
    ctx.save()
    ctx.clip(this.land, 'evenodd')
    ctx.fillStyle = '#fff1cf'
    for (const dot of this.openDots.values()) ctx.fill(dot)
    ctx.restore()
  }

  draw() {
    const moving = Boolean(this.settle || this.flight)
    this.canvas.classList.toggle('moving', moving)
    const extent = Math.asin(Math.min(1, Math.hypot(this.w / 2, this.h - this.origin[1]) / this.radius))
    this.projection.precision(moving ? .5 : .2).clipAngle(Math.min(90, extent / DEG + 1))
    // Once the whole viewport is inside the rim, no disc clipping is needed.
    const coversView = Math.sin(extent) < .935
    let index = 1
    if (moving && (this.radius < 1150 || extent >= 1.2)) index = 0
    if (extent < 1 && this.radius > (moving ? 3900 : 1700)) index = 2
    this.level = visibleGeography(this.data.levels[index], this, extent)
    const ctx = moving ? this.ctx : this.buffer
    const [cx, cy] = this.origin
    const r = this.radius
    const ratio = ctx.canvas.width / this.w
    ctx.setTransform(ratio, 0, 0, ctx.canvas.height / this.h, 0, 0)
    if (!coversView) ctx.clearRect(0, 0, this.w, this.h)
    const disc = new Path2D()
    disc.arc(cx, cy, r, 0, 2 * Math.PI)
    ctx.save()
    const ocean = ctx.createRadialGradient(cx - r*.28, cy - r*.34, 0, cx, cy, r)
    ocean.addColorStop(0, '#36a6bb')
    ocean.addColorStop(.65, '#1a809d')
    ocean.addColorStop(1, '#145a7b')
    ctx.fillStyle = ocean
    if (coversView) ctx.fillRect(0, 0, this.w, this.h)
    else {
      ctx.fill(disc)
      ctx.clip(disc)
    }
    ctx.lineJoin = ctx.lineCap = 'round'
    ctx.lineWidth = 1
    ctx.strokeStyle = '#d3f7ff32'
    const grid = new Path2D()
    geo.geoPath(this.projection, grid)(this.grid)
    ctx.stroke(grid)

    this.tilePath = tileProjection(this.center, this.origin, r)
    this.land = this.path(this.level.land)
    this.dots = new Path2D()
    for (const island of this.islands) this.dot(this.dots, island, false)
    ctx.fillStyle = '#fff1cf'
    ctx.fill(this.land, 'evenodd')
    ctx.fill(this.dots)

    this.played = new Map()
    for (const { country, correct } of this.answers) {
      const shape = this.path(this.level.countries.get(country.id))
      const dot = new Path2D()
      this.dot(dot, country, true)
      ctx.fillStyle = correct ? '#52d5a1' : '#ff8274'
      ctx.fill(shape, 'evenodd')
      ctx.fill(dot)
      this.played.set(country.id, { shape, dot })
    }
    this.drawMicrostates(ctx)
    // Only arcs shared by two different answered countries qualify.
    if (this.played.size > 1) {
      ctx.strokeStyle = '#153a4bb5'
      ctx.lineWidth = clamp(1 + Math.log2(this.zoom) * .14, 1, 2)
      ctx.stroke(this.path(this.level.borders(this.played)))
    }

    // Directional light, darkened limb and a fine atmospheric rim.
    const shade = ctx.createRadialGradient(cx - r*.32, cy - r*.38, r*.1, cx, cy, r)
    shade.addColorStop(0, '#fff9d814')
    shade.addColorStop(.53, '#08294400')
    shade.addColorStop(.85, '#04244224')
    shade.addColorStop(.98, '#05213b61')
    shade.addColorStop(1, '#06213c7a')
    ctx.fillStyle = shade
    if (coversView) ctx.fillRect(0, 0, this.w, this.h)
    else {
      ctx.fill(disc)
      const rim = ctx.createRadialGradient(cx, cy, r*.935, cx, cy, r)
      rim.addColorStop(0, '#90efff00')
      rim.addColorStop(.86, '#87e8ff36')
      rim.addColorStop(1, '#adf5ffbd')
      ctx.fillStyle = rim
      ctx.fill(disc)
    }
    ctx.restore()
    if (!moving) {
      const dst = this.ctx
      dst.resetTransform()
      dst.globalCompositeOperation = 'copy'
      dst.imageSmoothingQuality = 'high'
      dst.drawImage(ctx.canvas, 0, 0, this.canvas.width, this.canvas.height)
      dst.globalCompositeOperation = 'source-over'
      dst.setTransform(this.canvas.width / this.w, 0, 0, this.canvas.height / this.h, 0, 0)
    }
    if (this.feedback) this.drawFeedback()
    this.canvas.parentElement.classList.toggle('zoomed', this.zoom > 1)
    document.querySelector('#plus').disabled = this.zoom >= MAX_ZOOM
    document.querySelector('#minus').disabled = this.zoom <= 1
  }

  // A marker for an unanswered enclave takes precedence over the
  // surrounding answer, but only on land, never over water.
  canGuess(point) {
    if (Math.hypot(point[0] - this.origin[0], point[1] - this.origin[1]) > this.radius) return false
    // A tap can arrive before the last drag/zoom frame. Always pick against
    // the settled geometry at the current orientation, even for a quick tap.
    if (!this.land || this.settle || this.request) {
      clearTimeout(this.settle)
      this.settle = null
      this.draw()
    }
    const ctx = this.ctx
    ctx.save()
    ctx.resetTransform()
    const contains = (shape, dot) =>
      ctx.isPointInPath(shape, ...point, 'evenodd') || ctx.isPointInPath(dot, ...point)
    const land = ctx.isPointInPath(this.land, ...point, 'evenodd')
    const open = land && Array.from(this.openDots.values()).some(dot => ctx.isPointInPath(dot, ...point))
    let valid = land || ctx.isPointInPath(this.dots, ...point)
    if (valid && !open) {
      for (const { shape, dot } of this.played.values()) {
        if (contains(shape, dot)) { valid = false; break }
      }
    }
    ctx.restore()
    return valid
  }

  hit(country, point, touch) {
    const shape = this.path(this.level.countries.get(country.id))
    const ctx = this.ctx
    ctx.save()
    ctx.resetTransform()
    const dot = this.openDots.get(country.id)
    const inside = ctx.isPointInPath(shape, ...point, 'evenodd') ||
      (dot && ctx.isPointInPath(dot, ...point))
    const km = this.radius / EARTH_RADIUS_KM
    const margin = clamp((touch ? 10 : 5) - Math.sqrt(country.area) * km * .4, 0, km * (touch ? 130 : 95))
    ctx.lineJoin = 'round'
    ctx.lineWidth = margin * 2
    const close = margin > 0 && ctx.isPointInStroke(shape, ...point)
    ctx.restore()
    return inside || close
  }

  distanceTo(country, point) {
    // Score against the full-resolution country, including offscreen
    // territories. Decode only this country's pieces in unseen tiles.
    const rings = []
    for (const tile of this.data.levels.at(-1)) {
      const region = tile.topology.objects.regions.geometries.find(g => g.id === country.id)
      if (!region) continue
      const feature = tile.decoded?.countries.get(country.id) ?? geo.feature(tile.topology, region)
      for (const polygon of feature.geometry.coordinates) rings.push(...polygon)
    }
    return nearestBoundary(this.projection.invert(point), rings)
  }

  reveal(country, correct, point, nearest) {
    const guess = this.projection.invert(point)
    const focus = correct ? guess : nearest?.location ?? country.focus
    const xy = this.project(focus)
    if (!correct && (!this.onScreen(xy) || xy[1] > this.origin[1]*2 ||
        geo.geoDistance(this.center, focus) > 1.1)) this.flyTo(focus)
    this.feedback = { correct, guess, focus, showDistance: !!nearest }
    this.marker.textContent = (correct ? '✓ ' : '') + country.name
    this.marker.className = correct ? 'green reveal' : 'red reveal'
    this.update()
  }

  drawFeedback() {
    const { ctx, feedback, marker, errorMark } = this
    if (feedback.showDistance) {
      const path = new Path2D()
      geo.geoPath(this.projection, path)({ type: 'LineString', coordinates: [feedback.guess, feedback.focus] })
      ctx.save()
      ctx.setLineDash([6, 5])
      ctx.strokeStyle = '#102737'
      ctx.lineWidth = 4
      ctx.stroke(path)
      ctx.strokeStyle = '#fff9ee'
      ctx.lineWidth = 2
      ctx.stroke(path)
      ctx.restore()
    }
    const target = this.project(feedback.focus)
    const guess = this.project(feedback.guess)
    errorMark.hidden = feedback.correct || !this.onScreen(guess)
    if (!errorMark.hidden) {
      errorMark.style.left = guess[0] + 'px'
      errorMark.style.top = guess[1] + 'px'
    }
    marker.hidden = !this.onScreen(target)
    if (marker.hidden) return
    const [x, y] = target
    ctx.beginPath()
    ctx.arc(x, y, 9, 0, 2 * Math.PI)
    ctx.strokeStyle = '#102737'
    ctx.lineWidth = 4
    ctx.stroke()
    ctx.lineWidth = 2
    ctx.strokeStyle = '#fff'
    ctx.stroke()
    const half = marker.offsetWidth / 2
    const left = clamp(x, half + 5, this.w - half - 5)
    marker.style.left = left + 'px'
    marker.style.top = y + 'px'
    marker.style.setProperty('--arrow', (half + x - left) + 'px')
    marker.classList.toggle('below', y < marker.offsetHeight + 20)
  }

  clearFeedback() {
    if (!this.feedback) return
    this.feedback = null
    this.marker.hidden = this.errorMark.hidden = true
    this.update()
  }

  bindControls() {
    const { canvas } = this
    const zoom = factor => this.move(this.origin, this.origin, factor)
    document.querySelector('#plus').onclick = () => zoom(1.7)
    document.querySelector('#minus').onclick = () => zoom(1 / 1.7)
    document.querySelector('#fit').onclick = () => this.reset()
    canvas.addEventListener('wheel', e => {
      e.preventDefault()
      const p = [e.offsetX, e.offsetY]
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : 1)
      this.move(p, p, Math.exp(-clamp(delta * .0025, -.6, .6)))
    }, { passive: false })
    document.addEventListener('keydown', e => {
      if (document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return
      const arrows = { ArrowUp: [0, 65], ArrowDown: [0, -65], ArrowLeft: [65, 0], ArrowRight: [-65, 0] }
      if (e.key === '+' || e.key === '=') zoom(1.7)
      else if (e.key === '-') zoom(1 / 1.7)
      else if (e.key === 'Home') this.reset()
      else if (Object.hasOwn(arrows, e.key)) this.move(this.origin, this.origin.map((p, i) => p + arrows[e.key][i]))
      else return
      e.preventDefault()
    })

    const pointers = new Map()
    const position = e => [e.offsetX, e.offsetY]
    const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
    const gesture = () => {
      const [a, b] = pointers.values()
      if (!b) return { at: a, span: 1 }
      return { at: [(a[0]+b[0])/2, (a[1]+b[1])/2], span: Math.max(1, distance(a,b)) }
    }
    let tap
    canvas.onpointerdown = e => {
      if (e.button !== 0) return
      canvas.setPointerCapture(e.pointerId)
      pointers.set(e.pointerId, position(e))
      tap = pointers.size === 1 ? position(e) : null
    }
    canvas.onpointermove = e => {
      if (!pointers.has(e.pointerId)) return
      if (tap && distance(position(e), tap) < (e.pointerType === 'touch' ? 9 : 5)) return
      tap = null
      canvas.classList.add('dragging')
      const before = gesture()
      pointers.set(e.pointerId, position(e))
      const after = gesture()
      this.move(before.at, after.at, after.span / before.span)
    }
    canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = e => {
      if (!pointers.delete(e.pointerId)) return
      if (!pointers.size) canvas.classList.remove('dragging')
      if (tap && e.type === 'pointerup') this.onGuess(position(e), e.pointerType === 'touch')
      tap = null
    }
  }
}
