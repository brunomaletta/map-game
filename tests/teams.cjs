// Shared-screen test with real pointer events and a fixed three-country draw.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const { resolve } = require('node:path')

const source = process.argv[2] || __dirname + '/../index.html'
const url = source.startsWith('https:') ? new URL(source) : pathToFileURL(resolve(source))
url.hash = 'teams'

async function check(browser, mobile) {
  const page = await browser.newPage({
    viewport: mobile ? {width: 390, height: 844} : {width: 1366, height: 768},
    isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce'
  })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(10000)
  await page.goto(url.href)
  const ready = () => page.waitForFunction(() => map.land && !map.request && !map.flight)
  const pick = async (location, zoom = 10) => {
    await page.evaluate(({location,zoom}) => {
      map.center = location
      map.zoom = zoom
      map.update()
    }, {location,zoom})
    await ready()
    const xy = await page.evaluate(() => [map.origin[0], map.origin[1] + map.canvas.getBoundingClientRect().top])
    if (mobile) await page.touchscreen.tap(...xy)
    else await page.mouse.click(...xy)
    await ready()
  }
  const click = selector => mobile ? page.tap(selector) : page.click(selector)
  const assertTurns = async n => assert.equal(await page.evaluate(() => round.answers.length), n)
  await page.waitForSelector('#setup[open]')
  assert.ok(await page.isChecked('[name="turnOrder"][value="alternate"]'))
  await click('[aria-label="Add a team"]')
  assert.equal(await page.locator('.team-row').count(), 3)
  await click('[aria-label="Remove a team"]')
  const quota = page.locator('.quota')
  await quota.first().fill('196')
  assert.ok(await page.isDisabled('#startMatch'))
  await quota.first().fill('1')
  await quota.last().fill('2')
  const names = page.locator('.team-name')
  await names.first().fill('Red')
  await names.last().fill('Red')
  assert.ok(await page.isDisabled('#startMatch'))
  await names.last().fill('Blue')
  await click('#startMatch')
  await ready()
  assert.equal(await page.textContent('#teamScores [aria-current] .team-label'), 'Blue')
  const target = await page.textContent('#country')
  await click('#skip')
  assert.notEqual(await page.textContent('#country'), target)
  await page.evaluate(() => {
    for (const [i, id] of ['DE', 'US', 'BR'].entries()) {
      round.turns[i].country = world.countries.find(c => c.id === id)
    }
    next()
  })
  await pick([-27, 30]) // Atlantic
  await assertTurns(0)
  await pick([-2, 40]) // Spain, about 1,140 km away from Germany
  await assertTurns(1)
  const miss = await page.evaluate(() => round.result)
  assert.ok(miss.km > 1100 && miss.km < 1200)
  assert.equal(miss.points, Math.round(800 * 2 ** (-miss.km / 1000)))
  assert.match(await page.textContent('#turnPoints'), /km away/)
  await pick([20, 51])
  await page.keyboard.press('s')
  await assertTurns(1)
  await click('#teams')
  await click('#ranking summary')
  assert.match(await page.textContent('#ranking .answer-row'), /Germany/)
  await click('#resume')
  await click('#skip')
  assert.ok(await page.isDisabled('#skip'))
  await pick([10, 51]) // Germany already revealed
  await assertTurns(1)
  await pick([-66.5, 18.2]) // Puerto Rico counts for the US
  await assertTurns(2)
  const us = await page.evaluate(() => round.result)
  assert.ok(us.km > 2400 && us.km < 2700 && us.points > 900 && us.points < 910)
  assert.match(await page.textContent('#turnPoints'), /km from Washington, D.C./)
  await click('#skip')
  await pick([-47.918,-15.78139])
  assert.equal(await page.textContent('#marker'), '★ Brasília')
  assert.match(await page.textContent('#turnPoints'), /900 \+100 bonus = 1,000 pts/)
  await click('#skip')
  assert.equal(await page.textContent('#boardTitle'), 'Red wins!')
  assert.equal(await page.locator('#teamRegions .region-row:visible').count(), 2)
  const americas = page.locator('#teamRegions [aria-expanded]').filter({hasText: 'Americas'})
  assert.match(await americas.innerText(), /2 \/ 2/)
  await americas.click()
  assert.equal(await page.locator('#teamRegions .subregions .region-row:visible').count(), 2)
  assert.ok(await page.isVisible('#standings'))
  assert.equal(await page.locator('#teamRegions .perfect').count(), 0)
  assert.ok(await page.evaluate(() => map.review))
  await click('#ranking summary')
  assert.equal(await page.locator('#ranking details[open] .region-row').count(), 1)
  await click('#ranking summary')
  assert.deepEqual(await page.evaluate(() => round.standings().map(t => t.points)), [us.points, 1000 + miss.points])
  await click('#rematch')
  await assertTurns(0)
  assert.ok(await page.evaluate(() => !map.review))
  assert.deepEqual(await page.evaluate(() => round.teams.map(t => t.count)), [1, 2])
  await click('#end')
  await click('#finish')
  assert.equal(await page.textContent('#boardTitle'), 'Match ended')
  await click('#editTeams')
  await click('[name="turnOrder"][value="grouped"]')
  await quota.first().fill('2')
  await click('#startMatch')
  const order = ['Red', 'Red', 'Blue', 'Blue']
  await page.evaluate(() => {
    for (const [i, id] of ['FR', 'DE', 'BR', 'ES'].entries()) {
      round.turns[i].country = world.countries.find(c => c.id === id)
    }
    next()
  })
  for (const team of order) {
    assert.equal(await page.textContent('#teamScores [aria-current] .team-label'), team)
    await pick(await page.evaluate(() => round.target.capitalLocation), 40)
    await click('#skip')
  }
  assert.equal(await page.textContent('#boardTitle'), 'Tie for first!')
  await click('#rematch')
  assert.deepEqual(await page.evaluate(() => round.turns.map(t => round.teams[t.team].name)), order)
  await click('#end')
  await click('#finish')
  await click('#solo')
  await assertTurns(0)
  assert.ok(await page.isVisible('.stats'))
  await click('#teams')
  assert.ok(await page.isVisible('#setup'))
  assert.deepEqual(errors, [])
  console.log('Passed team setup, turns, distances, ranking, ties and replay on ' + (mobile ? 'touch' : 'desktop'))
  await page.close()
}

;(async () => {
  const browser = await chromium.launch({channel:'chrome', chromiumSandbox:true})
  try {
    await check(browser, false)
    await check(browser, true)
  } finally { await browser.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
