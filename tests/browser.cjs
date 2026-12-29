// Optional integration tests using a local Chrome install and playwright-core.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const { resolve } = require('node:path')

const url = pathToFileURL(resolve(process.argv[2] || __dirname + '/../index.html')).href
const errors = []

async function openGame(browser, options) {
  const page = await browser.newPage(options)
  page.setDefaultTimeout(10000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', r => {
    if (/^https?:/.test(r.url())) errors.push('Unexpected network request ' + r.url())
  })
  await page.goto(url)
  await page.waitForFunction(() => map.land && document.fonts.status === 'loaded')
  return page
}

// Use real whole-pixel input. The exact geographic center of Vatican
// City can be clickable even when every neighboring screen pixel is Italy.
async function checkEnclaves(page, touch) {
  const tap = async (coords, offset = 0) => {
    const [x, y] = await page.evaluate(coords => {
      const [x, y] = map.project(coords)
      return [Math.round(x), Math.round(y + map.canvas.getBoundingClientRect().top)]
    }, coords)
    if (touch) await page.touchscreen.tap(x + offset, y)
    else await page.mouse.click(x + offset, y)
  }
  const ready = () => page.waitForFunction(() => !feedbackTimer && !map.request && !map.settle)
  await ready()
  await page.evaluate(() => {
    start(world.countries)
    const order = ['IT', 'VA', 'SM', 'FR']
    const rank = c => order.includes(c.id) ? order.indexOf(c.id) : order.length
    round.queue.sort((a, b) => rank(a) - rank(b))
    next()
  })
  await ready()
  // Test both a correct Italy on desktop and a missed Italy on touch.
  await tap(touch ? [2, 47] : [12.6, 42.8])
  await ready()
  assert.equal(await page.textContent('#country'), 'Vatican City')
  assert.equal(await page.textContent('#found'), touch ? '0' : '1')
  await page.evaluate(touch => {
    map.center = [12.47, 41.912]
    map.zoom = touch ? 12 : 100
    map.update()
  }, touch)
  await ready()
  await tap([12.96, 42.03]) // Italy outside the spot
  await tap([11.8, 41.6]) // water
  assert.equal(await page.evaluate(() => round.answers.length), 1)
  const vatican = [12.453375, 41.903333]
  await tap(vatican, touch ? 8 : 4)
  await ready()
  assert.equal(await page.textContent('#country'), 'San Marino')
  assert.equal(await page.textContent('#found'), touch ? '1' : '2')
  await tap(vatican)
  assert.equal(await page.evaluate(() => round.answers.length), 2)
  await page.evaluate(() => {
    map.center = [12.47, 43.1]
    map.zoom = 12
    map.update()
  })
  await ready()
  await tap([12.44, 43.932], touch ? 8 : 4)
  assert.equal(await page.textContent('#found'), touch ? '2' : '3')
  console.log('Passed Vatican City and San Marino with ' + (touch ? 'touch' : 'mouse'))
}

async function checkIslands(page, touch) {
  const ready = () => page.waitForFunction(() => !feedbackTimer && !map.request && !map.settle)
  await ready()
  await page.evaluate(() => {
    start(world.countries)
    round.queue.sort((a,b) => +(b.id === 'TV') - +(a.id === 'TV'))
    next()
    map.center = round.target.focus
    map.zoom = 5
    map.update()
  })
  await ready()
  const [x, y] = await page.evaluate(() => [map.origin[0], map.origin[1] + map.canvas.getBoundingClientRect().top])
  const tap = dx => touch ? page.touchscreen.tap(x + dx, y) : page.mouse.click(x + dx, y)
  await tap(touch ? 16 : 11)
  assert.equal(await page.evaluate(() => round.answers.length), 0)
  await tap(touch ? 11 : 6)
  await ready()
  assert.equal(await page.textContent('#found'), '1')
  await tap(0)
  await tap(5)
  assert.equal(await page.evaluate(() => round.answers.length), 1)
  // A nearby island must still be independently selectable.
  const separate = await page.evaluate(() => {
    const find = id => world.countries.find(c => c.id === id)
    map.center = find('LC').focus
    map.zoom = 5
    map.orient()
    map.draw()
    const p = map.project(find('VC').focus)
    return map.canGuess(p) && map.hit(find('VC'), p) && !map.hit(find('LC'), p)
  })
  assert.ok(separate)
  console.log('Passed tiny island targets and adjacent water with ' + (touch ? 'touch' : 'mouse'))
}

// Check the actual display, since a correct total and even correct hit
// testing can hide a frame that stopped painting at the first award.
async function checkRegionAward(page, touch) {
  const ready = () => page.waitForFunction(() => !feedbackTimer && !map.request && !map.settle && !map.flight)
  await ready()
  await page.evaluate(() => {
    start(world.countries)
    const order = ['PE','CA','US','BR','MX','CO','VE']
    const rank = c => order.includes(c.id) ? order.indexOf(c.id) : order.length
    round.queue.sort((a,b) => rank(a) - rank(b))
    for (let i = 0; i < 4; i++) round.answer(i !== 3, 1000)
    next()
    map.center = [-76,23]
    map.zoom = 1.5
    map.update()
  })
  await ready()
  const pick = async coords => {
    const [x,y] = await page.evaluate(coords => {
      const [x,y] = map.project(coords)
      return [x, y + map.canvas.getBoundingClientRect().top]
    }, coords)
    if (touch) await page.touchscreen.tap(x, y)
    else await page.mouse.click(x, y)
    await ready()
  }
  const colors = () => page.evaluate(() => {
    const locations = [[-74,-9], [-105,54], [-97,38], [-52,-12], [-103,23], [-73,4], [-66,7]]
    const {width,height} = map.canvas
    const {data} = map.ctx.getImageData(0, 0, width, height)
    return locations.map(coords => {
      const [x,y] = map.project(coords)
      const i = 4 * (Math.floor(y * height / map.h) * width + Math.floor(x * width / map.w))
      const [r,g,b] = data.subarray(i, i+3)
      if (r > g + 50) return 'miss'
      if (g > r && r > b + 35) return 'perfect'
      if (g > b && b > r) return 'hit'
      return 'blank'
    })
  })
  await pick([-103,23]) // Mexico completes North America
  assert.ok(await page.evaluate(() => map.perfect.has('North America')))
  const first = ['hit','perfect','perfect','miss','perfect']
  assert.deepEqual(await colors(), [...first,'blank','blank'])
  await pick([-97,38]) // already answered
  assert.equal(await page.evaluate(() => round.answers.length), 5)
  await pick([-73,4]) // Colombia
  await pick([-59,5]) // Guyana, missing Venezuela
  const expected = [...first,'hit','miss']
  assert.deepEqual(await colors(), expected)
  await page.evaluate(() => map.move(map.origin, [map.origin[0]+10,map.origin[1]], 1.05))
  await ready()
  assert.deepEqual(await colors(), expected)
  console.log('Passed visible earlier and later hits and misses after a North America award on ' + (touch ? 'touch' : 'desktop'))
}

// Inspect the visible canvas between requesting a frame and presenting it.
// Waiting for the last draw alone would miss a one-frame flash.
async function checkPanFrames(page) {
  const samples = await page.evaluate(async () => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    const pixels = []
    const sample = () => {
      const x = Math.floor(map.canvas.width / 2)
      const y = Math.floor(map.origin[1] * map.canvas.height / map.h)
      pixels.push(Array.from(map.ctx.getImageData(x, y, 1, 1).data))
    }
    // The previous check completed North America. Stay over the US.
    map.center = [-99, 38]
    map.zoom = 4
    map.update()
    await frame()
    sample()
    for (const dx of [6, -4, -3, 2]) {
      map.move(map.origin, [map.origin[0] + dx, map.origin[1]])
      await frame()
      sample()
      map.resize()
      sample()
    }
    map.canvas.style.width = 'calc(100% - 2px)'
    map.resize()
    sample()
    await frame()
    sample()
    map.canvas.style.removeProperty('width')
    map.resize()
    await frame()
    // The scratch surface can be lost independently of the display.
    const isLost = map.buffer.isContextLost
    map.buffer.isContextLost = () => true
    map.move(map.origin, [map.origin[0] - 4, map.origin[1]])
    await frame()
    sample()
    map.buffer.isContextLost = isLost
    map.buffer.canvas.dispatchEvent(new Event('contextrestored'))
    if (!map.request) throw new Error('Restored buffer did not request a repaint')
    await frame()
    map.ctx.clearRect(0, 0, map.w, map.h)
    map.canvas.dispatchEvent(new Event('contextrestored'))
    await frame()
    sample()
    return pixels
  })
  for (const [r,g,b,a] of samples) {
    assert.ok(a === 255 && g > r && r > b + 35, 'Missing completed region while panning: ' + [r,g,b,a])
  }
  await page.waitForFunction(() => !map.settle && !map.request)
  console.log('Passed panning, resize and canvas restoration checks')
}

async function check(browser) {
  const page = await openGame(browser, { viewport: {width: 1280, height: 720} })
  const click = async coords => {
    const position = await page.evaluate(coords => {
      const [x,y] = map.project(coords)
      return [x, y + map.canvas.getBoundingClientRect().top]
    }, coords)
    await page.mouse.click(...position)
  }
  const view = async (center, zoom = 1) => {
    await page.evaluate(({center, zoom}) => {
      map.center = center
      map.zoom = zoom
      map.update()
    }, {center, zoom})
    await page.waitForFunction(() => !map.request && !map.settle)
  }
  const prompt = async id => {
    await page.evaluate(id => {
      round.queue.sort((a,b) => +(b.id === id) - +(a.id === id))
      next()
    }, id)
  }
  const ready = () => page.waitForFunction(() => !feedbackTimer && !map.request && !map.settle)
  const loaded = await page.evaluate(async () => {
    const flag = document.querySelector('#flag')
    if (getComputedStyle(flag).objectFit !== 'contain') throw new Error('Flag must fit without cropping')
    for (const country of world.countries) {
      const image = new Image()
      image.src = flags[country.id]
      await image.decode()
    }
    return world.countries.length
  })
  assert.equal(loaded, 197)
  console.log('Decoded all 197 flag images')
  const showFlags = page.getByRole('switch', { name: 'Show country flags' })
  const flag = page.locator('#flag')
  const toggleFlags = async enabled => {
    await page.click('#settings')
    assert.equal(await showFlags.isChecked(), !enabled)
    await showFlags.click()
    assert.equal(await flag.isVisible(), enabled)
    await page.click('#preferences [data-close]')
  }
  assert.ok(await flag.isVisible())
  const beforeSettings = await page.textContent('#country')
  await toggleFlags(false)
  assert.equal(await page.textContent('#country'), beforeSettings)
  assert.ok(await page.evaluate(() => !started && !round.answers.length))
  await page.click('#skip')
  assert.ok(await flag.isHidden())
  await page.reload()
  await page.waitForFunction(() => map.land && document.fonts.status === 'loaded')
  assert.ok(await flag.isHidden())
  await toggleFlags(true)
  assert.ok(await page.evaluate(() => $('#flag').src === flags[round.target.id]))
  console.log('Passed flag setting, skip and reload checks')
  const original = await page.textContent('#country')
  await click([-27, 30]) // Atlantic
  await click([33, -1]) // Lake Victoria
  await page.mouse.click(40, 210) // space below the map picker
  assert.equal(await page.evaluate(() => !started && !round.answers.length), true)
  assert.equal(await page.textContent('#country'), original)
  await page.click('#skip')
  assert.notEqual(await page.textContent('#country'), original)
  assert.equal(await page.evaluate(() => round.queue.at(-1).name), original)
  assert.equal(await page.textContent('#points'), '0')
  assert.equal(await page.textContent('#accuracy'), '—')
  await page.click('#help')
  const clock = await page.textContent('#time')
  await page.waitForTimeout(1100)
  assert.equal(await page.textContent('#time'), clock)
  await page.keyboard.press('Escape')
  await page.mouse.move(640, 325)
  await page.mouse.down()
  await page.mouse.move(760, 355, {steps: 6})
  await ready()
  assert.ok(await page.evaluate(() => map.canvas.matches('.dragging.moving')))
  await page.mouse.up()
  await ready()
  assert.ok(await page.evaluate(() => !map.canvas.matches('.dragging, .moving')))
  assert.ok(await page.evaluate(() => map.center[0] < 0 && !round.answers.length))
  await page.click('#plus')
  await ready()
  assert.ok(await page.evaluate(() => map.zoom > 1))
  await page.click('#fit')
  await ready()
  assert.ok(await page.evaluate(() => map.zoom === 1 && !map.project([145,-30])))
  console.log('Passed water, empty space, globe rotation, zoom, skip and timer checks')

  const newCaledonia = [165.6, -21.5]
  await view(newCaledonia, 12)
  await prompt('FR')
  assert.equal(await page.textContent('#instruction'), 'Aim for the capital')
  await click(newCaledonia)
  assert.match(await page.textContent('#turnPoints'), /km from Paris.*900 \+1 bonus = 901 pts/)
  await ready()
  assert.equal(await page.textContent('#found'), '1')
  assert.equal(await page.textContent('#points'), '901')
  assert.equal(await page.textContent('#accuracy'), '90.1%')
  await view(newCaledonia)
  assert.ok(await page.evaluate(() => !map.canGuess(map.origin)))
  await view([13, 18])
  await prompt('ES')
  await click([2, 47]) // already green
  assert.equal(await page.textContent('#country'), 'Spain')
  assert.equal(await page.evaluate(() => round.answers.length), 1)
  await click([10, 52]) // incorrect, Spain becomes coral
  assert.match(await page.textContent('#turnPoints'), /km away/)
  await ready()
  assert.equal(await page.textContent('#missed'), '1')
  await click([-4, 40]) // already coral
  await click([-20, 20]) // ocean
  assert.equal(await page.evaluate(() => round.answers.length), 2)
  const miss = await page.evaluate(() => round.answers.at(-1))
  assert.equal(miss.points, Math.round(800 * 2 ** (-miss.km / 1000)))
  assert.equal(await page.textContent('#points'), (901 + miss.points).toLocaleString('en-US'))
  assert.equal(await page.textContent('#accuracy'), ((901 + miss.points) / 20).toFixed(1) + '%')
  const borders = await page.evaluate(() => {
    const edges = ids => map.level.borders(new Set(ids)).flatMap(p => p.geometry.coordinates)
    return [edges(['ES']).length, edges(['ES','FR']).length > 0, edges(['FR','BR']).length > 0]
  })
  assert.deepEqual(borders, [0, true, true])
  // Zoom through all detail levels over France and drag the same geographic
  // point. A quick tap before the detail redraw must still hit answered land.
  await view([2, 47], 2)
  const pointer = [650, 333]
  const anchor = await page.evaluate(([x, y]) => map.projection.invert(
    [x, y - map.canvas.getBoundingClientRect().top]), pointer)
  const checkAnchor = async (x, y) => {
    const [px, py] = await page.evaluate(coords => {
      const [x, y] = map.project(coords)
      return [x, y + map.canvas.getBoundingClientRect().top]
    }, anchor)
    assert.ok(Math.hypot(x - px, y - py) < 1)
  }
  await page.mouse.move(...pointer)
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -220)
  await page.waitForFunction(() => map.zoom > 30)
  await checkAnchor(...pointer)
  await page.mouse.down()
  await page.mouse.move(530, 385, {steps: 12})
  await page.mouse.up()
  await checkAnchor(530, 385)
  await page.mouse.click(530, 385)
  assert.equal(await page.evaluate(() => round.answers.length), 2)
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, 220)
  await page.waitForFunction(() => map.zoom < 2.1)
  await ready()
  await checkAnchor(530, 385)
  assert.equal(await page.evaluate(() => round.answers.length), 2)
  console.log('Passed pointer-anchored zoom, close-up drag and immediate click')

  await view([13, 18])
  await prompt('AU')
  await click([10,52])
  await page.waitForFunction(() => !map.flight && map.project([135,-25]))
  await ready()
  assert.equal(await page.textContent('#missed'), '2')
  await view([167.968, -29.039], 60) // Norfolk Island shares Australia's miss
  assert.ok(await page.evaluate(() => !map.canGuess(map.origin)))
  console.log('Passed colored-region protection, shared borders and far-side reveal')

  for (const [id, island, mainland] of [
    ['CN', [120.96,23.8], [110,35]], ['DK', [-42,73], [9.3,56]],
    ['US', [-66.5,18.2], [-98,39]], // Puerto Rico
    ['GB', [-64.6761,32.3734], [-2,52]], // Bermuda
    ['NL', [-69.9586,12.507], [5.4,52]], // Aruba
    ['NZ', [-159.77,-21.22], [175,-38.5]] // Cook Islands
  ]) {
    await view(island, 40)
    await prompt(id)
    await click(island)
    await ready()
    assert.ok(await page.evaluate(() => round.answers.at(-1).correct))
    await view(mainland, 12)
    assert.ok(await page.evaluate(() => !map.canGuess(map.origin)))
    await view(island)
    assert.ok(await page.evaluate(() => !map.canGuess(map.origin)))
  }
  assert.equal(await page.textContent('#found'), '7')
  await toggleFlags(false)
  await page.click('#end')
  await page.click('#finish')
  assert.equal(await page.textContent('#score'), '7 / 197')
  assert.equal(await page.textContent('#finalPoints'), await page.textContent('#points') + ' / 197,000')
  assert.equal(await page.textContent('#finalAccuracy'), await page.textContent('#accuracy'))
  assert.ok(await page.isHidden('#best'))
  await page.click('#practice')
  assert.equal(await page.textContent('#points'), '0')
  assert.equal(await page.textContent('#maxPoints'), '2,000')
  assert.equal(await page.textContent('#accuracy'), '—')
  assert.ok(await flag.isHidden())
  assert.deepEqual(await page.evaluate(() => round.queue.map(c => c.id).sort()), ['AU','ES'])
  await page.evaluate(() => start(world.countries))
  await ready()
  assert.ok(await flag.isHidden())
  await toggleFlags(true)
  console.log('Passed island groupings, area selection and missed-country replay')

  // Western Sahara includes both sides of the berm, independently of Morocco.
  const strip = [-12.59, 24.2]
  const city = [-13.2, 27.15]
  const morocco = [-8, 31]
  await prompt('MA')
  await view(morocco, 8)
  await click(morocco)
  await ready()
  await prompt('EH')
  assert.equal(await page.textContent('#country'), 'Western Sahara')
  assert.ok(await page.evaluate(() => $('#flag').src === flags.EH))
  for (const coords of [city, strip, [-15, 23.5]]) {
    for (const zoom of [1, 5, 18]) {
      await view(coords, zoom)
      assert.ok(await page.evaluate(() => map.canGuess(map.origin) && !!map.hit(round.target, map.origin)), coords + ' at ' + zoom)
    }
  }
  await view(strip, 18)
  await click(strip)
  await ready()
  assert.ok(await page.evaluate(() => round.answers.at(-1)?.correct && !map.canGuess(map.origin)))
  await view(city, 3)
  assert.ok(await page.evaluate(() => !map.canGuess(map.origin)))
  await page.evaluate(() => start(world.countries))
  await prompt('EH')
  await view(city, 10)
  await click(city)
  await ready()
  assert.equal(await page.textContent('#points'), '1,000')
  await view(morocco, 5)
  assert.ok(await page.evaluate(() => map.canGuess(map.origin)))
  console.log('Passed independent Western Sahara and Morocco targets and Laâyoune bonus')
  await page.evaluate(() => start(world.countries))
  await ready()

  // Trier is just outside Luxembourg. Even at globe scale this is a miss.
  await view([6.64, 49.75])
  await prompt('LU')
  const nearby = await page.evaluate(() => {
    guess(map.origin)
    return round.answers[0]
  })
  assert.ok(nearby.km > 0 && nearby.km < 30)
  assert.equal(nearby.correct, false)
  assert.ok(nearby.points <= 800 && nearby.points > 780)
  console.log('Passed close miss across a border while zoomed out')

  // The 196-place record stays separate. A current record survives fewer hits.
  const records = await page.evaluate(() => {
    if (localStorage.getItem('borderless.best.points.world-capital-bonus-197')) throw new Error('Saved a partial round')
    localStorage.setItem('borderless.best.points.world-capital-bonus', JSON.stringify({score: 196000, time: 330}))
    localStorage.setItem('borderless.best.197', JSON.stringify({score: 110, time: 320}))
    function complete(hits, km, time) {
      start(world.countries)
      elapsed = time * 1000
      for (let i = 0; i < round.total; i++) round.answer(i < hits, i < hits ? 0 : km)
      updateStats()
      finish()
      return [$('#bestFound').textContent, $('#bestPoints').textContent]
    }
    return [complete(100, .1, 330), complete(115, 15000, 350), complete(115, 15000, 340)]
  })
  assert.deepEqual(records, [
    ['110 / 197 in 05:20', '177,600 in 05:30'],
    ['115 / 197 in 05:50', '177,600 in 05:30'],
    ['115 / 197 in 05:40', '177,600 in 05:30']
  ])
  await page.click('#restart')
  await ready()
  console.log('Passed independent points and country records, legacy record and time tie-break')

  // Center each country on the globe and use actual projected paths for a
  // complete round. Fast-forward only the delay between guesses.
  const result = await page.evaluate(() => {
    const failures = []
    $('#sound').click()
    map.zoom = 40
    for (let i = 0; i < world.countries.length; i++) {
      const target = round.target
      if ($('#flag').src !== flags[target.id]) throw new Error('Wrong flag for ' + target.name)
      // Confirm both the usual center and a full-score spot within
      // 25 km. A few city centers lie just beyond a simplified coast.
      map.center = target.focus
      map.orient()
      map.draw()
      if (!map.hit(target, map.origin)) failures.push(target.id + ' center')
      map.center = target.capitalLocation
      map.orient()
      map.draw()
      const [x,y] = map.origin
      const spots = [map.origin]
      for (const km of [1, 3, 10, 18]) {
        const d = km * map.radius / 6371
        spots.push([x+d,y],[x-d,y],[x,y+d],[x,y-d])
      }
      const spot = spots.find(p => map.canGuess(p) && map.hit(target,p))
      const count = round.answers.length
      if (spot) guess(spot)
      if (round.answers.length === count || round.answers.at(-1).bonus !== 100) {
        failures.push(target.id)
        if (round.answers.length === count) round.answer(false)
      }
      next()
    }
    return { failures, score: $('#score').textContent, history: $('#best').textContent }
  })
  assert.deepEqual(result.failures, [])
  assert.equal(result.score, '197 / 197')
  assert.equal(await page.textContent('#finalPoints'), '197,000 / 197,000')
  assert.match(await page.textContent('#capitalSummary'), /19,700 capital bonus pts · 197 within 25 km/)
  assert.equal(await page.textContent('#finalAccuracy'), '100.0%')
  assert.match(result.history, /197 \/ 197/)
  assert.match(result.history, /197,000/)
  assert.equal(await page.locator('#regionResults .perfect').count(), 19)
  assert.equal(await page.evaluate(() => map.perfect.size), 19)
  await page.locator('#regionResults [aria-expanded]').first().click()
  assert.equal(await page.locator('#regionResults .subregions .region-row:visible').count(), 5)
  await page.locator('#regionResults [aria-expanded]').filter({hasText: 'Asia'}).click()
  await page.locator('#regionResults .region-row').filter({hasText: 'West Asia'}).click()
  await page.waitForFunction(() => !map.flight && map.center[0] === 44)
  const americas = page.locator('#regionResults [aria-expanded]').filter({hasText: 'Americas'})
  assert.equal(await americas.getAttribute('aria-expanded'), 'false')
  assert.deepEqual(await americas.locator(':scope > span').allTextContents(), ['›Americas  ★ 4', '35 / 35', '35,000', '100%'])
  await americas.click()
  await page.waitForFunction(() => !map.flight && map.center[0] === -87 && map.zoom === 1)
  assert.ok(await page.evaluate(() => !map.perfect.has('Americas')))
  await page.locator('#regionResults .region-row').filter({ hasText: 'Central America' }).click()
  await page.waitForFunction(() => !map.flight && !map.request && map.zoom > 5 && map.labels.length > 0)
  assert.ok(await page.evaluate(() => map.labels.some(l => l.country.id === 'NI')))
  const pos = await page.evaluate(() => {
    const [x, y] = map.project(world.countries.find(c => c.id === 'NI').focus)
    return [x, y + map.canvas.getBoundingClientRect().top]
  })
  await page.mouse.move(...pos)
  assert.equal(await page.textContent('#marker .review-capital'), 'Managua')
  assert.ok(await page.isVisible('#marker'))
  await page.locator('#regionResults .region-row').filter({ hasText: 'Caribbean' }).click()
  await page.waitForFunction(() => !map.flight && !map.request && map.zoom === 4)
  assert.ok(await page.evaluate(() => map.labels.some(l => l.country.id === 'CU')))
  await page.click('#results [data-close]')
  await page.click('#skip')
  await ready()
  assert.ok(await page.evaluate(() => !map.review && !map.labels.length && !map.perfect.size && map.marker.hidden))
  assert.equal(await page.evaluate(() => round.queue.length), 197)
  console.log('Passed all 197 country positions, full round, best score and restart')

  await checkRegionAward(page, false)
  await checkPanFrames(page)
  await checkIslands(page, false)
  await checkEnclaves(page, false)
  const phone = await openGame(browser, {
    isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2
  })
  const nameWidth = () => phone.locator('.target').evaluate(el => el.offsetWidth)
  const withFlag = await nameWidth()
  await phone.tap('#settings')
  await phone.tap('#showFlags')
  await phone.tap('#preferences [data-close]')
  assert.ok(await phone.isHidden('#flag'))
  assert.ok(await nameWidth() > withFlag)
  await phone.evaluate(() => {
    round.queue.sort((a,b) => +(b.id === 'DZ') - +(a.id === 'DZ'))
    next()
  })
  const [x, y] = await phone.evaluate(() => {
    const [x, y] = map.project(round.target.focus)
    return [x, y + map.canvas.getBoundingClientRect().top]
  })
  await phone.touchscreen.tap(x, y)
  assert.equal(await phone.textContent('#found'), '1')
  await phone.tap('#plus')
  assert.ok(await phone.evaluate(() => map.zoom > 1))
  await phone.tap('#fit')
  assert.equal(await phone.evaluate(() => map.zoom), 1)
  await checkRegionAward(phone, true)
  await checkPanFrames(phone)
  await checkIslands(phone, true)
  await checkEnclaves(phone, true)
  await phone.tap('#end')
  await phone.tap('#finish')
  await phone.locator('#regionResults [aria-expanded]').filter({hasText:'Americas'}).tap()
  await phone.locator('#regionResults .region-row').filter({hasText:'Caribbean'}).tap()
  await phone.waitForFunction(() => !map.request && !map.flight && map.zoom === 4)
  const island = await phone.evaluate(() => {
    const [x,y] = map.project(world.countries.find(c => c.id === 'JM').focus)
    return [x, y + map.canvas.getBoundingClientRect().top]
  })
  await phone.touchscreen.tap(...island)
  assert.equal(await phone.textContent('#marker .review-capital'), 'Kingston')
  assert.deepEqual(errors, [])
  console.log('Passed touch controls. No page errors or external requests')
}

;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
  try { await check(browser) } finally { await browser.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
