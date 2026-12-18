// Version 1 uses ISO codes. A world round uses the 196 codes in sorted order
// so a typical chat message can link to the whole globe in a few hundred bytes.
// A hit is null, a miss has a distance (even zero) and -1 means unplayed.
// Recalculate all scores locally. Never accept a total or record from a link.
async function encodeResult(game, time) {
  const team = game instanceof TeamMatch
  const mode = team ? game.turnOrder : game.sample ? 'sample' : game.practice ? 'practice' : 'solo'
  const order = team ? game.turns : [
    ...game.answers.map(a => ({ country: a.country })),
    ...game.queue.map(country => ({ country }))
  ]
  const turns = order.map(({country, team}, i) => {
    const answer = game.answers[i]
    let km = !answer ? -1 : answer.correct ? null : answer.km
    // Drop excess decimals only when both the score and displayed distance survive.
    if (km > 0) {
      for (const unit of [1, 10, 100, 1000]) {
        const rounded = Math.round(km * unit) / unit
        if (distancePoints(rounded) === answer.points && Math.round(rounded) === Math.round(km)
            && (rounded < 1) === (km < 1)) {
          km = rounded
          break
        }
      }
    }
    return team === undefined ? [country.id, km] : [country.id, km, team]
  })
  const full = mode === 'solo' || mode === 'sample'
  const rows = full ? turns.sort(([a], [b]) => a < b ? -1 : 1).map(([, km]) => km) : turns
  const data = [mode, time, team ? game.teams.map(t => t.name) : [], rows]
  let bytes = new TextEncoder().encode(JSON.stringify(data))
  let prefix = '#r1.'
  if (typeof CompressionStream !== 'undefined') {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))
    bytes = new Uint8Array(await new Response(stream).arrayBuffer())
    prefix = '#rz1.'
  }
  return prefix + btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

async function decodeResult(hash, countries) {
  const check = valid => { if (!valid) throw new Error('Invalid result link') }
  check(hash.length < 48000 && /^#rz?1\.[A-Za-z0-9_-]+$/.test(hash))
  const raw = atob(hash.split('.')[1].replaceAll('-', '+').replaceAll('_', '/'))
  let bytes = Uint8Array.from(raw, c => c.charCodeAt(0))
  if (hash.startsWith('#rz')) {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
    const buffer = new Uint8Array(32768)
    let size = 0
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        check(size + value.length <= buffer.length)
        buffer.set(value, size)
        size += value.length
      }
    } finally { await reader.cancel() }
    bytes = buffer.subarray(0, size)
  }
  const [mode, time, names, data] = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes))
  const teams = mode === 'alternate' || mode === 'grouped'
  check(teams || ['solo', 'practice', 'sample'].includes(mode))
  check(Number.isInteger(time) && time >= 0 && time <= 31536000)
  check(Array.isArray(data) && data.length && data.length <= countries.length)
  let rows = data
  if (!teams && mode !== 'practice') {
    check(data.length === countries.length)
    rows = countries.map(c => c.id).sort().map((id, i) => [id, data[i]])
    rows.sort((a, b) => Number(a[1] === -1) - Number(b[1] === -1))
  }
  check(Array.isArray(names) && (teams ? names.length >= 2 && names.length <= rows.length : !names.length))
  check(names.every(name => typeof name === 'string' && name.length <= 18 && name.trim() && !/[\x00-\x1f]/.test(name)))
  check(new Set(names.map(name => name.toLowerCase())).size === names.length)
  const roster = names.map(name => ({name, count: 0}))
  const remaining = new Map(countries.map(c => [c.id, c]))
  let unplayed = false
  const turns = rows.map(row => {
    check(Array.isArray(row) && row.length === (teams ? 3 : 2))
    const [id, km, team] = row
    const country = remaining.get(id)
    check(country)
    remaining.delete(id)
    if (km === -1) unplayed = true
    else check(!unplayed && (km === null || (Number.isFinite(km) && km >= 0 && km <= 20016)))
    if (teams) {
      check(Number.isInteger(team) && team >= 0 && team < roster.length)
      roster[team].count++
    }
    return { country, team }
  })
  const selected = turns.map(t => t.country)
  const game = teams ? new TeamMatch(countries, roster, {turnOrder: mode}) : new Round(selected)
  if (teams) game.turns = turns
  else {
    game.queue = selected.slice()
    game.practice = mode === 'practice'
    game.sample = mode === 'sample'
  }
  for (const [, km] of rows) {
    if (km === -1) break
    game.answer(km === null, km)
    if (teams) game.advance()
  }
  return {game, time}
}
