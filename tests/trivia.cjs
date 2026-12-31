// Requires Chrome and playwright-core. Pass the standalone file or Pages URL to check a release.
const {chromium} = require('playwright-core')
const assert = require('node:assert/strict')
const {pathToFileURL} = require('node:url')
const {resolve} = require('node:path')
const src = process.argv[2] || __dirname+'/../index.html'
const url = src.startsWith('https:') ? src : pathToFileURL(resolve(src)).href

async function play(browser,width,height) {
  const touch = width < 800
  const page = await browser.newPage({viewport:{width,height},isMobile:touch,hasTouch:touch,reducedMotion:'reduce'})
  const errors = []
  page.on('pageerror',e=>{errors.push(e.message);console.log('Page error',e.stack)})
  page.setDefaultTimeout(12000)
  const tap = s => touch ? page.tap(s) : page.click(s)
  const idle = () => page.waitForFunction(()=>map.land && !map.request && !map.flight && !map.settle)
  const snap = async name => {
    if (process.env.PREVIEW) await page.screenshot({path:process.env.PREVIEW+width+'-'+name+'.jpg',quality:88})
  }
  const pick = async (mode,count) => {
    if (await page.isVisible('#results')) await tap('#results [data-close]')
    await tap('#chooseMap')
    if (!await page.isChecked('[name=board][value=trivia]')) await tap('[name=board][value=trivia]')
    await tap('[name=triviaMode][value='+mode+']')
    await tap('[name=triviaCount][value="'+count+'"]')
  }
  const choice = async right => {
    const index = await page.evaluate(() => [...$('#triviaChoices').children].findIndex(btn => btn.textContent.endsWith(triviaCard(round.target).clue)))
    assert.ok(index>=0)
    await tap('#triviaChoices button:nth-child('+((index+Number(!right))%4+1)+')')
    await page.waitForSelector('#triviaReveal:not([hidden])')
  }
  const share = async button => {
    await tap(button)
    await page.waitForFunction(()=>!$('#copyLink').disabled && $('#picture').naturalWidth === 1440)
    const hash = new URL(await page.inputValue('#resultURL')).hash
    await tap('#sharing [data-close]')
    return hash
  }
  await page.goto(url+'#trivia')
  await idle()
  assert.equal(await page.evaluate(()=>round.total),10)
  await snap('country')
  await tap('#triviaPass')
  await page.waitForFunction(()=>$('#triviaPhoto').naturalWidth>0)
  await idle()
  await snap('reveal')
  await tap('#expandTrivia')
  assert.ok(await page.isVisible('#photoCredit a'))
  await tap('#photoViewer [data-close]')
  await tap('#triviaCard [data-learning]')
  await snap('globe')
  assert.match(await page.innerText('#learningLegend'),/1 Needs review/)
  await tap('#learning [data-close]')
  await tap('#triviaNext')
  await idle()
  // Target a point of land using the same screen space hit testing as a player.
  await page.evaluate(()=> {map.center=round.target.focus;map.zoom=20;map.update()})
  await idle()
  const point = await page.evaluate(()=>{
    for(let r=0;r<160;r+=2) for(let a=0;a<Math.PI*2;a+=.18) {
      const p=[map.origin[0]+r*Math.sin(a),map.origin[1]+r*Math.cos(a)]
      if (map.canGuess(p) && map.hit(round.target,p)) return [p[0],p[1]+map.canvas.getBoundingClientRect().top]
    }
  })
  assert.ok(point)
  if (touch) await page.touchscreen.tap(...point)
  else await page.mouse.click(...point)
  await page.waitForFunction(()=>round.triviaAnswer?.correct)
  await pick('trivia-fact',5)
  await snap('picker')
  await tap('#playSolo')
  await idle()
  assert.equal(await page.evaluate(()=>round.total),5)
  await snap('choices')
  const first = await page.evaluate(()=>triviaCard(round.target).clue)
  for (let i=0;i<5;i++) {
    await choice(i>0)
    await tap('#triviaNext')
  }
  assert.equal(await page.innerText('#score'),'4 / 5')
  const hash = await share('#shareSolo')
  const history = () => page.evaluate(()=>JSON.stringify(journal.history))
  const personal = await history()
  await page.evaluate(hash=>location.hash=hash,hash)
  await page.waitForFunction(()=>round.shared)
  assert.equal(await page.innerText('#score'),'4 / 5')
  assert.equal(await history(),personal)
  await tap('#practice')
  assert.equal(await page.evaluate(()=>triviaCard(round.target).clue),first)
  await choice(true)
  await tap('#triviaNext')
  await pick('trivia-fact','daily')
  assert.ok(await page.isDisabled('#playTeams'))
  await tap('#playSolo')
  await choice(false)
  await tap('#triviaNext')
  const target = await page.evaluate(()=>round.target.id)
  await page.reload()
  await idle()
  assert.equal(await page.evaluate(()=>round.target.id),target)
  assert.equal(await page.evaluate(()=>round.missed),1)
  await pick('trivia-fact',10)
  await tap('#playTeams')
  const before = await history()
  for (const input of await page.locator('#roster .quota').all()) await input.fill('1')
  await tap('#startMatch')
  await choice(true)
  await tap('#triviaNext')
  await choice(false)
  await tap('#triviaNext')
  await page.waitForSelector('#standings[open]')
  assert.equal(await history(),before)
  assert.equal(await page.evaluate(()=>round.standings()[0].points),1000)
  await tap('#solo')
  await tap('#chooseMap')
  await tap('[name=board][value=world]')
  await tap('#playSolo')
  assert.ok(await page.isHidden('#triviaCard'))
  assert.ok(await page.isVisible('#country'))
  assert.deepEqual(errors,[])
  console.log(width,'passed trivia, globe, photo credits, retries, sharing, daily resume, teams and switching')
  await page.close()
}
;(async()=>{
  const browser=await chromium.launch({channel:'chrome',chromiumSandbox:true})
  try {
    for(const size of [[1240,760],[390,815],[675,370]]) await play(browser,...size)
  } finally { await browser.close() }
})().catch(e=>{console.error(e);process.exitCode=1})
