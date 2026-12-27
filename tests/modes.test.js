const {test} = require('node:test')
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {join} = require('node:path')
const {runInNewContext} = require('node:vm')

const files = ['assets/world','assets/regions','assets/capitals','assets/scenes','assets/geo','map','game','physical','result','typing','panorama']
const api = runInNewContext(files.map(name=>readFileSync(join(__dirname,'../'+name+'.js'),'utf8')).join('\n;') +
  '\n;({world,regionalMaps,capitals,capitalLocations,geo,typingView,acceptsName,scenes,PanoramaMatch,panoramaQuiz,panoramaPoints,encodePanorama,decodePanorama,Round,TeamMatch,encodeResult,decodeResult})',
  {atob,btoa,TextEncoder,TextDecoder})
const {world,regionalMaps,acceptsName,scenes,PanoramaMatch,panoramaQuiz,panoramaPoints} = api
const boards = {world,...regionalMaps}
for (const c of world.countries) c.capital = api.capitals[c.id]

test('all places and capitals can be typed, including Chinese characters', () => {
  for (const {countries} of Object.values(boards)) for (const c of countries) {
    for (const city of [false,true]) {
      const name = city ? c.capital : c.name
      assert.ok(acceptsName(name,c,countries,city),name)
      assert.ok(!acceptsName(' ',c,countries,city))
      if (c.chinese) assert.ok(acceptsName((city ? c.capitalChinese : c.chinese).split(' ')[0],c,countries,city))
    }
  }
})

test('both the place and the capital stay in view on small screens', () => {
  for (const data of Object.values(boards)) {
    for (const [w,h] of [[320,315],[675,155]]) {
      const [x,y] = data.fit || [.465,.465]
      const view = {w,origin:[w/2,h/2],base:Math.min(w*x,h*y)}
      for (const c of data.countries) {
        const capitalLocation = api.capitalLocations[c.id]
        const [center,zoom] = api.typingView({...c,capitalLocation},{capital:true,data},view)
        for (const position of [capitalLocation,c.focus]) {
          const angle = api.geo.geoDistance(center,position)
          assert.ok(angle < Math.PI/2 && view.base*zoom*Math.sin(angle) < Math.min(w,h)/2,c.name)
        }
      }
    }
  }
})

test('typing allows typos, swaps, punctuation, accent differences and aliases, but rejects competing names', () => {
  const matches = (name,input,board='world',city=false)=>{
    const {countries} = boards[board]
    return acceptsName(input,countries.find(c=>c.name===name),countries,city)
  }
  for (const [name,input] of [['Brazil','Brzail'],['Argentina','Argentnia'],['Madagascar','Madagscr'],['Côte d’Ivoire','Ivory coast'],
    ['United States','U.S.A.'],['The Bahamas','Bahamas'],['Turkey','Turkiye'],['Saint Lucia','St. Lucia']]) {
    assert.ok(matches(name,input),input)
  }
  for (const pair of [['Guinea','Guyana'],['Niger','Nigeria'],['Austria','Australia'],['Iran','Iraq'],['Chad','ch'],['India','Spain']]) assert.ok(!matches(...pair))
  assert.ok(matches('Quebec','quebec','canada',true))
  assert.ok(matches('Goiás','goiania','brazil',true))
  assert.ok(matches('Shaanxi','shǎnxī','china'))
  assert.ok(!matches('Shaanxi','Shanxi','china'))
  assert.ok(!matches('Shanxi','shaanxi','china'))
  assert.ok(!matches('Shanxi','陕西','china'))
})

test('reverse rounds preserve the board, direction and scores for solo and teams', async () => {
  for (const [key,{countries}] of Object.entries(boards)) for (const capital of [false,true]) {
    const id = 'type-'+(capital ? key === 'world' ? 'capitals' : key+'-capitals' : key)
    for (const game of [new api.Round(countries),new api.TeamMatch(countries,[{name:'A',count:1},{name:'B',count:1}])]) {
      game.quizId = id
      game.answer(false)
      game.advance?.()
      game.answer(true)
      const hash = await api.encodeResult(game,3,countries)
      const restored = await api.decodeResult(hash,world.countries,regionalMaps)
      assert.equal(restored.game.quizId,id)
      assert.equal(restored.game.answers.reduce((n,a)=>n+a.points,0),1000)
    }
  }
})

test('every 360 scene has a local photo, credit and coordinate', () => {
  assert.equal(scenes.length,45)
  assert.equal(new Set(scenes.map(s=>s.id)).size,45)
  for (const scene of scenes) {
    assert.ok(scene.fact && scene.name && scene.country && scene.author && scene.license && scene.source.startsWith('https:'))
    assert.ok(Math.abs(scene.focus[0])<=180 && Math.abs(scene.focus[1])<=90)
    const image = readFileSync(join(__dirname,'../assets/scenes/'+scene.id+'.webp'))
    assert.equal(image.toString('ascii',8,12),'WEBP')
  }
  for (const level of [0,1,2,3]) {
    const match = new PanoramaMatch(panoramaQuiz(level,10))
    assert.equal(new Set(match.deck).size,10)
    assert.equal(new Set(match.deck.map(s=>s.difficulty)).size,level ? 1 : 3)
  }
})

test('teams reveal together, keep pending pins private and restore shared matches',async () => {
  assert.equal(panoramaPoints(25),1000)
  assert.equal(panoramaPoints(1525),500)
  assert.equal(panoramaPoints(Infinity),0)
  const game = new PanoramaMatch(panoramaQuiz(1,3,60),['Blue','北京'])
  const first = game.target
  assert.equal(game.lock(first.focus),undefined)
  assert.equal(game.target,first)
  assert.equal(game.teams[0].points,0)
  assert.equal(game.history.length,0)
  assert.equal(game.lock(null).scene,first)
  assert.equal(game.teams[0].points,1000)
  assert.equal(game.teams[1].points,0)
  assert.notEqual(game.target,first)
  const hash = await api.encodePanorama(game)
  game.lock([5,6])
  assert.equal(await api.encodePanorama(game),hash)
  assert.equal(await api.encodePanorama(api.decodePanorama(hash)),hash)
  assert.throws(()=>api.decodePanorama('#p1.bad'))
})
