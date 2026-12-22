// Exercise the quiz picker, actual projected targets and independent shared results.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const { resolve } = require('node:path')

const source = process.argv[2] || __dirname + '/../index.html'
const url = source.startsWith('https:') ? source : pathToFileURL(resolve(source)).href

async function check(browser, mobile) {
  const errors = []
  const open = async (hash = '') => {
    const page = await browser.newPage({
      viewport: mobile ? {width:320,height:610} : {width:1280,height:800},
      isMobile: mobile, hasTouch: mobile, reducedMotion:'reduce'
    })
    page.on('pageerror', e => errors.push(e.message))
    page.setDefaultTimeout(15000)
    await page.goto(url + hash)
    await page.waitForFunction(() => map.land && !map.request && document.fonts.status === 'loaded')
    return page
  }
  const page = await open()
  const click = selector => mobile ? page.tap(selector) : page.click(selector)
  const ready = () => page.waitForFunction(() => !map.flight && !map.settle && !map.request && !feedbackTimer)
  async function select(key, capitals, teams = false) {
    await click('#chooseMap')
    await click('input[name="board"][value="' + key + '"]')
    await click(capitals ? 'input[value="capital"]' : 'input[value="name"]')
    await click(teams ? '#playTeams' : '#playSolo')
    await ready()
  }
  const pick = async () => {
    const [x, y] = await page.evaluate(() => {
      const [x, y] = map.project(round.target.focus)
      return [Math.round(x), Math.round(y + map.canvas.getBoundingClientRect().top)]
    })
    if (mobile) await page.touchscreen.tap(x, y)
    else await page.mouse.click(x, y)
  }
  const share = async teams => {
    await click(teams ? '#shareTeams' : '#shareSolo')
    await page.waitForFunction(() => !$('#copyLink').disabled && $('#picture').naturalWidth === 1440)
    const hash = new URL(await page.inputValue('#resultURL')).hash
    assert.match(hash, /^#r3\./)
    await click('#sharing [data-close]')
    return hash
  }
  for (const [key, count, city, name] of [
    ['china',34,'Chengdu','Sichuan'], ['brazil',27,'Salvador','Bahia'],
    ['canada',13,'Toronto','Ontario'], ['australia',8,'Brisbane','Queensland'],
    ['world',196,'Ottawa','Canada']
  ]) {
    await select(key, false)
    assert.equal(await page.textContent('#total'), String(count))
    assert.equal(await page.textContent('#country'), await page.evaluate(() => round.target.name))
    assert.equal(await page.isVisible('#flag'), key === 'world')
    if (key === 'china') {
      for (const [id, reading] of [['CN-SN','陕西 Shǎnxī'], ['CN-SX','山西 Shānxī'], ['CN-CQ','重庆 Chóngqìng']]) {
        await page.evaluate(id => {
          round.queue.sort((a,b) => +(b.id === id) - +(a.id === id))
          next()
        }, id)
        assert.equal(await page.innerText('#mandarin'), reading)
      }
      await ready()
      assert.ok(await page.evaluate(() => map.hit(round.target, map.project([106.55,29.56]))))
    } else assert.ok(await page.isHidden('#mandarin'))
    await select(key, true)
    assert.ok(await page.isHidden('#flag'))
    await page.evaluate(city => {
      round.queue.sort((a,b) => +(b.capital === city) - +(a.capital === city))
      next()
      if (!map.data.home) {
        map.center = round.target.focus
        map.update()
      }
    }, city)
    await ready()
    assert.equal(await page.textContent('#country'), city)
    if (key === 'china') assert.equal(await page.innerText('#mandarin'), '成都 Chéngdū')
    if (key !== 'world') {
      // Test every target with integer coordinates at the initial zoom.
      const failures = await page.evaluate(() => map.data.countries.filter(c => {
        const p = map.project(c.focus).map(Math.round)
        const canvas = document.elementFromPoint(p[0], p[1] + map.canvas.getBoundingClientRect().top)
        return canvas !== map.canvas || !map.canGuess(p) || !map.hit(c, p)
      }).map(c => c.name))
      assert.deepEqual(failures, [])
    }
    await pick()
    assert.equal(await page.textContent('#found'), '1')
    assert.equal(await page.textContent('#points'), '1,000')
    assert.ok(await page.isHidden('.capital-distance'))
    assert.equal(await page.textContent('#country'), city + ' → ' + name)
    if (key === 'china') {
      assert.equal(await page.textContent('#mandarin'), '成都 Chéngdū → 四川 Sìchuān')
      assert.equal(await page.textContent('#marker .mandarin'), '四川 Sìchuān')
    }
    await page.evaluate(() => next())
    await ready()
    if (key === 'world') continue
    const failed = await page.evaluate(() => {
      const failed = []
      while (round.target) {
        const country = round.target
        map.draw()
        const p = map.project(country.focus).map(Math.round)
        if (!map.canGuess(p) || !map.hit(country,p)) failed.push(country.name)
        round.answer(true)
        checkPerfect(country)
      }
      updateStats()
      finish()
      return failed
    })
    assert.deepEqual(failed, [])
    await ready()
    assert.equal(await page.textContent('#score'), count + ' / ' + count)
    assert.equal(await page.textContent('#finalAccuracy'), '100.0%')
    assert.ok(await page.evaluate(() => map.perfect.size === new Set(quiz.countries.map(c => c.region)).size))
    assert.ok(await page.evaluate(() => localStorage.getItem('borderless.best.' + quiz.id)))
    assert.equal(await page.evaluate(() => localStorage.getItem('borderless.best.196')), null)
    const guest = await open(await share(false))
    await guest.waitForSelector('#results[open]')
    assert.equal(await guest.evaluate(() => quiz.id), key + '-capitals')
    assert.equal(await guest.textContent('#score'), count + ' / ' + count)
    await guest.click('#restart')
    assert.equal(await guest.textContent('#country'), await guest.evaluate(() => round.target.capital))
    // Open a place-name result while another board's results are still
    // on screen. Labels and the city pin must use the final canvas size.
    await guest.evaluate(key => {
      const mode = quizFor(key)
      begin(new Round(world.countries), 0, quizFor('world'))
      begin(new Round(mode.countries), 0, mode)
    }, key)
    await guest.waitForFunction(() => map.reviewShapes && !map.request && !map.flight)
    const [x, y] = await guest.evaluate(city => {
      const target = quiz.countries.find(c => c.capital === city)
      const label = map.labels.find(l => l.country === target)
      const [x,y] = label ? [label.x,label.y] : map.project(target.focus)
      return [x, y + map.canvas.getBoundingClientRect().top]
    }, city)
    if (mobile) await guest.touchscreen.tap(x,y)
    else await guest.mouse.move(x,y)
    assert.equal(await guest.evaluate(() => $('#marker .review-capital')?.firstChild.textContent), city)
    assert.ok(await guest.isVisible('#capitalPin'))
    const tooltip = await guest.locator('#marker').boundingBox()
    const legend = await guest.locator('.legend').boundingBox()
    assert.ok(tooltip.y >= (await guest.locator('#map').boundingBox()).y)
    assert.ok(tooltip.y + tooltip.height <= legend.y, 'Capital should fit above the legend')
    if (key === 'china') assert.equal(await guest.textContent('.review-capital .mandarin'), '成都 Chéngdū')
    await guest.close()
    await click('#restart')
  }
  // A world capital retry should keep both the prompt and the map.
  const missed = await page.evaluate(() => {
    const city = round.target.capital
    round.answer(false, 1000)
    finish()
    return city
  })
  await click('#practice')
  assert.equal(await page.textContent('#country'), missed)
  await select('australia', true, true)
  assert.equal(await page.getAttribute('#teamCount','max'), '8')
  assert.ok(await page.isEnabled('#startMatch'))
  const quotas = page.locator('.quota')
  await quotas.first().fill('5')
  assert.ok(await page.isDisabled('#startMatch'))
  await quotas.first().fill('1')
  await quotas.last().fill('1')
  await click('#startMatch')
  await ready()
  for (let i=0; i<2; i++) {
    assert.equal(await page.textContent('#country'), await page.evaluate(() => round.target.capital))
    await pick()
    await click('#skip')
    await ready()
  }
  await page.waitForSelector('#standings[open]')
  const guest = await open(await share(true))
  await guest.waitForSelector('#standings[open]')
  assert.equal(await guest.evaluate(() => quiz.id), 'australia-capitals')
  assert.deepEqual(await guest.evaluate(() => round.teams.map(t => t.average)), [1000,1000])
  await guest.click('#rematch')
  assert.equal(await guest.evaluate(() => map.data.countries.length), 8)
  await guest.close()
  await page.close()
  assert.deepEqual(errors, [])
  console.log('Passed five maps, capital clues, 82 regional targets, records, retries, teams, links and PNGs on ' + (mobile ? 'touch' : 'desktop'))
}

;(async () => {
  const browser = await chromium.launch({channel:'chrome', chromiumSandbox:true})
  try { await check(browser, false); await check(browser, true) }
  finally { await browser.close() }
})().catch(e => {console.error(e); process.exitCode = 1})
