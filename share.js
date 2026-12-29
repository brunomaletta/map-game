// Shared links work from the offline build, too. Nothing is uploaded.
const gameURL = 'https://brunomaletta.github.io/map-game/'

function initSharing() {
  const dialog = $('#sharing')
  const status = $('#shareStatus')
  const field = $('#resultURL')
  const canSend = typeof navigator.share === 'function'
  let picture, request = 0
  const message = text => { status.textContent = text }
  function revoke() {
    request++
    if (picture) URL.revokeObjectURL($('#picture').src)
    $('#picture').removeAttribute('src')
    picture = null
  }
  dialog.addEventListener('close', revoke)

  async function openShare() {
    if (!ended) return
    const game = round, time = seconds()
    const id = ++request
    const title = quiz.id === 'world' ? 'Borderless' : 'Borderless · ' + quiz.label
    const trip = game instanceof PanoramaMatch
    const summary = trip ? title + ' · ' + game.summary() :
      game instanceof TeamMatch ? title + ' · ' + matchTitle() + ' · ' + game.answers.length + '/' + game.total + ' turns' :
      title + ' · ' + game.found + '/' + game.total + ' ' + quiz.plural + ' · ' + pointsFormat.format(game.points) + ' points'
    function ready() {
      if (!picture || !field.value) return
      const caption = summary + '\n' + field.value
      const native = canSend && navigator.canShare?.({files: [picture], text: caption})
      $('#sendBoth span').textContent = native ? 'Share picture + link' : 'Save PNG + copy link'
      $('#sendBoth').disabled = false
      $('#sendBoth').onclick = native ? () => send({files: [picture], text: caption}) : () => {
        copyLink('Result link copied. Attach the saved PNG and paste the link into your chat.')
        savePicture()
      }
    }
    field.value = ''
    field.hidden = $('#picture').hidden = true
    $('#pictureStatus').textContent = 'Drawing your map…'
    $('#pictureStatus').hidden = false
    $('#copyLink').disabled = $('#savePicture').disabled = true
    $('#sendBoth').disabled = true
    $('#sendLink').hidden = $('#sendPicture').hidden = $('#copyPicture').hidden = true
    message(game instanceof TeamMatch || trip && game.multi ? 'The link includes team names, standings and guesses.' :
      'The link opens the interactive map and results. Your personal bests stay private.')
    openDialog(dialog)

    // Keep link sharing independent of image export or clipboard support.
    const link = trip ? encodePanorama(game) : encodeResult(game, time, quiz.countries)
    link.then(hash => {
      if (id !== request) return
      field.value = gameURL + hash
      $('#copyLink').disabled = false
      $('#sendLink').hidden = !canSend
      ready()
    }).catch(() => {
      if (id === request) message('Couldn’t create the link. You can still save the picture.')
    })
    try {
      await document.fonts.ready
      await $('h1 img').decode()
      if (id !== request) return
      const blob = await resultPicture(game, time)
      if (!blob) throw new Error('PNG encoding failed')
      if (id !== request) return
      picture = new File([blob], 'Borderless-result.png', {type: 'image/png'})
      $('#picture').src = URL.createObjectURL(picture)
      $('#picture').hidden = $('#savePicture').disabled = false
      $('#pictureStatus').hidden = true
      const sendFile = canSend && navigator.canShare?.({files: [picture]})
      $('#sendPicture').hidden = !sendFile
      $('#copyPicture').hidden = sendFile || !navigator.clipboard?.write || !window.ClipboardItem
      ready()
    } catch {
      if (id === request) $('#pictureStatus').textContent = 'Couldn’t draw the picture. Try sharing the link.'
    }
  }
  for (const button of document.querySelectorAll('.share-open')) {
    button.append($('#shareButton').content.cloneNode(true))
    button.onclick = openShare
  }
  async function copyLink(success) {
    try {
      await navigator.clipboard.writeText(field.value)
      message(success)
    } catch {
      field.hidden = false
      field.select()
      message('Select and copy the link above.')
    }
  }
  $('#copyLink').onclick = () => copyLink('Result link copied.')
  function savePicture() {
    const link = document.createElement('a')
    link.href = $('#picture').src
    link.download = picture.name
    link.click()
  }
  $('#savePicture').onclick = savePicture
  $('#copyPicture').onclick = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({'image/png': picture})])
      message('Picture copied.')
    } catch { message('Couldn’t copy the picture. Choose Save PNG to download it.') }
  }
  async function send(data) {
    try {
      await navigator.share(data)
      if (data.files && data.text) message('If your chat left out the caption, copy the link and paste it separately.')
    } catch (error) {
      if (error.name !== 'AbortError') message('Sharing is unavailable here. Copy the link or save the PNG.')
    }
  }
  $('#sendLink').onclick = () => send({title: 'Borderless results', url: field.value})
  $('#sendPicture').onclick = () => send({files: [picture]})
  $('#sendBoth').prepend($('#shareButton').content.querySelector('svg').cloneNode(true))
}

// Draw at a fixed size independent of the viewport and the player's zoom.
function resultPicture(game, time) {
  const trip = game instanceof PanoramaMatch
  const mode = trip ? game.mode : quizFor(game.quizId || 'world', game.filter)
  const teams = game instanceof TeamMatch
  const countries = teams ? game.turns.map(t => t.country) : game.countries
  const groups = trip ? [] : regionStats(game.legacyCountries || mode.countries, game.answers, countries)
  const perfect = new Set(groups.filter(g => g.perfect).map(g => g.name))
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1440
  const ctx = canvas.getContext('2d')
  const white = '#fff9ee', gold = '#ffce58', mint = '#61e0ae', lime = '#c0fa6b'
  const coral = '#ff887d', pale = '#accbdc', line = '#94c2dd42'
  const format = n => pointsFormat.format(n)
  function text(value, x, y, size, weight, color, align = 'left', width = 1400) {
    ctx.textAlign = align
    ctx.textBaseline = 'middle'
    ctx.font = weight + ' ' + size + 'px Outfit, sans-serif'
    ctx.fillStyle = color
    ctx.fillText(value, x, y, width)
  }
  function rule(x, y, w, h = 2) {
    ctx.fillStyle = line
    ctx.fillRect(x, y, w, h)
  }
  function star(x, y, radius, color, points = 5) {
    ctx.beginPath()
    for (let i = 0; i < points * 2; i++) {
      const angle = Math.PI * i / points
      const r = i % 2 === 0 ? radius : radius * (points === 5 ? .48 : .25)
      ctx.lineTo(x + Math.sin(angle) * r, y - Math.cos(angle) * r)
    }
    ctx.fillStyle = color
    ctx.fill()
  }
  const bg = ctx.createLinearGradient(0, 0, 0, 1440)
  bg.addColorStop(0, '#102c40')
  bg.addColorStop(.46, '#071b33')
  bg.addColorStop(1, '#0d2639')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, 1440, 1440)

  // The same shading and hand-drawn texture as the playable globe.
  const globe = new Globe(document.createElement('canvas'), resultMap(mode.data, game))
  globe.w = globe.canvas.width = mode.data.home ? 1152 : 630
  globe.h = globe.canvas.height = 630
  globe.buffer.canvas.width = globe.w * 2
  globe.buffer.canvas.height = globe.h * 2
  globe.origin = [globe.w / 2, 315]
  globe.base = mode.data.home ? globe.h * mode.data.fit[1] : 298
  globe.zoom = 1
  globe.answers = game.answers || []
  globe.review = true
  globe.perfect = perfect
  let seed = 42
  const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32
  for (let i = 0; i < 800; i++) {
    const x = random() * 1440, y = random() * 660 + 285
    ctx.fillStyle = 'rgba(181,229,255,' + (.1 + random() * .55) + ')'
    ctx.beginPath()
    ctx.arc(x, y, random() * 1.8, 0, 2 * Math.PI)
    ctx.fill()
  }
  for (const [x, y, r] of [[64, 392, 13], [644, 343, 9], [741, 467, 11], [1380, 827, 13], [90, 840, 8], [1250, 324, 7], [725, 799, 7]]) {
    star(x, y, r, r > 10 ? gold : white, 4)
  }
  if (mode.data.home) {
    globe.center = mode.data.home
    globe.orient()
    globe.paint()
    if (trip) for (const result of game.history) paintPins(globe,result)
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(144, 301, globe.w, globe.h, 38)
    ctx.clip()
    ctx.drawImage(globe.canvas, 144, 301)
    ctx.restore()
  } else for (const [x, center] of [[381, [-88, 12]], [1059, [72, 17]]]) {
    const halo = ctx.createRadialGradient(x, 616, 286, x, 616, 395)
    halo.addColorStop(0, '#54d8fc99')
    halo.addColorStop(.32, '#1b9dd957')
    halo.addColorStop(1, '#147ec300')
    ctx.fillStyle = halo
    ctx.fillRect(x - 400, 215, 800, 802)
    globe.center = center
    globe.orient()
    globe.paint()
    if (trip) for (const result of game.history) paintPins(globe,result)
    ctx.drawImage(globe.canvas, x - 315, 301)
  }

  // A separate SVG loaded via file:// would prevent canvas export. The
  // standalone build embeds it, and Pages serves it on the same origin.
  const logo = $('h1 img')
  const showLogo = !logo.src.startsWith('file:')
  if (showLogo) ctx.drawImage(logo, 65, 37, 70, 70)
  text('Borderless', showLogo ? 148 : 70, 73, 48, 800, white)
  const category = teams || trip && game.multi ? 'TEAM MATCH' : game.sample ? 'SAMPLE ROUND' : game.practice ? 'PRACTICE' : 'SOLO ROUND'
  ctx.letterSpacing = '3px'
  text(mode.id === 'world' ? category : mode.label.toUpperCase() + ' · ' + category, 1370, 75, 25, 700, gold, 'right', 840)
  ctx.letterSpacing = '0px'
  rule(70, 130, 1300)
  function stat(x, value, label, color, width, size = 58) {
    text(value, x, 196, size, 750, color, 'center', width)
    ctx.letterSpacing = '2px'
    text(label, x, 251, 23, 650, pale, 'center', width)
    ctx.letterSpacing = '0px'
  }
  if (trip) {
    text(game.summary(),720,215,57,750,gold,'center',1250)
    const rows = game.multi ? game.standings().map(team=>[team.name,format(team.points)+' pts',teamColors[team.index%teamColors.length]])
      : game.history.map(({scene,guesses:[guess]})=>[scene.name,pinDistance(guess)+'   ·   '+format(guess.points)+' pts',white])
    const gap = Math.min(68,375/rows.length)
    rows.forEach(([name,value,color],i)=>{
      const y = 1154+(i-(rows.length-1)/2)*gap
      text(name,130,y,Math.min(36,gap*.8),650,color,'left',640)
      text(value,1310,y,Math.min(36,gap*.8),700,white,'right',480)
    })
    rule(90,951,1260)
    text(gameURL.slice(8,-1)+'#'+mode.id,720,1390,26,550,pale,'center')
    return new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
  }
  const ranking = teams ? game.standings() : null
  if (teams) {
    const first = ranking[0]
    const tie = first.played && first.average === ranking[1].average
    const complete = game.answers.length === game.total
    stat(335, !first.played ? 'No guesses' : tie ? 'Tied' : first.name,
      complete ? 'FIRST PLACE' : 'CURRENT LEAD', gold, 525)
    stat(802, average(first), 'AVG POINTS', white, 270)
    stat(1160, game.answers.length + ' / ' + game.total, 'TURNS PLAYED', white, 350)
    rule(620, 174, 2, 82)
    rule(975, 174, 2, 82)
  } else {
    stat(246, game.found + ' / ' + game.total, mode.plural.toUpperCase() + ' FOUND', gold, 360, 70)
    stat(637, format(game.points), 'POINTS', white, 338)
    stat(974, game.accuracy === null ? '—' : (game.accuracy * 100).toFixed(1) + '%', 'ACCURACY', white, 261)
    stat(1255, formatTime(time), 'TIME', white, 230)
    for (const x of [449, 825, 1120]) rule(x, 174, 2, 82)
  }
  const hits = game.answers.filter(a => a.correct).length
  const left = game.total - game.answers.length
  const noun = mode.data.physical ? (perfect.size === 1 ? 'category' : 'categories') : (perfect.size === 1 ? 'region' : 'regions')
  const legend = [[perfect.size + ' perfect ' + noun, lime],
    [hits + ' found', mint], [(game.answers.length - hits) + ' missed', coral]]
  if (left) legend.push([left + ' unplayed', white])
  const space = legend.length === 4 ? 315 : 340
  legend.forEach(([value, color], i) => {
    const x = 720 + (i - (legend.length - 1) / 2) * space
    ctx.font = '600 28px Outfit'
    const marker = x - ctx.measureText(value).width / 2 - 10
    if (i === 0) star(marker, 966, 17, color)
    else {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(marker, 966, 10, 0, Math.PI * 2)
      ctx.fill()
    }
    text(value, marker + 25, 966, 28, 600, color)
  })
  rule(70, 1010, 1300)
  if (teams) {
    const count = Math.min(6, ranking.length)
    const rowHeight = Math.min(100, 278 / count)
    const fontSize = count <= 4 ? 36 : 30
    for (const [label, x] of [['TEAM', 86], ['HITS', 820], ['POINTS', 1080], ['AVERAGE', 1350]]) {
      text(label, x, 1045, 23, 700, pale, x === 86 ? 'left' : 'right')
    }
    ranking.slice(0, count).forEach((team, i) => {
      const y = 1210 + (i - (count - 1) / 2) * rowHeight
      if (i && rowHeight > 60) rule(86, y - rowHeight / 2, 1264, 1)
      text(team.name, 86, y, fontSize, 650, teamColors[team.index % teamColors.length], 'left', 540)
      text(team.hits + ' / ' + team.played, 820, y, fontSize, 600, white, 'right')
      text(format(team.points), 1080, y, fontSize, 600, white, 'right')
      text(average(team), 1350, y, fontSize, 700, gold, 'right')
    })
    if (ranking.length > count) text('Top 6 of ' + ranking.length + ' teams', 720, 1361, 22, 550, pale, 'center')
  } else {
    const ordered = [...groups].sort((a, b) => b.found / b.total - a.found / a.total)
    const rows = Math.ceil(ordered.length / 2)
    const gap = Math.min(62, 348 / rows)
    ordered.forEach((group, i) => {
      const single = ordered.length === 1
      const x = single ? 410 : i < rows ? 76 : 754
      const y = 1193 + (i % rows - (rows - 1) / 2) * gap
      const color = group.perfect ? lime : white
      text(group.name, x, y, 28, 600, color, 'left', 235)
      if (group.perfect) star(x + 246, y, 13, lime)
      ctx.save()
      ctx.beginPath()
      ctx.roundRect(x + 273, y - 6, 198, 12, 6)
      ctx.clip()
      ctx.fillStyle = '#456074'
      ctx.fillRect(x + 273, y - 6, 198, 12)
      ctx.fillStyle = coral
      ctx.fillRect(x + 273, y - 6, 198 * group.played / group.total, 12)
      ctx.fillStyle = group.perfect ? lime : mint
      ctx.fillRect(x + 273, y - 6, 198 * group.found / group.total, 12)
      ctx.restore()
      text(group.found + ' / ' + group.total, x + 610, y, 28, 650, color, 'right')
    })
  }
  rule(70, 1390, 380)
  rule(990, 1390, 380)
  text(gameURL.slice(8, -1), 720, 1390, 26, 550, pale, 'center')
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
}
