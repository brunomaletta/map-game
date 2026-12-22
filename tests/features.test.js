const {test} = require('node:test')
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {join} = require('node:path')
const {runInNewContext} = require('node:vm')
const {featurePoints, Round, TeamMatch} = require('../game.js')

const files = ['assets/features.js', 'assets/water.js', 'assets/geo.js', 'map.js', 'physical.js', 'game.js', 'result.js']
const scripts = files.map(file => readFileSync(join(__dirname, '..', file), 'utf8')).join('\n;')
const game = runInNewContext(scripts +
  '\n;({features, featureDeck, measureFeature, featureGroups, waterLevels, geo, Round, TeamMatch, encodeResult, decodeResult})',
  {atob, btoa, TextEncoder, TextDecoder})
const {features, measureFeature, featureDeck} = game

test('all cards have unique IDs and photos, attribution, a fact and a playable location', () => {
  assert.equal(features.length, 160)
  for (const field of ['id','photo','name']) assert.equal(new Set(features.map(c => c[field])).size, 160)
  for (const c of features) {
    assert.ok(c.description.length > 35 && c.description.length < 150, c.name)
    assert.ok(c.credit.author && c.credit.license && c.credit.source.startsWith('https://commons.wikimedia.org/'))
    if (c.credit.license !== 'Public domain') assert.match(c.credit.url, /^https:\/\/creativecommons.org\//)
    assert.ok(readFileSync(join(__dirname, '..', 'assets/photos', c.photo)).length > 1000)
    assert.ok(measureFeature(c,c.focus).correct, c.name)
  }
})

test('all 20 lake targets are in the background water at every detail level', () => {
  assert.equal(game.waterLevels.length, 3)
  for (const level of game.waterLevels) {
    for (const lake of featureDeck(features,8)) {
      const [lon,lat] = lake.focus
      const tile = level.find(({center:[x,y]}) => Math.abs(lon-x) <= 5 && Math.abs(lat-y) <= 5)
      const water = tile?.topology.objects.lakes
      assert.ok(water, lake.name)
      const area = game.geo.feature(tile.topology,water)
      assert.ok(measureFeature(area,lake.focus).correct, lake.name)
    }
  }
})

test('distance follows routes, coastlines, holes and summits', () => {
  const at = (name, xy) => measureFeature(features.find(c=>c.name===name),xy)
  for (const [name,xy] of [
    ['Panama Canal',[-79.75,9.12]], ['Suez Canal',[32.344,30.705]],
    ['Strait of Hormuz',[56.5,26.6]], ['Strait of Gibraltar',[-5.5,35.95]],
    ['Nile',[31.23,30.05]], ['Nile',[32.89,24.08]], ['Thames',[-.12,51.5]],
    ['Sicily',[14,37.5]], ['Sahara',[10,24]], ['Lake Victoria',[33,-1]],
    ['Mount Everest',[86.925,27.988]]
  ]) assert.ok(at(name,xy).correct,name)
  assert.ok(!at('Mediterranean Sea',[14,37.5]).correct)
  assert.ok(!at('Strait of Hormuz',[56,27.5]).correct)
  assert.ok(!at('Mount Everest',[86.925,28.04]).correct)
  const near = measureFeature({geometry:{type:'LineString',coordinates:[[10,0],[20,0]]}}, [15,1])
  assert.ok(Math.abs(near.km - 111.195) < .01)
})

test('feature hits and misses meet the scoring anchors in solo and teams', () => {
  for (const [km,score] of [[10,900],[50,800],[100,700],[500,400],[1000,200]]) assert.equal(featurePoints(km),score)
  assert.ok(featurePoints(0) < 1000)
  const solo = new Round(features)
  const teams = new TeamMatch(features,[{name:'A',count:2},{name:'B',count:2}])
  for (const match of [solo,teams]) {
    assert.equal(match.answer(true).points,1000)
    match.advance?.()
    assert.equal(match.answer(false,10).points,900)
  }
})

test('category choices combine and teams receive balanced, distinct difficulty bands', () => {
  assert.deepEqual(Array.from(game.featureGroups,(_,i)=>featureDeck(features,1<<i).length),[18,6,26,20,20,25,15,30])
  assert.equal(featureDeck(features,3).length,24)
  assert.equal(featureDeck(features,258).length,2)
  assert.equal(featureDeck(features,0).length,0)
  const match = new TeamMatch(features,[{name:'Red',count:15},{name:'Blue',count:15}],{random:()=>.5})
  assert.equal(new Set(match.turns.map(t=>t.country.id)).size,30)
  for (const difficulty of [1,2,3]) {
    const counts = match.teams.map(t => match.turns.filter(s=>s.team===t.index && s.country.difficulty===difficulty).length)
    assert.ok(counts[0] && Math.abs(counts[0]-counts[1]) <= 1)
  }
})

test('shared feature results preserve categories, difficulty and points including close misses', async () => {
  for (const filter of [255,258,516,1023]) {
    const deck = featureDeck(features,filter)
    const solo = new game.Round(deck)
    const teams = new game.TeamMatch(deck,[{name:'A',count:1},{name:'B',count:1}])
    for (const match of [solo,teams]) {
      match.quizId = 'features'
      match.filter = filter
      match.answer(false,4.25)
      match.advance?.()
      match.answer(true)
      const hash = await game.encodeResult(match,90,deck)
      const {game:result} = await game.decodeResult(hash,[])
      assert.equal(result.filter,filter)
      assert.equal(result.total,match.total)
      for(const answer of match.answers) {
        const decoded=result.answers.find(a=>a.country.id===answer.country.id)
        assert.equal(decoded.points,answer.points)
      }
    }
  }
})
