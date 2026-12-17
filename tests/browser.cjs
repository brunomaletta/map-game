// Optional integration tests using a local Chrome install and playwright-core.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const { resolve } = require('node:path')

const url = pathToFileURL(resolve(process.argv[2] || __dirname + '/../index.html')).href

async function check(browser) {
  const page = await browser.newPage({ viewport: {width: 1280, height: 720} })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', r => {
    if (/^https?:/.test(r.url())) errors.push('Unexpected network request ' + r.url())
  })
  await page.goto(url)
  await page.waitForFunction(() => map.w && document.fonts.status === 'loaded')
  const targetPosition = () => page.evaluate(() => {
    const [x,y] = map.project(round.target.focus)
    return [x, y + map.canvas.getBoundingClientRect().top]
  })
  const original = await page.textContent('#country')
  assert.equal(await page.textContent('#time'), '00:00')
  await page.click('#skip')
  assert.notEqual(await page.textContent('#country'), original)
  assert.equal(await page.evaluate(() => round.queue.at(-1).name), original)
  await page.click('#help')
  const clock = await page.textContent('#time')
  await page.waitForTimeout(1100)
  assert.equal(await page.textContent('#time'), clock)
  await page.keyboard.press('Escape')
  await page.click('#plus')
  await page.mouse.move(320, 310)
  await page.mouse.down()
  await page.mouse.move(420, 390, {steps: 6})
  await page.mouse.up()
  assert.equal(await page.evaluate(() => map.zoom > 1 && map.center[0] < 0 && !round.answers.length), true)
  await page.click('#fit')
  await page.mouse.click(...await targetPosition())
  assert.equal(await page.textContent('#found'), '1')
  await page.waitForFunction(() => !feedbackTimer)
  const [tx] = await targetPosition()
  const oceanX = tx > 640 ? 40 : 1240
  await page.mouse.move(oceanX, 125)
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -800)
  await page.waitForFunction(() => map.zoom > 4)
  await page.mouse.click(oceanX, 125)
  await page.waitForSelector('#marker')
  assert.equal(await page.textContent('#missed'), '1')
  assert.equal(await page.evaluate(() => map.zoom), 1)
  const missed = await page.textContent('#country')
  await page.click('#end')
  await page.click('#finish')
  assert.equal(await page.textContent('#score'), '1 / 197')
  await page.click('#practice')
  assert.equal(await page.textContent('#country'), missed)
  assert.ok(await page.isDisabled('#skip'))
  await page.mouse.click(...await targetPosition())
  await page.waitForSelector('#results[open]')
  assert.equal(await page.textContent('#score'), '1 / 1')
  await page.click('#restart')
  assert.equal(await page.textContent('#found'), '0')
  console.log('Passed controls, scoring, timer pause, map gestures and missed-country replay')

  // Fast-forward only the inter-guess delay. Use real Canvas hit tests at
  // the camera's default position and check each precise country interior.
  const result = await page.evaluate(() => {
    const failures = []
    $('#sound').click()
    map.ctx.save()
    map.ctx.resetTransform()
    for (const c of world.countries) {
      if (!map.ctx.isPointInPath(map.shapes.get(c.id), ...c.focus, 'evenodd')) failures.push(c.name)
    }
    map.ctx.restore()
    for (let i = 0; i < world.countries.length; i++) {
      const xy = map.project(round.target.focus)
      const point = map.unproject(xy.map(Math.round))
      const el = document.elementFromPoint(xy[0], xy[1] + map.canvas.getBoundingClientRect().top)
      if (el !== map.canvas || !map.hit(round.target, point, false)) failures.push(round.target.name)
      guess(point, false)
      next()
    }
    return { failures, score: $('#score').textContent, history: $('#best').textContent }
  })
  assert.deepEqual(result.failures, [])
  assert.equal(result.score, '197 / 197')
  assert.match(result.history, /197 \/ 197/)
  await page.click('#results [data-close]')
  await page.click('#skip')
  assert.equal(await page.evaluate(() => round.queue.length), 197)
  console.log('Passed all 197 country positions, full round, best score and restart')

  const phone = await browser.newPage({
    isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2
  })
  phone.on('pageerror', e => errors.push(e.message))
  await phone.goto(url)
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
  assert.deepEqual(errors, [])
  console.log('Passed touch controls. No page errors or external requests')
}

;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
  try { await check(browser) } finally { await browser.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
