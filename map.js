// Natural Earth geometry is stored in projected units of 500 m at map scale.
// Drawing and hit testing share the same camera. Only the merged coastline
// and already scored answers are painted. No hover geometry is exposed.
const MAX_ZOOM = 100
const clamp = (n, min, max) => Math.max(min, Math.min(n, max))

function graticule() {
  // Half-width and distance from the equator every 5° on the Robinson map.
  const radii = [34012,33964,33855,33672,33406,33093,32651,32063,31345,30481,
    29519,28400,27162,25839,24441,22897,21131,19461,18101]
  const heights = [0,1070,2139,3209,4278,5348,6417,7487,8553,9610,
    10654,11677,12672,13633,14551,15415,16205,16838,17250]
  const lines = new Path2D()
  for (let j = -18; j <= 18; j += 3) {
    const y = Math.sign(j) * heights[Math.abs(j)]
    lines.moveTo(-75000, y)
    lines.lineTo(75000, y)
  }
  for (let i = -24; i <= 24; i++) {
    lines.moveTo(radii[18] * i / 12, -17250)
    for (let j = -17; j <= 18; j++) {
      lines.lineTo(radii[Math.abs(j)] * i / 12, Math.sign(j) * heights[Math.abs(j)])
    }
  }
  return lines
}

function addPaperTexture() {
  const tile = document.createElement('canvas')
  tile.width = tile.height = 180
  const ctx = tile.getContext('2d')
  const pixels = ctx.createImageData(tile.width, tile.height)
  for (let i = 0; i < pixels.data.length; i += 4) {
    const n = Math.random() * 255
    pixels.data.set([n, n, n, 255], i)
  }
  ctx.putImageData(pixels, 0, 0)
  document.querySelector('#grain').style.backgroundImage = 'url(' + tile.toDataURL() + ')'
}

class WorldMap {
  constructor(canvas, land, data, onGuess) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')
    this.land = land.getContext('2d')
    this.coast = new Path2D(data.coast)
    this.detail = new Path2D(data.detail)
    this.grid = graticule()
    this.shapes = new Map(data.countries.map(c => [c.id, new Path2D(c.path)]))
    this.answers = []
    this.zoom = 1
    this.center = [0, -2400]
    this.onGuess = onGuess
    this.marker = document.querySelector('#marker')
    this.errorMark = document.querySelector('#errorMark')
    addPaperTexture()
    this.bindControls()
    new ResizeObserver(() => this.resize()).observe(canvas)
    this.resize()
  }

  resize() {
    this.w = this.canvas.clientWidth
    this.h = this.canvas.clientHeight
    this.dpr = Math.min(window.devicePixelRatio, 2)
    for (const layer of [this.canvas, this.land.canvas]) {
      layer.width = Math.round(this.w * this.dpr)
      layer.height = Math.round(this.h * this.dpr)
    }
    const dock = document.querySelector('.dock')
    const reserved = dock.offsetHeight + parseFloat(getComputedStyle(dock).bottom)
    this.mapHeight = Math.max(100, this.h - reserved)
    this.base = Math.min(this.w / 70500, this.mapHeight / 30500)
    this.update()
  }

  get scale() { return this.zoom * this.base }
  get origin() { return [this.w / 2, this.mapHeight / 2] }

  project([x, y]) {
    return [this.w / 2 + (x - this.center[0]) * this.scale,
      this.mapHeight / 2 + (y - this.center[1]) * this.scale]
  }

  unproject([x, y]) {
    return [(x - this.w / 2) / this.scale + this.center[0],
      (y - this.mapHeight / 2) / this.scale + this.center[1]]
  }

  reset() {
    this.zoom = 1
    this.center = [0, -2400]
    this.update()
  }

  move(from, to, factor = 1) {
    const before = this.unproject(from)
    this.zoom = clamp(this.zoom * factor, 1, MAX_ZOOM)
    if (this.zoom === 1) return this.reset()
    const after = this.unproject(to)
    this.center = this.center.map((v, i) => v + before[i] - after[i])
    // Drawing complex coastline strokes is expensive while moving. Paint
    // the raised edge once the camera comes to rest.
    clearTimeout(this.settle)
    this.settle = setTimeout(() => {
      this.settle = null
      this.update()
    }, 110)
    this.update()
  }

  update(cameraChanged = true) {
    // Keep the land layer when painting a guess or clearing a marker.
    if (cameraChanged) this.landDirty = true
    this.center[0] = clamp(this.center[0], -34012, 34012)
    this.center[1] = clamp(this.center[1], -16600, 12000)
    if (!this.request) {
      this.request = requestAnimationFrame(() => {
        this.request = null
        this.draw()
      })
    }
  }

  prepare(ctx) {
    const { dpr, scale } = this
    const [x, y] = this.project([0, 0])
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, this.w, this.h)
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(scale, scale)
  }

  drawLand() {
    const { land: ctx, scale, zoom } = this
    this.prepare(ctx)
    ctx.lineJoin = ctx.lineCap = 'round'
    ctx.lineWidth = 1 / scale
    const gridInk = ctx.createLinearGradient(0, -17300, 0, 17300)
    gridInk.addColorStop(0, '#d3f7ff00')
    gridInk.addColorStop(.1, '#d3f7ff20')
    gridInk.addColorStop(.8, '#d3f7ff20')
    gridInk.addColorStop(1, '#d3f7ff00')
    ctx.strokeStyle = gridInk
    ctx.stroke(this.grid)
    if (zoom <= 2) this.drawWaves(ctx)

    const coast = zoom > 2.5 ? this.detail : this.coast
    // Shallow water, a small raised edge and a light paper surface.
    if (!this.settle) {
      const weight = Math.min(1, scale * 65)
      for (const [width, color] of [[8, '#80e4dc30'], [3.8, '#9ce6db89']]) {
        ctx.lineWidth = width * weight / scale
        ctx.strokeStyle = color
        ctx.stroke(coast)
      }
    }
    ctx.save()
    ctx.translate(0, Math.min(2.2 / scale, 145))
    ctx.fillStyle = '#c6af83'
    ctx.fill(coast, 'evenodd')
    ctx.restore()
    ctx.fillStyle = '#f9efcf'
    ctx.fill(coast, 'evenodd')
    ctx.restore()
    this.landDirty = false
  }

  draw() {
    if (this.landDirty) this.drawLand()
    const { ctx, scale, zoom } = this
    this.prepare(ctx)
    for (const { country, correct } of this.answers) {
      const shape = this.shapes.get(country.id)
      ctx.fillStyle = correct ? '#52d5a1' : '#ff8274'
      ctx.fill(shape, 'evenodd')
      if (Math.sqrt(country.area) * scale < 2.5) {
        ctx.beginPath()
        ctx.arc(...country.focus, 2.5 / scale, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.restore()
    if (this.feedback) this.drawFeedback()
    this.canvas.parentElement.classList.toggle('zoomed', zoom > 1)
    document.querySelector('#plus').disabled = zoom === MAX_ZOOM
    document.querySelector('#minus').disabled = zoom === 1
  }

  drawWaves(ctx) {
    if (this.w < 600) return
    ctx.save()
    ctx.globalAlpha = Math.max(0, 2 - this.zoom) * .36
    ctx.strokeStyle = '#b2e4ed'
    ctx.lineWidth = 1.5
    for (const [x, y] of [[-27800,-5600],[-25500,5800],[-7000,-6400],
      [-4600,5300],[14900,6450],[30100,-4320],[20100,10150],[-18800,9000]]) {
      ctx.save()
      ctx.translate(x, y)
      ctx.scale(1 / this.scale, 1 / this.scale)
      ctx.beginPath()
      for (let i = 0; i < 2; i++) {
        ctx.moveTo(-13 + i * 5, i * 5)
        for (let j = 0; j < 3 - i; j++) {
          const left = -13 + i * 5 + j * 9
          ctx.bezierCurveTo(left + 3, i * 5 + 3, left + 6, i * 5 + 3, left + 9, i * 5)
        }
      }
      ctx.stroke()
      ctx.restore()
    }
    ctx.restore()
  }

  hit(country, point, touch) {
    const ctx = this.ctx
    const shape = this.shapes.get(country.id)
    ctx.save()
    ctx.resetTransform()
    const inside = ctx.isPointInPath(shape, ...point, 'evenodd')
    // Only small targets get extra room. Cap the geographic allowance so
    // even a tiny screen can't turn a far-away guess into a correct answer.
    const radius = (touch ? 10 : 5) / this.scale
    const margin = clamp(radius - Math.sqrt(country.area) * .8, 0, touch ? 260 : 190)
    ctx.lineJoin = 'round'
    ctx.lineWidth = 2 * margin
    const close = margin > 0 && ctx.isPointInStroke(shape, ...point)
    ctx.restore()
    return inside || close
  }

  reveal(country, correct, point) {
    const focus = correct ? point : country.focus
    const [x, y] = this.project(focus)
    if (!correct && (x < 20 || x > this.w - 20 || y < 20 || y > this.mapHeight - 20)) {
      this.reset()
    }
    this.feedback = { correct, point, focus }
    this.marker.textContent = (correct ? '✓ ' : '') + country.name
    this.marker.className = correct ? 'green reveal' : 'red reveal'
    this.marker.hidden = false
    this.errorMark.hidden = correct
    this.update(false)
  }

  drawFeedback() {
    const { ctx, feedback, marker, errorMark } = this
    const [x, y] = this.project(feedback.focus)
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
    if (!feedback.correct) {
      const [px, py] = this.project(feedback.point)
      errorMark.style.left = px + 'px'
      errorMark.style.top = py + 'px'
    }
  }

  clearFeedback() {
    if (!this.feedback) return
    this.feedback = null
    this.marker.hidden = this.errorMark.hidden = true
    this.update(false)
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
      else if (Object.hasOwn(arrows, e.key)) this.move([0, 0], arrows[e.key])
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
      if (tap && e.type === 'pointerup') this.onGuess(this.unproject(position(e)), e.pointerType === 'touch')
      tap = null
    }
  }
}
