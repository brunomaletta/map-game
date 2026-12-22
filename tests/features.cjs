// Optional end-to-end checks using playwright-core and installed Chrome.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const { resolve } = require('node:path')

const source = process.argv[2] || __dirname + '/../index.html'
const url = source.startsWith('https:') ? source : pathToFileURL(resolve(source)).href

async function completeDeck(browser) {
  const page = await browser.newPage({reducedMotion: 'reduce'})
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(url + '#features')
  await page.waitForFunction(() => map.land && !map.request)
  const result = await page.evaluate(async () => {
    const failures = []
    for (let i = 0; i < 160; i++) {
      const target = round.target
      map.center = target.focus
      map.zoom = 30
      map.orient()
      if (['Lakes','Rivers','Canals'].includes(target.region)) {
        // Look for blue water at the target before revealing its answer.
        map.draw()
        const [x,y] = map.origin
        const pixels = map.ctx.getImageData(x-1,y-1,3,3).data
        if (!pixels.some((v,i) => i%4 === 2 && v > pixels[i-2]+60 && v > pixels[i-1])) {
          failures.push('Missing water at ' + target.name)
        }
      }
      guess(map.origin)
      await $('#featurePhoto').decode()
      if ($('#featureCard').hidden || !round.answers.at(-1).correct ||
          $('#featurePhoto').naturalWidth < 200 || $('#featureTitle').textContent !== target.name ||
          $('#featureFact').textContent !== target.description) failures.push(target.name)
      advanceFeature()
    }
    return [failures,round.points,round.found,map.perfect.size]
  })
  assert.deepEqual(result,[[],160000,160,8])
  await page.waitForFunction(() => map.reviewShapes && !map.request)
  assert.deepEqual(errors,[])
  await page.close()
  console.log('Passed 52 water previews, all 160 feature hits, photos, facts and eight category awards')
}

async function play(browser, mobile) {
  const page = await browser.newPage({
    viewport: mobile ? {width:320,height:610} : {width:1366,height:800},
    hasTouch: mobile, isMobile: mobile, reducedMotion:'reduce'
  })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('requestfailed', request => {
    // Skipping a clue or switching boards can cancel the photo preload.
    // Every revealed photo must still decode in card() below.
    if (request.failure()?.errorText === 'net::ERR_ABORTED' &&
        request.url().includes('/assets/photos/')) return
    errors.push(request.url().slice(0,150))
  })
  page.on('response', response => {
    if (response.status() >= 400) errors.push(response.status() + ' ' + response.url().slice(0,150))
  })
  page.setDefaultTimeout(10000)
  const tap = selector => mobile ? page.tap(selector) : page.click(selector)
  const idle = () => page.waitForFunction(() => map.land && !map.settle && !map.request && !map.flight && document.fonts.status === 'loaded')
  const clickOn = async (lonlat, zoom = 10) => {
    await page.evaluate(([pos, zoom]) => {
      map.center = pos || round.target.focus
      map.zoom = zoom
      map.update()
    }, [lonlat, zoom])
    await idle()
    const pos = await page.evaluate(() => [map.origin[0],map.origin[1]+map.canvas.getBoundingClientRect().top])
    if (mobile) await page.touchscreen.tap(...pos)
    else await page.mouse.click(...pos)
  }
  const card = async () => {
    await page.waitForSelector('#featureCard:visible')
    await idle()
    assert.ok(await page.evaluate(async () => {
      const photo = document.querySelector('#featurePhoto')
      await photo.decode()
      const {bottom} = document.querySelector('#featureNext').getBoundingClientRect()
      return photo.naturalWidth && document.querySelector('#featureFact').textContent.length > 30 &&
        !runningSince && bottom <= innerHeight && !document.querySelector('#marker').hidden
    }))
  }
  const share = async selector => {
    await tap(selector)
    await page.waitForFunction(() => !$('#copyLink').disabled && $('#picture').naturalWidth === 1440)
    const hash = new URL(await page.inputValue('#resultURL')).hash
    assert.match(hash,/^#r3\./)
    await tap('#sharing [data-close]')
    return hash
  }

  await page.goto(url)
  await idle()
  await tap('#chooseMap')
  await tap('[name=board][value=features]')
  assert.match(await page.innerText('#clueExample'), /160 features/)
  await tap('#selectAll')
  assert.ok(await page.isDisabled('#playSolo'))
  await tap('[name=category][value="2"]')
  await tap('[name=difficulty][value="1"]')
  assert.match(await page.innerText('#clueExample'), /2 features/)
  await tap('#playSolo')
  await idle()
  assert.equal(await page.textContent('#total'),'2')
  assert.equal(await page.evaluate(() => location.hash),'#features-258')
  await page.evaluate(() => {
    if (round.target.name !== 'Panama Canal') skip()
  })
  await clickOn([-79.75,9.12],40)
  await card()
  assert.equal(await page.textContent('#featureScore'),'+1,000 pts')
  assert.equal(await page.textContent('#featureTitle'),'Panama Canal')
  await tap('#enlargePhoto')
  await page.waitForSelector('#photoViewer[open]')
  assert.match(await page.innerText('#photoCredit'),/Mariordo/)
  await tap('#photoViewer [data-close]')
  await page.keyboard.press('s')
  await clickOn([0,0])
  assert.equal(await page.evaluate(() => round.answers.length),1)
  await tap('#featureNext')
  await idle()
  assert.equal(await page.textContent('#country'),'Suez Canal')
  await clickOn([32.85,29.5])
  await card()
  assert.match(await page.textContent('#featureOutcome'),/km away/)
  assert.equal(await page.textContent('#featureNext span'),'Results')
  await tap('#featureNext')
  await page.waitForSelector('#results[open]')
  const score = await page.textContent('#finalPoints')
  const hash = await share('#shareSolo')
  await page.goto(url+hash)
  await page.waitForFunction(() => round.shared && $('#results').open)
  assert.equal(await page.textContent('#finalPoints'),score)
  assert.equal(await page.evaluate(() => quiz.filter),258)
  await tap('#practice')
  await idle()
  assert.equal(await page.textContent('#country'),'Suez Canal')
  await clickOn(null,70)
  await card()
  await tap('#featureNext')
  await page.waitForSelector('#results[open]')
  await tap('#restart')
  await idle()
  await tap('#teams')
  assert.match(await page.innerText('#matchSize'),/2 of 2 features/)
  await tap('#startMatch')
  await idle()
  await clickOn([0,0])
  await card()
  assert.equal(await page.textContent('#featureTeam'),'Team 1')
  await tap('#featureNext')
  await idle()
  await clickOn(null,70)
  await card()
  assert.equal(await page.textContent('#featureTeam'),'Team 2')
  await tap('#featureNext')
  await page.waitForSelector('#standings[open]')
  assert.equal(await page.textContent('#boardTitle'),'Team 2 wins!')
  const team = await share('#shareTeams')
  await page.goto(url+team)
  await page.waitForFunction(() => round.shared && $('#standings').open)
  assert.equal(await page.textContent('#boardTitle'),'Team 2 wins!')
  assert.equal(await page.evaluate(() => quiz.filter),258)
  await tap('#solo')
  await idle()
  await page.goto(url+'#features')
  await page.waitForFunction(() => round.total === 160)
  await page.evaluate(() => {
    if (round.target.id !== 'F000') round.queue.sort((a,b) => a.id.localeCompare(b.id))
    next()
  })
  await clickOn([56.5,26.6])
  await card()
  assert.equal(await page.textContent('#featureOutcome'),'Direct hit')
  await tap('#featureNext')
  await idle()
  await tap('#chooseMap')
  await tap('[name=board][value=world]')
  await tap('#playSolo')
  await idle()
  await clickOn([-30,0])
  assert.equal(await page.evaluate(() => round.answers.length),0)
  assert.equal(await page.textContent('#total'),'196')
  const titicaca = [-69.36,-15.84]
  await clickOn(titicaca,18)
  assert.equal(await page.evaluate(() => round.answers.length),0)
  assert.ok(await page.evaluate(() => {
    // A finished country on either shore must not paint over the lake.
    map.answers = world.countries.filter(c => ['PE','BO'].includes(c.id))
      .map(country => ({country,correct:country.id === 'PE'}))
    map.draw()
    const [r,g,b] = map.ctx.getImageData(...map.origin,1,1).data
    return map.played.size === 2 && b > r+60 && b > g
  }))
  await page.goto(url+'#features-8')
  await page.waitForFunction(() => round.total === 20)
  await page.evaluate(() => {
    round.queue.sort((a,b) => Number(b.name === 'Lake Titicaca') - Number(a.name === 'Lake Titicaca'))
    next()
  })
  await clickOn(titicaca,18)
  await card()
  assert.equal(await page.textContent('#featureTitle'),'Lake Titicaca')
  assert.equal(await page.textContent('#featureScore'),'+1,000 pts')
  assert.deepEqual(errors,[])
  await page.close()
  console.log('Passed World Features solo, photos, replay, filters, sharing and teams on ' + (mobile ? 'touch' : 'desktop'))
}

;(async () => {
  const browser = await chromium.launch({channel:'chrome',chromiumSandbox:true})
  try {
    await play(browser,false)
    await play(browser,true)
    if (url.startsWith('file:')) await completeDeck(browser)
  } finally {await browser.close()}
})().catch(e => { console.error(e); process.exitCode=1 })
