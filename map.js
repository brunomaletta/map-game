// All positions on the globe are longitude/latitude pairs in degrees.
// Projected paths use CSS pixels so drawing and picking share a coordinate system.
const MAX_ZOOM = 100
const EARTH_RADIUS_KM = 6371
const DEG = Math.PI / 180
const clamp = (n, min, max) => Math.max(min, Math.min(n, max))
const wrap = lon => ((lon + 180) % 360 + 360) % 360 - 180
const HOME = [13, 18]

// The usual island marker sits on the largest island. New Providence
// and Tarawa can disappear at lower detail. Keep them playable too,
// using each island's inscribed circle from Natural Earth, in degrees.
const extraIslands = {
  BS: {focus: [-77.471757, 25.030835], islandRadius: .03873},
  KI: {focus: [173.160243, 1.365425], islandRadius: .00886}
}

// Links made with the original world deck scored Western Sahara with
// Morocco. Combine only the affected tiles for review and PNG export.
function resultMap(data, game) {
  if (!game.legacyCountries) return data
  const levels = data.levels.map(tiles => tiles.map(tile => {
    const {center, topology} = tile
    const {regions} = topology.objects
    if (!regions.geometries.some(g => g.id === 'EH')) return tile
    const combined = regions.geometries.filter(g => g.id === 'MA' || g.id === 'EH')
    const geometries = regions.geometries.filter(g => !combined.includes(g))
    geometries.push({type: 'MultiPolygon', id: 'MA', arcs: combined.flatMap(g => g.arcs)})
    const objects = {...topology.objects, regions: {...regions, geometries}}
    return {center, topology: {...topology, objects}}
  }))
  return {...data, levels, countries: game.legacyCountries}
}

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

function* visibleTiles(tiles, view, extent) {
  // Cells span at most ten degrees. Eight degrees covers all four corners
  // regardless of latitude or orientation.
  const pad = 8 * DEG
  const margin = view.radius * pad
  for (const tile of tiles) {
    const distance = geo.geoDistance(view.center, tile.center)
    if (distance > extent + pad) continue
    const [x, y] = view.projection(tile.center)
    if (x < -margin || y < -margin || x > view.w + margin || y > view.h + margin) continue
    yield {tile, clip: distance + pad >= Math.PI / 2}
  }
}

function visibleGeography(tiles, view, extent) {
  const visible = []
  const land = []
  const countries = new Map()
  for (const {tile, clip} of visibleTiles(tiles, view, extent)) {
    const data = tile.decoded ??= geography(tile.topology)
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
    this.setData(data)
    this.answers = []
    this.review = false
    this.labels = []
    this.perfect = new Set()
    // Static exports only need the renderer, without controls or page changes.
    if (!onGuess) return
    this.onGuess = onGuess
    this.marker = document.querySelector('#marker')
    this.capitalPin = document.querySelector('#capitalPin')
    this.errorMark = document.querySelector('#errorMark')
    this.reset()
    addPaperTexture()
    this.bindControls()
    for (const layer of [canvas, this.buffer.canvas]) {
      layer.addEventListener('contextrestored', () => this.update())
    }
    new ResizeObserver(() => this.resize()).observe(canvas)
    // The photo replaces the prompt without resizing the canvas. Keep
    // the globe centered in the remaining space, including after rotation.
    new ResizeObserver(() => {
      if (this.data.physical || this.drawOverlay || document.body.classList.contains('trivia-mode')) this.resize()
    }).observe(document.querySelector('.dock'))
    this.resize()
  }

  setData(data) {
    this.data = data
    this.islands = data.countries.filter(c => c.islandRadius).flatMap(country => {
      const extra = extraIslands[country.id]
      return extra ? [country, {...country, ...extra}] : [country]
    })
    this.microstates = data.countries.filter(c => !c.islandRadius && c.area < (data.home ? 1200 : 500))
  }

  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight
    if (!w || !h) return
    this.w = w
    this.h = h
    const dock = document.querySelector('.dock')
    const room = this.h - dock.offsetHeight - parseFloat(getComputedStyle(dock).bottom)
    this.origin = [this.w / 2, room / 2]
    const [horizontal, vertical] = this.data.fit || [.465, .465]
    this.base = Math.max(1, Math.min(this.w * horizontal, room * vertical))
    const sky = document.querySelector('#sky')
    sky.style.setProperty('--cy', this.origin[1] + 'px')
    sky.style.setProperty('--radius', this.base + 'px')
    // Supersample on standard displays and keep a bounded scratch surface
    // even on large, high-density screens.
    const limit = Math.sqrt(12000000 / (w * h))
    const dpr = Math.min(devicePixelRatio, 3, limit)
    const detail = Math.min(dpr * 2, limit)
    // Setting either canvas dimension clears it, even for the same size.
    // Defer resizing the visible canvas until its replacement frame is ready.
    this.displayWidth = Math.round(w * dpr)
    this.displayHeight = Math.round(h * dpr)
    const layer = this.buffer.canvas
    const width = Math.round(w * detail), height = Math.round(h * detail)
    if (layer.width !== width) layer.width = width
    if (layer.height !== height) layer.height = height
    this.update()
  }

  get radius() { return this.base * this.zoom }

  reset() {
    this.flight = null
    this.center = [...(this.data.home || HOME)]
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
    // Keep the regional map within reach even after a long drag.
    if (this.data.bounds) {
      const [west,south,east,north] = this.data.bounds
      this.center[0] = clamp(this.center[0], west, east)
      this.center[1] = clamp(this.center[1], south, north)
      if (this.zoom === 1 && factor < 1) this.center = this.data.home.slice()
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

  flyTo(location, zoom = Math.min(this.zoom, 1.6)) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.center = location.slice()
      this.zoom = zoom
      this.flight = null
    } else {
      this.flight = { start: performance.now(), from: this.center, to: location, zoom, initial: this.zoom }
    }
    this.update()
  }

  update() {
    if (!this.origin) return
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

  // Small islands get a visible target over the ocean. Draw it before
  // land so that a nearby coast always retains its shape and ownership.
  drawIslands(ctx) {
    this.islandSpots = []
    const max = !this.onGuess ? 1.4 : matchMedia('(pointer: coarse)').matches ? 13 : 8
    const scale = this.radius * DEG
    const visible = this.islands.map(country => ({country, xy: this.project(country.focus)}))
      .filter(({xy}) => this.onScreen(xy))
    const answered = new Set(this.answers.map(a => a.country.id))
    ctx.save()
    for (const island of visible) {
      const { country, xy: [x, y] } = island
      if (answered.has(country.id)) continue
      const size = country.islandRadius * scale
      let radius = country.islandRadius < .5 ? Math.min(max, Math.max(4, scale * 1.5)) : 1.4
      if (size >= radius) continue
      // Leave a gap in dense chains, including next to a revealed island.
      for (const other of visible) {
        if (other === island) continue
        radius = Math.min(radius, Math.hypot(x - other.xy[0], y - other.xy[1]) * .46)
      }
      radius = Math.max(1.4, radius)
      if (size >= radius) continue
      this.islandSpots.push({country, x, y, radius})
      if (radius >= 3) {
        ctx.beginPath()
        ctx.arc(x, y, radius - .5, 0, 2 * Math.PI)
        ctx.fillStyle = '#fff1cf30'
        ctx.fill()
        ctx.strokeStyle = '#fff1cfa8'
        ctx.stroke()
      }
      ctx.beginPath()
      ctx.arc(x, y, Math.min(radius, 2.3), 0, 2 * Math.PI)
      ctx.fillStyle = '#fff1cf'
      ctx.fill()
    }
    ctx.restore()
  }

  // Match the visible ring exactly. Land always wins, and the nearest
  // center breaks ties if dots touch at the edge of the globe.
  islandAt(point) {
    let closest, best = Infinity
    for (const { country, x, y, radius } of this.islandSpots) {
      const distance = Math.hypot(x - point[0], y - point[1])
      if (distance <= radius && distance < best) {
        closest = country
        best = distance
      }
    }
    if (closest && !this.ctx.isPointInPath(this.land, ...point, 'evenodd')) return closest
  }

  answeredDot(path, country) {
    const size = country.islandRadius ?? Math.sqrt(country.area) / 111
    const radius = 2.5
    if (size * DEG * this.radius >= radius) return
    const xy = this.project(country.focus)
    if (!xy) return
    path.moveTo(xy[0] + radius, xy[1])
    path.arc(...xy, radius, 0, 2 * Math.PI, true)
  }

  // All answers already have a solid fill. Add the award stripes in one
  // pass without sharing a canvas-backed pattern between render targets.
  drawStripes(ctx, regions) {
    ctx.save()
    ctx.clip(regions, 'evenodd')
    const lines = new Path2D()
    for (let x = 0; x <= this.w + this.h; x += 12) {
      lines.moveTo(x, 0)
      lines.lineTo(x - this.h, this.h)
    }
    ctx.strokeStyle = '#ecff9b66'
    ctx.lineWidth = 3
    ctx.stroke(lines)
    ctx.restore()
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
    const radius = Math.min(maxRadius, (this.data.home ? 26 : 50) * pixelsPerKm)
    for (const country of this.microstates) {
      if (this.played.has(country.id)) continue
      if (Math.sqrt(country.area / Math.PI) * pixelsPerKm >= radius) continue
      const xy = this.project(country.focus)
      if (!this.onScreen(xy)) continue
      const dot = new Path2D()
      dot.arc(...xy, radius, 0, Math.PI * 2)
      this.openDots.set(country.id, dot)
    }
    if (!this.openDots.size || (!this.data.home && !this.played.size)) return
    ctx.save()
    ctx.fillStyle = '#fff1cf'
    const dots = new Path2D()
    for (const dot of this.openDots.values()) dots.addPath(dot)
    // Macao and Hong Kong are on a narrow coast. Keep the entire small
    // marker visible and playable even at whole-pixel touch coordinates.
    if (this.data.home) ctx.fill(dots)
    else {
      // Mask only the marker areas instead of clipping the entire globe.
      ctx.clip(dots)
      ctx.fill(this.land, 'evenodd')
    }
    ctx.restore()
  }

  draw() {
    // A pause between pointer events can outlast the wheel/drag timer.
    // Keep the same render mode until the player releases the globe.
    const moving = Boolean(this.settle || this.flight || this.canvas.classList.contains('dragging'))
    if (this.review) this.hideInspection()
    this.canvas.classList.toggle('moving', moving)
    if (!this.paint(moving)) return
    this.labels = []
    this.reviewShapes = null
    if (this.review && !moving) this.drawNames()
    if (this.feedback) this.drawFeedback()
    this.drawOverlay?.()
    this.canvas.parentElement.classList.toggle('zoomed', this.zoom > 1)
    document.querySelector('#plus').disabled = this.zoom >= MAX_ZOOM
    document.querySelector('#minus').disabled = this.zoom <= 1
  }

  paint(moving = false) {
    // The static picker thumbnails draw once at their native size. During
    // interaction, build the entire globe offscreen at display resolution.
    // Reuse the upper left of the supersampling buffer to avoid allocating
    // or downsampling a second full-size image on every pointer move.
    const dst = this.ctx
    const ctx = moving && !this.onGuess ? dst : this.buffer
    if (dst.isContextLost?.() || ctx.isContextLost?.()) return false
    const width = this.displayWidth ?? this.canvas.width
    const height = this.displayHeight ?? this.canvas.height
    const sw = moving ? width : ctx.canvas.width
    const sh = moving ? height : ctx.canvas.height
    ctx.setTransform(sw / this.w, 0, 0, sh / this.h, 0, 0)
    ctx.save()
    try {
      if (sw < ctx.canvas.width || sh < ctx.canvas.height) {
        ctx.beginPath()
        ctx.rect(0, 0, this.w, this.h)
        ctx.clip()
      }
      this.paintGlobe(ctx, moving)
    } finally {
      ctx.restore()
    }
    if (ctx === dst) return true
    if (ctx.isContextLost?.() || dst.isContextLost?.()) return false
    if (this.canvas.width !== width) this.canvas.width = width
    if (this.canvas.height !== height) this.canvas.height = height
    dst.resetTransform()
    dst.globalCompositeOperation = 'copy'
    dst.imageSmoothingEnabled = !moving
    dst.imageSmoothingQuality = 'high'
    dst.drawImage(ctx.canvas, 0, 0, sw, sh, 0, 0, width, height)
    dst.globalCompositeOperation = 'source-over'
    dst.setTransform(width / this.w, 0, 0, height / this.h, 0, 0)
    return true
  }

  paintGlobe(ctx, moving) {
    const extent = Math.asin(Math.min(1, Math.hypot(this.w / 2, this.h - this.origin[1]) / this.radius))
    this.projection.precision(moving ? .5 : .2).clipAngle(Math.min(90, extent / DEG + 1))
    // Once the whole viewport is inside the rim, no disc clipping is needed.
    const coversView = Math.sin(extent) < .935
    let index = 1
    if (moving && (this.radius < 1150 || extent >= 1.2)) index = 0
    if (extent < 1 && this.radius > (moving ? 3900 : 1700)) index = 2
    this.level = visibleGeography(this.data.levels[index], this, extent)
    const [cx, cy] = this.origin
    const r = this.radius
    if (!coversView) ctx.clearRect(0, 0, this.w, this.h)
    const disc = new Path2D()
    disc.arc(cx, cy, r, 0, 2 * Math.PI)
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
    this.drawIslands(ctx)
    ctx.fillStyle = '#fff1cf'
    ctx.fill(this.land, 'evenodd')

    this.played = new Map()
    if (!this.data.physical) this.paintCountries(ctx, moving)
    // A country can span several drawing tiles. Filling without a stroke
    // hides internal tile edges and keeps the water layer above the clue.
    if (this.highlight) {
      ctx.fillStyle = '#ffb732'
      ctx.fill(this.path(this.level.countries.get(this.highlight.id)), 'evenodd')
    }
    this.paintWater(ctx, ocean, extent, moving)
    if (this.data.physical) paintFeatures(this, ctx, moving)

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
  }

  // Inland water stays visible over country fills and below the current
  // feature reveal. The underlying reference map never depends on the clue.
  paintWater(ctx, ocean, extent, moving) {
    const lakes = [], rivers = []
    const r = this.radius
    const detail = r < (moving ? 1100 : 520) ? 0 : r < (moving ? 3500 : 1600) ? 1 : 2
    for (const {tile, clip} of visibleTiles(waterLevels[detail], this, extent)) {
      const {topology} = tile
      if (topology.objects.lakes) {
        const geometry = tile.lakes ??= geo.feature(topology, topology.objects.lakes).geometry
        lakes.push({geometry, clip})
      }
      if (this.data.physical && topology.objects.rivers) {
        const geometry = tile.rivers ??= geo.feature(topology, topology.objects.rivers).geometry
        rivers.push({geometry, clip})
      }
    }
    this.lakes = this.path(lakes)
    ctx.save()
    if (this.data.home) ctx.clip(this.land, 'evenodd')
    if (rivers.length) {
      ctx.strokeStyle = '#2489a5'
      ctx.lineWidth = clamp(.7 + Math.log2(r / 300) * .22, .55, 2.2)
      ctx.stroke(this.path(rivers))
    }
    ctx.fillStyle = ocean
    ctx.fill(this.lakes, 'evenodd')
    ctx.restore()
  }

  paintCountries(ctx, moving) {
    let stripes
    for (const { country, correct, color } of this.answers) {
      const pieces = this.level.countries.get(country.id)
      const shape = this.path(pieces)
      const dot = new Path2D()
      this.answeredDot(dot, country)
      if (extraIslands[country.id]) this.answeredDot(dot, extraIslands[country.id])
      const perfect = this.perfect.has(country.region)
      ctx.fillStyle = color ?? (perfect ? '#b2f55b' : correct ? '#52d5a1' : '#ff8274')
      ctx.fill(shape, 'evenodd')
      ctx.fill(dot)
      this.played.set(country.id, { shape, dot })
      if (perfect && pieces && !moving) {
        stripes ??= new Path2D()
        stripes.addPath(shape)
      }
    }
    if (stripes) this.drawStripes(ctx, stripes)
    this.drawMicrostates(ctx)
    // Only arcs shared by two different answered countries qualify.
    if (this.played.size > 1) {
      ctx.strokeStyle = '#153a4bb5'
      ctx.lineWidth = clamp(1 + Math.log2(this.zoom) * .14, 1, 2)
      ctx.stroke(this.path(this.level.borders(this.played)))
    }
  }

  // The deck is in descending area order, so broad labels get space first.
  // Only label the visible hemisphere and reserve room around each name.
  drawNames() {
    const ctx = this.ctx
    this.reviewShapes = new Map(this.played)
    const controls = this.canvas.parentElement.querySelector('aside')
    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    ctx.fillStyle = '#fffefa'
    ctx.strokeStyle = '#092838e6'
    ctx.lineWidth = 3.2
    const r = this.radius
    const cards = this.data.physical ? this.answers.map(a => a.country) : this.data.countries
    const centers = cards.map(country => ({country, point: this.project(country.focus)}))
      .filter(({point}) => this.onScreen(point))
    for (const {country, point} of centers) {
      const [x, y] = point
      const distance = Math.hypot(x - this.origin[0], y - this.origin[1])
      if (distance > r * .947) continue
      const size = this.data.physical ? 18 * this.zoom : Math.sqrt(country.area) * r / EARTH_RADIUS_KM
      const small = size < 30
      if (size < Math.min(30, r * .14) && this.zoom < 3.5) continue
      const font = clamp(Math.round(size / 6), r < 180 ? 10 : 12, 15)
      ctx.font = '650 ' + font + 'px Outfit, sans-serif'
      const half = ctx.measureText(country.name).width / 2
      if (this.zoom < 3.5 && half * 2 > size * (r < 180 ? 2 : 1.22)) continue
      const options = [[x, y]]
      if (this.zoom >= 3.5) {
        // Try either side of small islands before writing on top of them.
        if (small || size < half) options.pop()
        options.push([x + half + 10, y], [x - half - 10, y], [x, y - 16], [x, y + 16])
      }
      const spot = options.find(([cx, cy]) => {
        if (cx - half < 4 || cx + half > this.w - 4 || cy < 10 || cy > 2 * this.origin[1] - 10) return false
        if (cx + half > controls.offsetLeft - 6 && cy > controls.offsetTop - 12) return false
        // A displaced label shouldn't intercept taps at a neighbor's center.
        if ((cx !== x || cy !== y) && centers.some(other => other.country !== country &&
            Math.abs(other.point[0] - cx) < half + 3 && Math.abs(other.point[1] - cy) < font / 2 + 3)) return false
        return !this.labels.some(l => Math.abs(l.x - cx) < l.half + half + 8 && Math.abs(l.y - cy) < font + 6)
      })
      if (!spot) continue
      const [cx, cy] = spot
      this.labels.push({ x: cx, y: cy, half, height: font, country })
      ctx.strokeText(country.name, cx, cy)
      ctx.fillText(country.name, cx, cy)
    }
    ctx.restore()
  }

  hideInspection() {
    this.inspected = null
    this.marker.hidden = this.capitalPin.hidden = true
  }

  // Reuse answered paths. On an early finish, build the remaining paths
  // lazily for inspection, never while the player is dragging the globe.
  inspect(point) {
    if (!this.review || this.flight || this.settle || this.request || !this.reviewShapes) return
    const label = this.labels.find(l => Math.abs(point[0] - l.x) <= l.half && Math.abs(point[1] - l.y) <= l.height / 2)
    if (this.data.physical) return inspectFeature(this, label, point)
    const ctx = this.ctx
    ctx.save()
    ctx.resetTransform()
    if (!label && ctx.isPointInPath(this.lakes, ...point, 'evenodd')) {
      ctx.restore()
      return this.hideInspection()
    }
    // A small island's label can be beside it, over open water.
    const country = label?.country || this.islandAt(point) || this.data.countries.findLast(c => {
      const pieces = this.level.countries.get(c.id)
      if (!this.reviewShapes.has(c.id)) {
        if (!pieces && !this.openDots.has(c.id)) return false
        const dot = this.openDots.get(c.id) || this.played.get(c.id)?.dot || new Path2D()
        this.reviewShapes.set(c.id, { shape: this.path(pieces), dot })
      }
      const { shape, dot } = this.reviewShapes.get(c.id)
      return ctx.isPointInPath(dot, ...point) || ctx.isPointInPath(shape, ...point, 'evenodd')
    })
    ctx.restore()
    if (!country) return this.hideInspection()
    // Keep the tooltip near the pointer even if the capital is offscreen.
    // The map only moves on a drag or an explicit region selection.
    if (this.inspected !== country) {
      this.inspected = country
      this.marker.className = 'inspection'
      this.marker.hidden = false
      this.marker.textContent = country.name
      appendMandarin(this.marker, country.chinese)
      const city = element('span', 'review-capital', country.capital)
      if (country.capital !== country.name) appendMandarin(city, country.capitalChinese)
      this.marker.append(city)
      const pin = this.project(country.capitalLocation)
      this.capitalPin.hidden = !this.onScreen(pin)
      if (!this.capitalPin.hidden) {
        this.capitalPin.style.left = pin[0] + 'px'
        this.capitalPin.style.top = pin[1] + 'px'
      }
    }
    this.placeMarker(...point)
  }

  // Unanswered markers take precedence within their visible area.
  canGuess(point) {
    if (Math.hypot(point[0] - this.origin[0], point[1] - this.origin[1]) > this.radius) return false
    if (this.data.physical) return true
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
    const open = (land || !!this.data.home) && Array.from(this.openDots.values()).some(dot => ctx.isPointInPath(dot, ...point))
    let valid = !ctx.isPointInPath(this.lakes, ...point, 'evenodd') && (land || open || !!this.islandAt(point))
    if (valid && !open) {
      for (const { shape, dot } of this.played.values()) {
        if (contains(shape, dot)) { valid = false; break }
      }
    }
    ctx.restore()
    return valid
  }

  hit(country, point) {
    const shape = this.path(this.level.countries.get(country.id))
    const ctx = this.ctx
    ctx.save()
    ctx.resetTransform()
    // Only the country and its small playable marker earn a hit. An
    // invisible margin around a border would turn nearby misses into hits.
    const dot = this.openDots.get(country.id)
    const inside = ctx.isPointInPath(shape, ...point, 'evenodd') && !ctx.isPointInPath(this.lakes, ...point, 'evenodd')
    const dotHit = dot && ctx.isPointInPath(dot, ...point)
    const island = !inside && country.islandRadius && this.islandAt(point)
    ctx.restore()
    // A hit returns the location to score. Snap only the enlarged part of
    // a tiny target to its center, so a tap on the ring isn't miles offshore.
    if (inside) return this.projection.invert(point)
    if (dotHit) return country.focus
    return island?.id === country.id ? island.focus : null
  }

  distanceTo(country, location) {
    // Score against the full-resolution country, including offscreen
    // territories. Decode only this country's pieces in unseen tiles.
    const rings = []
    for (const tile of this.data.levels.at(-1)) {
      const region = tile.topology.objects.regions.geometries.find(g => g.id === country.id)
      if (!region) continue
      const feature = tile.decoded?.countries.get(country.id) ?? geo.feature(tile.topology, region)
      for (const polygon of feature.geometry.coordinates) rings.push(...polygon)
    }
    return nearestBoundary(location, rings)
  }

  reveal(answer, guess, nearest) {
    const {country, correct, bonus} = answer
    if (this.data.physical) {
      const focus = nearest.location
      this.feedback = {feature: country, correct, guess, focus, showDistance: !correct}
      this.marker.textContent = country.name
      this.marker.className = correct ? 'green feature-tag' : 'red feature-tag'
      // Leave space between a close miss and the target on small screens.
      const detail = correct ? 0 : Math.min(MAX_ZOOM, 42 * EARTH_RADIUS_KM / (this.base * nearest.km))
      this.flyTo(focus, Math.max(featureZoom(country), detail))
      return
    }
    const capital = bonus != null
    const focus = capital ? country.capitalLocation : correct ? guess : nearest?.location ?? country.focus
    const xy = this.project(focus)
    if (!correct && (!this.onScreen(xy) || xy[1] > this.origin[1]*2 ||
        geo.geoDistance(this.center, focus) > 1.1)) this.flyTo(focus)
    this.feedback = { correct, guess, focus, capital, showDistance: !!nearest || capital }
    this.marker.textContent = capital ? '★ ' + country.capital : (correct ? '✓ ' : '') + country.name
    appendMandarin(this.marker, country.chinese)
    this.marker.className = capital ? 'gold reveal' : correct ? 'green reveal' : 'red reveal'
    this.update()
  }

  drawFeedback() {
    const { ctx, feedback, marker, errorMark } = this
    const target = this.project(feedback.focus)
    const guess = this.project(feedback.guess)
    const visible = this.onScreen(target)
    if (feedback.showDistance && (!feedback.capital || visible)) {
      const path = new Path2D()
      geo.geoPath(this.projection, path)({ type: 'LineString', coordinates: [feedback.guess, feedback.focus] })
      ctx.save()
      ctx.setLineDash([6, 5])
      ctx.strokeStyle = '#102737'
      ctx.lineWidth = 4
      ctx.stroke(path)
      ctx.strokeStyle = feedback.capital ? '#ffce58' : '#fff9ee'
      ctx.lineWidth = 2
      ctx.stroke(path)
      ctx.restore()
    }
    errorMark.hidden = feedback.correct || !this.onScreen(guess)
    if (!errorMark.hidden) {
      errorMark.style.left = guess[0] + 'px'
      errorMark.style.top = guess[1] + 'px'
    }
    marker.hidden = !visible
    const ring = feedback.capital ? guess : target
    if (this.onScreen(ring)) {
      ctx.beginPath()
      ctx.arc(...ring, 9, 0, 2 * Math.PI)
      ctx.strokeStyle = '#102737'
      ctx.lineWidth = 4
      ctx.stroke()
      ctx.lineWidth = 2
      ctx.strokeStyle = '#fff'
      ctx.stroke()
    }
    if (!visible) return
    if (feedback.capital) {
      ctx.beginPath()
      ctx.arc(...target, 5, 0, 2 * Math.PI)
      ctx.fillStyle = '#ffce58'
      ctx.fill()
      ctx.strokeStyle = '#102737'
      ctx.lineWidth = 2
      ctx.stroke()
    }
    this.placeMarker(...target)
  }

  placeMarker(x, y) {
    const marker = this.marker
    const half = marker.offsetWidth / 2
    const height = marker.offsetHeight
    const bottom = this.origin[1] * 2
    const side = this.review && y < height + 20 && y + height + 20 > bottom
    // Short phone layouts can leave too little room between the header
    // and the legend for a bilingual tooltip above or below the tap.
    const center = side ? x + (x > this.w / 2 ? -1 : 1) * (half + 15) : x
    const left = clamp(center, half + 5, this.w - half - 5)
    const top = side ? clamp(y - height / 2, 5, bottom - height - 5) : y
    const coversPin = !this.capitalPin.hidden && Math.abs(this.capitalPin.offsetLeft - left) < half + 6 &&
      this.capitalPin.offsetTop < y - 8 && this.capitalPin.offsetTop > y - height - 20
    marker.classList.toggle('beside', side)
    marker.classList.toggle('below', !side && (y < height + 20 || (coversPin && y + height + 20 < bottom)))
    marker.style.left = left + 'px'
    marker.style.top = top + 'px'
    marker.style.setProperty('--arrow', (half + x - left) + 'px')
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
      if (e.target.closest('input,textarea,select') || (this.drawOverlay && !document.querySelector('#panorama').hidden)) return
      if (document.querySelector('dialog:modal') || e.metaKey || e.ctrlKey || e.altKey) return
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
    canvas.onpointerleave = e => {
      if (this.review && e.pointerType === 'mouse') this.hideInspection()
    }
    canvas.onpointerdown = e => {
      if (e.button !== 0) return
      canvas.setPointerCapture(e.pointerId)
      pointers.set(e.pointerId, position(e))
      tap = pointers.size === 1 ? position(e) : null
    }
    canvas.onpointermove = e => {
      if (!pointers.has(e.pointerId)) {
        if (this.review && e.pointerType === 'mouse') this.inspect(position(e))
        return
      }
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
      if (!pointers.size && canvas.classList.contains('dragging')) {
        canvas.classList.remove('dragging')
        if (!this.settle) this.update()
      }
      if (tap && e.type === 'pointerup') {
        if (this.review) this.inspect(position(e))
        else this.onGuess(position(e))
      }
      tap = null
    }
  }
}
