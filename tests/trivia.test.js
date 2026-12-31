const {test} = require('node:test')
const assert = require('node:assert/strict')
const {readFileSync, readdirSync} = require('node:fs')
const {join} = require('node:path')
const {runInNewContext} = require('node:vm')

const scripts = ['assets/world','assets/trivia','game','trivia','result']
const api = runInNewContext(scripts.map(s => readFileSync(join(__dirname,'..',s+'.js'),'utf8')).join('\n;') +
  '\n;({world,triviaFacts,triviaDeal,triviaProgress,triviaOptions,triviaQuiz,prepareTrivia,Round,TeamMatch,encodeResult,decodeResult})',
  {atob,btoa,TextEncoder,TextDecoder})
const {world:{countries},triviaFacts,triviaDeal,triviaProgress,triviaOptions,Round,TeamMatch} = api

test('three distinct questions and credited local images per place', () => {
  const images = new Set(readdirSync(join(__dirname,'../assets/trivia')))
  const clues = new Set(), articles = new Set()
  assert.equal(Object.keys(triviaFacts).length,countries.length*3)
  for (const country of countries) {
    for (let i=0;i<3;i++) {
      const id = country.id+i
      const {clue,detail,article,file,photo,author,license,url} = triviaFacts[id]
      assert.ok(clue && detail && article && photo && author && license,id)
      assert.ok(!clues.has(clue) && !articles.has(article),id)
      clues.add(clue)
      articles.add(article)
      assert.ok(images.delete(photo),photo)
      assert.match(file,/^File:/)
      assert.match(license,/^(Public domain|CC0|CC BY(-SA)? )/)
      if (license.startsWith('CC BY')) assert.match(url,/^https:\/\/creativecommons\.org\//)
      const options = triviaOptions(country,i,countries,Object.fromEntries(countries.map(c=>[c.id,1])))
      assert.ok(options.every(o => o.country === country || o.index !== 1))
      assert.equal(new Set(options.map(o => o.country.id)).size,4)
      assert.equal(options.filter(o=>o.country===country && o.index===i).length,1)
    }
  }
  assert.equal(images.size,0)
})

test('solo deals cover the whole globe once before second facts, including short rounds', () => {
  const history = {}
  for (let pass=0;pass<3;pass++) {
    for (let i=0;i<countries.length;i+=10) {
      const count = Math.min(10,countries.length-i)
      const picks = triviaDeal(countries,history,count,false)
      assert.equal(new Set(picks.map(p=>p.country.id)).size,count)
      for (const {country,index} of picks) {
        assert.equal(history[country.id+index],undefined)
        assert.equal(triviaProgress(country,history).right,pass)
        history[country.id+index] = {correct:true,last:i}
      }
    }
  }
  assert.ok(countries.every(c=>triviaProgress(c,history).stage===3))
  assert.equal(triviaDeal(countries,history,197,false).length,197)
  assert.equal(triviaDeal(countries,history,10,true).length,10)
})

test('daily gives five fresh clues and five reviews, preferring mistakes, with no duplicate countries', () => {
  const history = {}
  assert.equal(triviaDeal(countries,history,10,true).length,10)
  countries.slice(0,14).forEach((c,i) => history[c.id+'0']={correct:i<10,last:i})
  const daily = triviaDeal(countries,history,10,true)
  assert.equal(new Set(daily.map(p=>p.country.id)).size,10)
  const reviews = daily.map(p=>history[p.country.id+p.index]).filter(Boolean)
  assert.equal(reviews.length,5)
  assert.equal(reviews.filter(r=>!r.correct).length,4)
  assert.ok(reviews.some(r=>r.last===0))
  assert.equal(triviaProgress(countries[10],history).stage,1)
  const regular = triviaDeal(countries,history,10,false)
  assert.ok(regular.some(p=>history[p.country.id+p.index]?.correct===false))
})

test('links restore question numbers, early endings and precise team scores in both directions', async () => {
  for (const id of ['trivia','trivia-fact','trivia-daily','trivia-fact-daily']) {
    const mode = api.triviaQuiz(id)
    const solo = api.prepareTrivia(new Round(countries),mode)
    assert.equal(solo.total,10)
    const games = [solo]
    if (!mode.daily) games.push(api.prepareTrivia(new TeamMatch(countries,[{name:'A',count:3},{name:'B',count:2}]),mode))
    for (const game of games) {
      game.quizId = id
      game.answer(true)
      game.advance?.()
      game.answer(false)
      game.advance?.()
      game.answer(false,mode.choose ? undefined : 236.7)
      const hash = await api.encodeResult(game,35,countries)
      const {game:restored} = await api.decodeResult(hash,countries)
      assert.equal(restored.total,game.total)
      assert.equal(restored.quizId,id)
      assert.deepEqual({...restored.facts},{...game.facts})
      assert.deepEqual(restored.answers.map(a=>a.points).sort(),game.answers.map(a=>a.points).sort())
      assert.equal(await api.encodeResult(restored,35,countries),hash)
    }
  }
})
