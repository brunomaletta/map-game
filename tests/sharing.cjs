// Exercise real file downloads and reopen links in an independent browser context.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { pathToFileURL } = require('node:url')
const { resolve } = require('node:path')

const source = process.argv[2] || __dirname + '/../index.html'
const url = source.startsWith('https:') ? source : pathToFileURL(resolve(source)).href

async function check(browser, touch) {
  const options = {
    viewport: touch ? {width: 390, height: 844} : {width: 1280, height: 720},
    hasTouch: touch, isMobile: touch, reducedMotion: 'reduce', acceptDownloads: true
  }
  const errors = []
  const open = async hash => {
    const page = await browser.newPage(options)
    // Capture the exact payload on a simulated phone without sending it anywhere.
    if (touch) await page.addInitScript(() => {
      navigator.canShare = () => true
      navigator.share = async data => {
        window.lastShare = {text: data.text, type: data.files?.[0].type, size: data.files?.[0].size}
      }
    })
    page.on('pageerror', e => errors.push(e.message))
    page.setDefaultTimeout(12000)
    await page.goto(url + hash)
    return page
  }
  const share = async (page, teams = false) => {
    await page.click(teams ? '#shareTeams' : '#shareSolo')
    await page.waitForFunction(() => !$('#copyLink').disabled && $('#picture').naturalWidth === 1440)
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#savePicture')])
    const png = readFileSync(await download.path())
    assert.equal(png.toString('ascii', 1, 4), 'PNG')
    assert.equal(png.readUInt32BE(16), 1440)
    assert.equal(png.readUInt32BE(20), 1440)
    const link = await page.inputValue('#resultURL')
    assert.match(link, /^https:\/\/brunomaletta\.github\.io\/map-game\/#r6\./)
    if (touch) {
      assert.equal(await page.innerText('#sendBoth'), 'Share picture + link')
      await page.click('#sendBoth')
      const payload = await page.evaluate(() => window.lastShare)
      assert.equal(payload.text.split('\n').at(-1), link)
      assert.equal(payload.type, 'image/png')
      assert.equal(payload.size, png.length)
    } else {
      assert.equal(await page.innerText('#sendBoth'), 'Save PNG + copy link')
      await Promise.all([page.waitForEvent('download'), page.click('#sendBoth')])
    }
    await page.click('#copyLink')
    await page.waitForFunction(() => $('#shareStatus').textContent.includes('copied') || !$('#resultURL').hidden)
    await page.click('#sharing [data-close]')
    return new URL(link).hash
  }
  const page = await open('#preview')
  const sample = await share(page)
  assert.ok(sample.length < 80)
  const guest = await open(sample)
  await guest.waitForSelector('#results[open]')
  assert.equal(await guest.textContent('#finalPoints'), '186,617 / 197,000')
  assert.equal(await guest.textContent('#resultTitle'), 'Sample round')
  assert.equal(await guest.locator('#regionResults .perfect').count(), 8)
  const europe = guest.locator('#regionResults [aria-expanded]').filter({hasText: 'Europe'})
  assert.match(await europe.innerText(), /39 \/ 45/)
  await europe.click()
  const rows = guest.locator('#regionResults .subregions .region-row:visible')
  assert.equal(await rows.count(), 4)
  assert.equal(await guest.locator('#regionResults .subregions .perfect:visible').count(), 1)
  await rows.filter({hasText: 'Western Europe'}).click()
  await guest.waitForFunction(() => !map.flight && !map.request && map.zoom === 5.1)
  assert.ok(await guest.evaluate(() => map.perfect.has('Western Europe') && !map.perfect.has('Europe')))
  const [x, y] = await guest.evaluate(() => {
    const [x, y] = map.project([2, 47])
    return [x, y + map.canvas.getBoundingClientRect().top]
  })
  if (touch) await guest.touchscreen.tap(x,y)
  else await guest.mouse.move(x,y)
  assert.equal(await guest.textContent('#marker .review-capital'), 'Paris')
  assert.ok(await guest.isVisible('#capitalPin'))
  await europe.click()
  const americas = guest.locator('#regionResults [aria-expanded]').filter({hasText:'Americas'})
  assert.match(await americas.innerText(), /31 \/ 35/)
  await americas.click()
  assert.deepEqual(await rows.locator('.region-name').evaluateAll(names => names.map(n => n.firstChild.textContent)),
    ['North America', 'Central America', 'Caribbean', 'South America'])
  await americas.click()
  assert.equal(await rows.count(), 0)
  await guest.click('#restart')
  assert.ok(await guest.isHidden('#capitalPin'))
  assert.equal(await guest.textContent('#points'), '0')
  assert.equal(new URL(guest.url()).hash, '')
  await page.evaluate(() => {
    start(world.countries)
    elapsed = 933000
    while (round.target) round.target.id === 'MX' ? round.answer(false, 1000.315) : round.answer(true, 24)
    updateStats()
    finish()
  })
  const hash = await share(page)
  assert.match(hash, /^#r6\./)
  assert.ok(hash.length < 24)
  await guest.goto(url + hash)
  await guest.waitForSelector('#results[open]')
  assert.equal(await guest.textContent('#resultTitle'), 'Shared result')
  assert.equal(await guest.textContent('#score'), '196 / 197')
  assert.equal(await guest.textContent('#finalPoints'), '196,400 / 197,000')
  assert.match(await guest.textContent('#capitalSummary'), /19,600 capital bonus pts/)
  assert.equal(await guest.textContent('#time'), '15:33')
  assert.equal(await guest.evaluate(() => localStorage.getItem('borderless.best.197')), null)
  await guest.click('#practice')
  await guest.evaluate(() => { round.answer(true); updateStats(); finish() })
  const retry = await share(guest)
  await guest.goto(url + retry)
  await guest.waitForSelector('#results[open]')
  assert.equal(await guest.textContent('#score'), '1 / 1')
  assert.equal(await guest.locator('#regionResults .perfect').count(), 0)
  await page.evaluate(() => {
    begin(new TeamMatch(world.countries, [{name: 'São Paulo', count: 2}, {name: '北极星', count: 1}], {turnOrder: 'grouped'}))
    round.answer(false, 1000)
    round.advance()
    round.answer(true, 250)
    round.advance()
    round.answer(true, 100)
    finish()
  })
  const match = await share(page, true)
  await guest.goto(url + match)
  await guest.waitForSelector('#standings[open]')
  assert.equal(await guest.textContent('#boardTitle'), '北极星 wins!')
  assert.deepEqual(await guest.evaluate(() => round.standings().map(t => t.average)), [975, 675])
  assert.match(await guest.textContent('#ranking .capital-answer'), /75 bonus.*100 km/)
  await guest.click('#editTeams')
  assert.equal(await guest.inputValue('.team-name'), 'São Paulo')
  assert.ok(await guest.isChecked('input[value="grouped"]'))
  // A pre-expansion link must still paint both sides of Western Sahara
  // with Morocco. A new game from the same page must separate them again.
  const old = '#r4.kAEwuAHgar0MMFQymUwmAxu9'
  await guest.goto(url + old)
  await guest.waitForSelector('#results[open]')
  assert.equal(await guest.textContent('#finalPoints'), '5,423 / 196,000')
  const checkMap = () => guest.evaluate(() => {
    map.center = [-13.2,27.15]
    map.zoom = 9
    map.orient()
    map.draw()
    return map.data.countries.filter(c => ['MA','EH'].includes(c.id) && map.hit(c,map.origin)).map(c => c.id)
  })
  assert.deepEqual(await checkMap(), ['MA'])
  await guest.click('#shareSolo')
  await guest.waitForFunction(() => !$('#copyLink').disabled && $('#picture').naturalWidth === 1440)
  assert.equal(new URL(await guest.inputValue('#resultURL')).hash, old)
  await guest.click('#sharing [data-close]')
  await guest.click('#restart')
  assert.equal(await guest.textContent('#total'), '197')
  assert.deepEqual(await checkMap(), ['EH'])
  await guest.goto(url + '#rz1.invalid')
  await guest.waitForSelector('#badResult[open]')
  await guest.click('#badResult button')
  assert.equal(await guest.textContent('#found'), '0')
  assert.deepEqual(errors, [])
  console.log('Passed link, PNG, personal records, retries, team standings and broken links on ' + (touch ? 'touch' : 'desktop'))
  await guest.close()
  await page.close()
}

;(async () => {
  const browser = await chromium.launch({channel:'chrome', chromiumSandbox:true})
  try {
    await check(browser, false)
    await check(browser, true)
  } finally { await browser.close() }
})().catch(e => { console.error(e); process.exitCode = 1 })
