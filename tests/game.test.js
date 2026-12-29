const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { runInNewContext } = require('node:vm')
const { Round, deal, formatTime, TeamMatch, distancePoints, regionStats, capitalBonus, COUNTRY_POINTS, MAX_POINTS } = require('../game.js')

const asset = file => readFileSync(join(__dirname, '..', 'assets', file), 'utf8')
const { countries, levels } = runInNewContext(asset('world.js') + '\nworld')
const maps = runInNewContext(asset('regions.js') + '\nregionalMaps')
const { china } = maps
const { capitals, capitalLocations } = runInNewContext(asset('capitals.js') + '\n;({capitals,capitalLocations})')
const ids = cards => Array.from(cards, c => c.id)

test('world and China capital clues cover each target exactly once', () => {
  assert.deepEqual(Object.keys(capitals).sort(), ids(countries).sort())
  const all = [...countries, ...Object.values(maps).flatMap(board => board.countries)]
  assert.deepEqual(Object.keys(capitalLocations).sort(), ids(all).sort())
  for (const [lon,lat] of Object.values(capitalLocations)) {
    assert.ok(Math.abs(lon) <= 180 && Math.abs(lat) <= 90)
  }
  assert.ok(Math.abs(capitalLocations.BR[0] + 47.92) < .05 && Math.abs(capitalLocations.BR[1] + 15.78) < .05)
  assert.ok(Math.abs(capitalLocations.ZA[1] + 25.70) < .05)
  assert.ok(Math.abs(capitalLocations['BR-TO'][1] + 10.24) < .05)
  assert.ok(Math.abs(capitalLocations['CN-SN'][0] - 108.89) < .05)
  assert.equal(new Set(Object.values(capitals)).size, 197)
  assert.equal(capitals.CA, 'Ottawa')
  assert.equal(capitals.GQ, 'Ciudad de la Paz')
  assert.equal(capitals.KZ, 'Astana')
  assert.equal(capitals.BR, 'Brasília')
  const provinces = china.countries
  assert.equal(provinces.length, 34)
  assert.equal(new Set(provinces.map(c => c.capital)).size, 34)
  assert.equal(new Set(ids(provinces)).size, 34)
  const pairs = Object.fromEntries(provinces.map(c => [c.name, c.capital]))
  assert.equal(pairs.Sichuan, 'Chengdu')
  assert.equal(pairs.Shanxi, 'Taiyuan')
  assert.equal(pairs.Shaanxi, 'Xi’an')
  assert.equal(pairs.Taiwan, 'Taipei')
  assert.equal(pairs.Beijing, 'Beijing')
  for (const tiles of china.levels) {
    const shapes = tiles.flatMap(t => t.topology.objects.regions.geometries)
    assert.deepEqual([...new Set(ids(shapes))].sort(), ids(provinces).sort())
  }
  assert.ok(provinces.every(c => c.name && c.capital && c.area > 0 && c.focus.every(Number.isFinite)))
  assert.deepEqual(ids(deal(provinces, () => .5)), ids(provinces))
  assert.deepEqual(Object.fromEntries(regionStats(provinces, []).map(g => [g.name,g.size])), {
    'North China':5, 'Northeast China':3, 'Northwest China':5, 'East China':8,
    'Central China':3, 'South China':5, 'Southwest China':5
  })
})

test('China clues include a tone for every character and distinguish the two Shanxis', () => {
  for (const field of ['chinese', 'capitalChinese']) {
    assert.equal(new Set(china.countries.map(c => c[field])).size, 34)
    for (const card of china.countries) {
      const reading = card[field]
      assert.match(reading, /^\p{Script=Han}+ [\p{Script=Latin} ’]+$/u)
      const tones = reading.normalize('NFD').match(/[\u0300\u0301\u0304\u030C]/g)
      assert.equal(tones?.length, reading.indexOf(' '), reading)
      if (card.name === card.capital) assert.equal(card.chinese, card.capitalChinese)
    }
  }
  const places = Object.fromEntries(china.countries.map(c => [c.name, [c.chinese, c.capitalChinese]]))
  assert.deepEqual(places.Shaanxi, ['陕西 Shǎnxī', '西安 Xī’ān'])
  assert.deepEqual(places.Shanxi, ['山西 Shānxī', '太原 Tàiyuán'])
  assert.deepEqual(places.Chongqing, ['重庆 Chóngqìng', '重庆 Chóngqìng'])
})

test('every country has a unique code, geometry, area, focus and flag', () => {
  assert.equal(countries.length, 197)
  assert.equal(new Set(ids(countries)).size, 197)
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

test('state and province decks match their capitals and all three map resolutions', () => {
  for (const [key, count, examples] of [
    ['brazil', 27, {Bahia:'Salvador', 'Federal District':'Brasília', 'São Paulo':'São Paulo'}],
    ['canada', 13, {Ontario:'Toronto', Nunavut:'Iqaluit', 'Prince Edward Island':'Charlottetown'}],
    ['australia', 8, {Queensland:'Brisbane', Tasmania:'Hobart', 'Australian Capital Territory':'Canberra'}]
  ]) {
    const {countries,levels} = maps[key]
    assert.equal(countries.length, count)
    assert.equal(new Set(ids(countries)).size, count)
    assert.equal(new Set(countries.map(c => c.capital)).size, count)
    assert.deepEqual(ids(deal(countries, () => .5)), ids(countries))
    for (const [name, capital] of Object.entries(examples)) {
      assert.equal(countries.find(c => c.name === name).capital, capital)
    }
    for (const tiles of levels) {
      const shapes = tiles.flatMap(t => t.topology.objects.regions.geometries)
      assert.deepEqual([...new Set(ids(shapes))].sort(), ids(countries).sort())
    }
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
      ['ATA', 'BJN', 'BRI', 'BRT', 'KAS', 'PGA', 'SCR', 'SER', 'SPI'])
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

test('Western Sahara is a separate North Africa target with its own capital and area', () => {
  const sahara = countries.find(c => c.id === 'EH')
  const morocco = countries.find(c => c.id === 'MA')
  assert.equal(sahara.name, 'Western Sahara')
  assert.equal(sahara.region, 'North Africa')
  assert.equal(capitals.EH, 'Laâyoune')
  assert.equal(capitals.MA, 'Rabat')
  assert.ok(sahara.area > 260000 && sahara.area < 270000)
  assert.ok(Math.abs(sahara.area + morocco.area - 682240.11) < .1)
  const answers = countries.filter(c => c.region === 'North Africa' && c.id !== 'EH')
    .map(country => ({country, correct:true, points:1000}))
  const perfect = () => regionStats(countries, answers).find(g => g.name === 'North Africa').perfect
  assert.equal(perfect(), false)
  answers.push({country:sahara, correct:true, points:1000})
  assert.equal(perfect(), true)
})

test('all prompts belong to one of nineteen regions', () => {
  const groups = regionStats(countries, [])
  assert.deepEqual(Object.fromEntries(groups.map(g => [g.name, g.total])), {
    'North Africa': 7, 'West Africa': 16, 'Central Africa': 9, 'East Africa': 18, 'Southern Africa': 5,
    'West Asia': 19, 'Central Asia': 5, 'East Asia': 5, 'South Asia': 8, 'Southeast Asia': 11,
    'Northern Europe': 10, 'Western Europe': 9, 'Eastern Europe': 10, 'Southern Europe': 16,
    Caribbean: 13, 'Central America': 7,
    'North America': 3, Oceania: 14, 'South America': 12
  })
  assert.ok(groups.every(g => !g.perfect && g.accuracy === null && g.points === 0))
  const members = name => ids(countries.filter(c => c.region === name)).sort()
  assert.ok(members('West Asia').includes('IR'))
  assert.deepEqual(members('Central Asia'), ['KG','KZ','TJ','TM','UZ'])
  assert.deepEqual(members('Northern Europe'), ['DK','EE','FI','GB','IE','IS','LT','LV','NO','SE'])
  assert.deepEqual(members('Western Europe'), ['AT','BE','CH','DE','FR','LI','LU','MC','NL'])
  assert.deepEqual(members('Eastern Europe'), ['BG','BY','CZ','HU','MD','PL','RO','RU','SK','UA'])
  assert.deepEqual(members('Southern Europe'), ['AD','AL','BA','ES','GR','HR','IT','ME','MK','MT','PT','RS','SI','SM','VA','XK'])
  assert.deepEqual(members('Central America'), ['BZ','CR','GT','HN','NI','PA','SV'])
  assert.deepEqual(members('North America'), ['CA','MX','US'])
})

test('a star requires all regional prompts and is independent of nearby misses or team quotas', () => {
  const central = countries.filter(c => c.region === 'Central America')
  const islands = countries.filter(c => c.region === 'Caribbean')
  const selected = [...central, ...islands.slice(0, 2)]
  const answers = selected.map(country => ({country, correct: true, points: 1000}))
  const partial = regionStats(countries, answers.slice(0, 6), selected)
  assert.ok(partial.every(g => !g.perfect))
  const [caribbean, mainland] = regionStats(countries, answers, selected)
  assert.equal(mainland.perfect, true)
  assert.equal(mainland.points, 7000)
  assert.equal(caribbean.total, 2)
  assert.equal(caribbean.accuracy, 1)
  assert.equal(caribbean.perfect, false)
  answers[0] = { country: central[0], correct: false, points: 800 }
  const missed = regionStats(countries, answers, selected)[1]
  assert.equal(missed.accuracy, 6800/7000)
  assert.equal(missed.perfect, false)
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
    for (const [j, pos] of [0, 98, 196].entries()) averages[j] += ranks.get(order[pos].id) / 200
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
  assert.equal(round.accuracy, null)
  assert.equal(round.points, 0)
  assert.equal(round.maxPoints, 3000)
  round.answer(true)
  assert.equal(round.accuracy, 1)
  round.answer(false, 1000)
  assert.equal(round.accuracy, .7)
  round.skip()
  assert.equal(round.target, skipped)
  round.answer(true)
  assert.equal(round.found, 2)
  assert.equal(round.missed, 1)
  assert.equal(round.points, 2400)
  assert.equal(round.accuracy, .8)
  assert.equal(round.target, undefined)
  assert.equal(round.total, 3)
})

test('the clock handles minute changes and long rounds', () => {
  assert.equal(formatTime(0), '00:00')
  assert.equal(formatTime(61), '01:01')
  assert.equal(formatTime(6003), '100:03')
})

const { nearestBoundary } = require('../map.js')
const roster = (...counts) => counts.map((count, i) => ({name: 'Team ' + (i + 1), count}))

test('teams receive unique, size-matched selections at all deck sizes', () => {
  let seed = 17
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32
  const starts = new Set()
  for (let i = 0; i < 50; i++) {
    const match = new TeamMatch(countries, roster(8, 8, 8), { random })
    starts.add(match.target.id)
    assert.equal(new Set(match.turns.map(turn => turn.country.id)).size, 24)
    for (let j = 0; j < 24; j += 3) {
      const group = match.turns.slice(j, j+3)
      assert.deepEqual(group.map(t => t.team), [0, 1, 2])
      const ranks = group.map(t => countries.indexOf(t.country))
      assert.equal(Math.max(...ranks) - Math.min(...ranks), 2)
    }
    for (const {index} of match.teams) {
      const picks = match.turns.filter(t => t.team === index)
      const ranks = picks.map(t => countries.indexOf(t.country)).sort((a, b) => a-b)
      ranks.forEach((rank, k) => assert.ok(Math.abs(rank - (k + .5) * 197 / 8) < 15))
    }
  }
  assert.ok(starts.size > 10)
  const full = new TeamMatch(countries, roster(70, 34, 93), { random })
  assert.equal(new Set(full.turns.map(t => t.country.id)).size, 197)
  for (const {index,count} of full.teams) assert.equal(full.turns.filter(t => t.team === index).length, count)
  for (const counts of [[1], [197, 1], [0, 2], [2, 1.5]]) {
    assert.throws(() => new TeamMatch(countries, roster(...counts)), RangeError)
  }
})

test('alternating teams avoid back-to-back turns whenever possible', () => {
  for (const counts of [[4, 2, 2], [1, 3, 2], [5, 3, 1], [1, 1, 2, 4]]) {
    const { turns } = new TeamMatch(countries, roster(...counts))
    for (let i = 1; i < turns.length; i++) assert.notEqual(turns[i].team, turns[i-1].team)
  }
})

test('grouping turns keeps each team’s deal intact and skips stay within its block', () => {
  const teams = roster(2, 3, 1)
  const random = () => .5
  const alternating = new TeamMatch(countries, teams, { random })
  const grouped = new TeamMatch(countries, teams, { random, turnOrder: 'grouped' })
  assert.equal(alternating.turnOrder, 'alternate')
  assert.deepEqual(grouped.turns.map(t => t.team), [0, 0, 1, 1, 1, 2])
  const picks = (match, index) => match.turns.filter(t => t.team === index).map(t => t.country.id)
  for (const { index } of grouped.teams) {
    assert.deepEqual(picks(grouped, index), picks(alternating, index))
  }
  grouped.skip()
  assert.deepEqual(picks(grouped, 0), picks(alternating, 0).reverse())
  assert.deepEqual(picks(grouped, 1), picks(alternating, 1))
})

test('unequal teams rotate, skip within their own deal and win on average, not total', () => {
  const match = new TeamMatch(countries, roster(1, 2), { random: () => .5 })
  assert.deepEqual(match.turns.map(t => t.team), [1, 0, 1])
  const before = match.turns.map(t => t.country)
  match.skip()
  assert.deepEqual(match.turns.map(t => t.country), before.reverse())
  match.answer(false, 1000)
  match.answer(true, 0)
  match.skip()
  assert.equal(match.answers.length, 1)
  assert.equal(match.result.points, 400)
  match.advance()
  assert.equal(match.current.index, 0)
  assert.equal(match.canSkip, false)
  match.answer(true, 0)
  match.advance()
  assert.ok(match.last)
  match.answer(true, 0)
  assert.equal(match.teams[1].points, 1400)
  assert.equal(match.teams[1].average, 700)
  assert.equal(match.standings()[0].name, 'Team 1')
})

test('classic scoring keeps the 200-point bonus in either mode', () => {
  assert.deepEqual([0, 1000, 2000, 3000, 20015].map(distancePoints), [800, 400, 200, 100, 0])
  for (const game of [new Round(countries), new TeamMatch(countries, roster(1, 1))]) {
    const miss = game.answer(false, .1)
    if (game instanceof TeamMatch) game.advance()
    const hit = game.answer(true)
    assert.equal(miss.points, 800)
    assert.equal(hit.points, 1000)
    assert.equal(hit.km, 0)
  }
})

test('only hits receive a capital bonus, decreasing with distance in both modes', () => {
  assert.deepEqual([0,25,26,50,100,250,700,2050].map(capitalBonus), [100,100,99,90,75,50,25,10])
  for (let km = 1; km <= 20016; km++) {
    assert.ok(capitalBonus(km) >= 0 && capitalBonus(km) <= capitalBonus(km - 1))
  }
  for (const game of [new Round(countries), new TeamMatch(countries, roster(3,2))]) {
    game.capitalScoring = true
    for (const [correct, km, expected] of [[false,0,800],[true,20000,901],[true,250.1,950],[true,25,1000]]) {
      const answer = game.answer(correct, km)
      assert.equal(answer.points, expected)
      assert.equal(answer.bonus, correct ? expected - 900 : undefined)
      if (game instanceof TeamMatch) game.advance()
    }
  }
})

test('distance uses the nearest spherical edge or endpoint, including across the date line', () => {
  const degree = Math.PI / 180 * 6371
  const close = (a, b) => assert.ok(Math.abs(a - b) < .001, a + ' vs ' + b)
  const near = nearestBoundary([12.345, 1], [[[60, 10], [58, 16]], [[0, 0], [20, 0]]])
  close(near.km, degree)
  close(near.location[0], 12.345)
  close(near.location[1], 0)
  close(nearestBoundary([179.9, 2], [[[179, 0], [-179, 0]]]).km, 2 * degree)
  close(nearestBoundary([-3, 0], [[[1, 0], [2, 0]]]).km, 4 * degree)
  close(nearestBoundary([0, 89], [[[180, 89], [180, 89]]]).km, 2 * degree)
})

const { encodeResult, decodeResult } = runInNewContext(
  readFileSync(join(__dirname, '..', 'result.js'), 'utf8') + '\n;({encodeResult, decodeResult})',
  { Round, TeamMatch, distancePoints, COUNTRY_POINTS, MAX_POINTS, atob, btoa, TextEncoder, TextDecoder, Blob, Response, CompressionStream, DecompressionStream }
)

test('capital bonus links retain exact solo points, practice, team distances and rankings', async () => {
  const practice = new Round(countries.slice(0,6))
  practice.practice = true
  for (const game of [new Round(countries), practice, new TeamMatch(countries, roster(4,2))]) {
    game.quizId = 'world'
    game.capitalScoring = true
    for (const [correct, km] of [[true,0],[true,77.5],[false,1000.9],[true,20015],[true,250]]) {
      game.answer(correct, km)
      if (game instanceof TeamMatch) game.advance()
    }
    const link = await encodeResult(game, 60, countries)
    assert.match(link, /^#r6\./)
    const restored = (await decodeResult(link, countries)).game
    assert.equal(restored.capitalScoring, true)
    assert.equal(restored.quizId, 'world')
    const scores = g => Object.fromEntries(g.answers.map(a => [a.country.id,[a.points,a.bonus]]))
    assert.deepEqual(scores(restored), scores(game))
    if (game instanceof TeamMatch) {
      assert.deepEqual(structuredClone(restored.teams), game.teams)
      assert.deepEqual(restored.answers.map(a => Math.round(a.km)), game.answers.map(a => Math.round(a.km)))
    }
    assert.equal(await encodeResult(restored, 60, countries), link)
  }
})

test('a result link keeps all country scores including close misses and unplayed countries', async () => {
  const round = new Round(countries, () => .5)
  for (let i = 0; i < 170; i++) round.answer(i % 4 === 1, i * 95.3333)
  const hash = await encodeResult(round, 816, countries)
  const {game, time} = await decodeResult(hash, [...countries].reverse())
  assert.equal(time, 816)
  assert.equal(game.points, round.points)
  assert.equal(game.found, round.found)
  assert.deepEqual(ids(game.queue).sort(), ids(round.queue).sort())
  const scores = g => Object.fromEntries(g.answers.map(a => [a.country.id, a.points]))
  assert.deepEqual(scores(game), scores(round))
  assert.ok(hash.length < 300)
  await assert.rejects(decodeResult(hash.slice(0, -6), countries))
})

test('previous sample links reopen and re-share in the compact format', async () => {
  const old = '#rz1.eJytkj0OwyAMhe-S2YNtDNhnQQwZstGqUtX7d6gitQkRJGX5xM-T_fTsND3n26MsExAxQ8qQ7q9SYAMvQMbb1xqihK9bQGzoiXxLcgqCOqKI_xwUI0ioGwxdeRzCkR1_Ktd7Osc_DlrRcRwa7kWwQ1DpUiKti0P1YOJfTqy5j73wu-mZddVmXT2QjBxOzm8g0V4w'
  const {game, time} = await decodeResult(old, countries)
  const hash = await encodeResult(game, time, countries)
  assert.match(hash, /^#r2\./)
  assert.ok(hash.length < old.length / 2)
  const restored = await decodeResult(hash, countries)
  assert.equal(restored.game.points, 185617)
  assert.equal(restored.game.found, 171)
  assert.equal(restored.time, 1122)
  assert.equal(restored.game.sample, true)
  assert.equal(await encodeResult(restored.game, time, countries), hash)
  const damaged = hash.slice(0, 8) + (hash[8] === 'A' ? 'B' : 'A') + hash.slice(9)
  await assert.rejects(decodeResult(damaged, countries))
})

test('196-place links keep country indices, scores and links across world modes', async () => {
  // Generated using the previous release, with answers on both sides of EH.
  for (const [hash, mode, score] of [
    ['#r2.kAEwuAHgar0MMFStRQ','world',5673],
    ['#r3.ARkAgxsArtbLAEMF1J8','capitals',5673],
    ['#r4.kAEwuAHgar0MMFQymUwmAxu9','world',5423],
    ['#r5.ABkAgxsArtbLAAEAJz0','type-world',5000],
    ['#r5.ARkAgxsArtbLAAEAzJw','type-capitals',5000]
  ]) {
    const {game, time} = await decodeResult(hash, countries)
    assert.equal(game.total, 196)
    assert.equal(game.quizId, mode)
    assert.equal(game.points, score)
    assert.deepEqual(ids(game.answers.map(a => a.country)), ['EG','ER','ES','MA','SD','ZW'])
    assert.equal(await encodeResult(game, time, countries), hash)
  }
  const team = '#r4.kwEQAAABgTX1ATQDAACIzg'
  const {game, time} = await decodeResult(team, countries)
  assert.deepEqual(ids(game.turns.map(t => t.country)), ['MA','ER'])
  assert.equal(await encodeResult(game, time, countries), team)
})

test('shared results preserve map and clue type for solo, retries and teams', async () => {
  for (const id of ['world','capitals', ...Object.keys(maps).flatMap(k => [k, k + '-capitals'])]) {
    const deck = maps[id.split('-')[0]]?.countries || countries
    const practice = new Round(deck.slice(-6))
    practice.practice = true
    for (const game of [new Round(deck), practice, new TeamMatch(deck, roster(4, 2))]) {
      game.quizId = id
      for (let i = 0; i < 5; i++) {
        game.answer(i % 2 === 0, 1000)
        if (game instanceof TeamMatch) game.advance()
      }
      const hash = await encodeResult(game, 321, deck)
      assert.ok(hash.startsWith(deck === countries ? '#r6.' : '#r3.'))
      const restored = await decodeResult(hash, countries, maps)
      assert.equal(restored.game.quizId, id)
      assert.equal(restored.game.total, game.total)
      const points = g => Object.fromEntries(g.answers.map(a => [a.country.id, a.points]))
      assert.deepEqual(points(restored.game), points(game))
      assert.equal(await encodeResult(restored.game, restored.time, deck), hash)
    }
  }
})

test('compact links preserve empty, perfect, sparse and dense rounds and partial retries', async () => {
  for (const [size, played, hits] of [[197,0,0], [197,197,197], [197,197,0], [197,197,98],
    [197,1,1], [197,196,195], [7,5,1], [119,30,15], [1,1,0]]) {
    const round = new Round(countries.slice(-size), () => .5)
    round.practice = size !== countries.length
    for (let i = 0; i < played; i++) round.answer(i < hits, i * 102.2)
    const hash = await encodeResult(round, 65535, countries)
    const {game, time} = await decodeResult(hash, countries)
    assert.equal(time, 65535)
    assert.equal(game.practice, round.practice)
    assert.equal(game.points, round.points)
    assert.equal(game.found, hits)
    assert.deepEqual(ids(game.queue).sort(), ids(round.queue).sort())
    assert.equal(await encodeResult(game, time, countries), hash)
  }
})

test('mixed team sizes, order, punctuation and distance labels survive sharing', async () => {
  const game = new TeamMatch(countries, [{name: 'A & B',count: 3}, {name:'赤',count: 2}], {turnOrder:'grouped'})
  for (const km of [.99, 0, 91.501, 13452]) {
    game.answer(km === 0, km)
    game.advance()
  }
  const shared = (await decodeResult(await encodeResult(game, 0, countries), countries)).game
  assert.equal(shared.turnOrder, 'grouped')
  assert.deepEqual(JSON.parse(JSON.stringify(shared.teams)), game.teams)
  assert.equal(shared.target.id, game.target.id)
  assert.ok(shared.answers[0].km < 1)
  assert.equal(Math.round(shared.answers[2].km), 92)
})

test('malformed links cannot supply duplicate prompts, invalid team numbers or impossible distances', async () => {
  for (const data of [
    ['practice', 1, [], [['US', null], ['US', null]]],
    ['solo', 1, [], [0]],
    ['practice', 1, [], [['RU', -2]]],
    ['practice', 1, [], [['XX', 1]]],
    ['grouped', 0, ['A','B'], [['FR', null, 0], ['AF', 700, 5]]]
  ]) await assert.rejects(decodeResult('#r1.' + Buffer.from(JSON.stringify(data)).toString('base64url'), countries))
})
