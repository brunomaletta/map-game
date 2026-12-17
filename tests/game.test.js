const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { runInNewContext } = require('node:vm')
const { Round, deal, formatTime } = require('../game.js')

const asset = file => readFileSync(join(__dirname, '..', 'assets', file), 'utf8')
const { countries, levels } = runInNewContext(asset('world.js') + '\nworld')
const ids = cards => Array.from(cards, c => c.id)

test('every country has a unique code, geometry, area, focus and flag', () => {
  assert.equal(countries.length, 196)
  assert.equal(new Set(ids(countries)).size, 196)
  const flags = runInNewContext(asset('flags.js') + '\nflags')
  assert.deepEqual(Object.keys(flags).sort(), ids(countries).sort())
  for (const country of countries) {
    assert.ok(country.area > 0 && country.name)
    for (const tiles of levels) {
      assert.ok(tiles.some(t => t.topology.objects.regions.geometries.some(g => g.id === country.id)))
    }
    assert.ok(country.focus.length === 2 && country.focus.every(Number.isFinite))
    const src = flags[country.id]
    assert.match(src, /^data:image\/png;base64,iVBORw0KGgo/, country.name)
    const png = Buffer.from(src.split(',')[1], 'base64')
    assert.equal(png.readUInt32BE(16), 320)
    const height = png.readUInt32BE(20)
    assert.ok(height > 0)
    if (['CH', 'VA'].includes(country.id)) assert.equal(height, 320)
    if (country.id === 'NP') assert.ok(height > 320)
  }
})

test('tile bounds fit the visibility margin at every level of detail', () => {
  for (const tiles of levels) {
    for (const { center, topology } of tiles) {
      const [west, south, east, north] = topology.bbox
      for (const lon of [west, east]) {
        for (const lat of [south, north]) {
          assert.ok(Math.hypot(lon - center[0], lat - center[1]) < 8)
        }
      }
    }
  }
})

test('only regions without a matching prompt stay unassigned at any zoom', () => {
  const playable = new Set(ids(countries))
  for (const tiles of levels) {
    const shapes = tiles.flatMap(t => t.topology.objects.regions.geometries)
    const unassigned = new Set(shapes.map(g => g.id).filter(id => !playable.has(id)))
    assert.deepEqual([...unassigned].sort(),
      ['ATA', 'BJN', 'BRI', 'BRT', 'KAS', 'PGA', 'SAH', 'SCR', 'SER', 'SPI'])
  }
})

test('grouped regions share prompts and contribute to the total area', () => {
  assert.ok(!ids(countries).some(id => ['GL', 'TW', 'PR', 'NC'].includes(id)))
  assert.ok(countries.find(c => c.id === 'US').area > 9317000)
  assert.ok(countries.find(c => c.id === 'FR').area > 655000)
  assert.ok(countries.find(c => c.id === 'CN').area > 9400000)
  assert.ok(countries.find(c => c.id === 'DK').area > 2000000)
})

test('area determines the order when the random offsets are equal', () => {
  const reversed = [...countries].reverse()
  assert.deepEqual(ids(deal(reversed, () => .5)), ids(countries))
  assert.equal(reversed[0].id, 'VA')
})

test('deals vary, contain no repeats, and favor larger countries early', () => {
  let seed = 42
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32
  const first = new Set()
  const ranks = new Map(countries.map((c, i) => [c.id, i]))
  const averages = [0, 0, 0]
  for (let i = 0; i < 200; i++) {
    const order = deal(countries, random)
    assert.deepEqual(ids(order).sort(), ids(countries).sort())
    first.add(order[0].id)
    for (const [j, pos] of [0, 98, 195].entries()) averages[j] += ranks.get(order[pos].id) / 200
  }
  assert.ok(first.size > 10)
  assert.ok(averages[0] < 20 && averages[2] > 176)
  assert.ok(averages[1] > 80 && averages[1] < 116)
})

test('a skip only moves the target to the back, including on a retry', () => {
  const round = new Round(countries.slice(0, 3), () => .5)
  const skipped = round.target
  round.skip()
  assert.equal(round.queue.at(-1), skipped)
  assert.equal(round.answers.length, 0)
  round.answer(true)
  round.answer(false)
  round.skip()
  assert.equal(round.target, skipped)
  round.answer(true)
  assert.equal(round.found, 2)
  assert.equal(round.missed, 1)
  assert.equal(round.target, undefined)
  assert.equal(round.total, 3)
})

test('the clock handles minute changes and long rounds', () => {
  assert.equal(formatTime(0), '00:00')
  assert.equal(formatTime(61), '01:01')
  assert.equal(formatTime(6003), '100:03')
})
