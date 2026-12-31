// Links are self-contained. The version 2 country numbers refer to the 196
// ISO codes in alphabetical order, independent of area, language or deal.
// Version 3 adds four bits for the board and clue type. Keep the original
// world/name links byte-for-byte stable and always decode them as such.
// Version 4 is for World country names with variable capital bonuses.
const quizIds = ['world', 'capitals', 'china', 'china-capitals', 'brazil', 'brazil-capitals',
  'canada', 'canada-capitals', 'australia', 'australia-capitals', 'features',
  'trivia', 'trivia-fact', 'trivia-daily', 'trivia-fact-daily']
// Version 5 uses the same board IDs for typed answers, without miss distances.
// Version 6 wraps a world format (2–5) with the 197-place roster. Inserting
// EH into the old sorted list would shift every country index after Egypt.
const resultPrefix = /^#(?:rz?1\.|r[2-6]\.)/
function originalWorld(countries) {
  return countries.filter(c => c.id !== 'EH')
}
function validQuizId(id) {
  return quizIds.includes(id) || (id.startsWith('type-') && id !== 'type-features' && !id.startsWith('type-trivia') && quizIds.includes(id.slice(5)))
}
const resultModes = ['solo', 'practice', 'sample', 'alternate', 'grouped']

function checkResult(valid) {
  if (!valid) throw new Error('Invalid result link')
}

function resultBase64(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

// Catch damaged or truncated messages. A shared result is never a record.
function checksum(bytes) {
  let sum = 0
  for (const byte of bytes) sum = (sum * 31 + byte) & 65535
  return sum
}

// Rice-code the gaps between exceptions, e.g. the misses in a strong
// round. A balanced split reduces to one bit per country.
function subsetLayout(size, count) {
  const exceptions = Math.min(count, size - count)
  const width = exceptions ? Math.max(0, Math.floor(Math.log2(size / exceptions)) - 1) : 0
  return {exceptions, width, step: 2 ** width, invert: count > size / 2}
}

async function encodeResult(game, time, countries) {
  const bytes = []
  let offset = 0
  function put(value, width = 8) {
    checkResult(Number.isInteger(value) && value >= 0 && value < 2 ** width)
    for (let i = 0; i < width; i++, offset++) {
      if (!(offset % 8)) bytes.push(0)
      bytes[offset >> 3] |= ((value >> i) & 1) << (offset % 8)
    }
  }
  const ids = (game.legacyCountries || countries).map(c => c.id).sort()
  const teams = game instanceof TeamMatch
  const mode = teams ? game.turnOrder : game.sample ? 'sample' : game.practice ? 'practice' : 'solo'
  const trivia = game.quizId?.startsWith('trivia')
  const typing = game.quizId?.startsWith('type-')
  const quiz = quizIds.indexOf(typing ? game.quizId.slice(5) : game.quizId ?? 'world')
  const capitals = game.capitalScoring
  checkResult(!capitals || (quiz === 0 && !game.sample))
  const format = typing ? 5 : capitals ? 4 : quiz ? 3 : 2
  const expanded = quiz <= 1 && ids.includes('EH')
  if (expanded) put(format, 3)
  if (quiz || typing) put(quiz, 4)
  if (game.quizId === 'features') put(game.filter, 10)
  put(resultModes.indexOf(mode), 3)
  put(Math.min(time, 65535), 16)
  if (time >= 65535) put(time, 25)

  if (teams) {
    put(game.teams.length)
    for (const {index, name} of game.teams) {
      const text = new TextEncoder().encode(name === 'Team ' + (index + 1) ? '' : name)
      put(text.length, 6)
      for (const byte of text) put(byte)
    }
    put(game.total)
    put(game.answers.length)
    for (const [i, turn] of game.turns.entries()) {
      put(ids.indexOf(turn.country.id))
      put(turn.team, Math.ceil(Math.log2(game.teams.length)))
      const answer = game.answers[i]
      if (!answer) continue
      put(+answer.correct, 1)
      if (typing) continue
      if (trivia && !Number.isFinite(answer.km)) { put(32766,15); continue }
      if (answer.correct) {
        if (capitals) put(answer.km, 15)
        continue
      }
      // Retain the precise distance when rounding would change points or
      // the "<1 km" label. Otherwise a whole number of km is sufficient.
      const km = Math.round(answer.km)
      const score = game.quizId === 'features' ? featurePoints : distancePoints
      if (score(km) === answer.points && (km < 1) === (answer.km < 1)) {
        put(km, 15)
      } else {
        put(32767, 15)
        const view = new DataView(new ArrayBuffer(8))
        view.setFloat64(0, answer.km)
        for (const byte of new Uint8Array(view.buffer)) put(byte)
      }
    }
  } else {
    function subset(pool, chosen) {
      put(chosen.size)
      const {width, step, invert} = subsetLayout(pool.length, chosen.size)
      let gap = 0
      for (const id of pool) {
        if (chosen.has(id) === invert) {
          gap++
          continue
        }
        while (gap >= step) {
          put(1, 1)
          gap -= step
        }
        put(0, 1)
        put(gap, width)
        gap = 0
      }
      return pool.filter(id => chosen.has(id))
    }
    const selected = mode === 'practice' || trivia ? subset(ids, new Set(game.countries.map(c => c.id))) : ids
    const played = subset(selected, new Set(game.answers.map(a => a.country.id)))
    const misses = new Map(game.answers.filter(a => !a.correct).map(a => [a.country.id, a.points]))
    for (const id of subset(played, misses)) put(misses.get(id), 10)
    if (capitals) {
      // Solo review only needs the bonus, not the click or its distance.
      const hits = new Map(game.answers.filter(a => a.correct).map(a => [a.country.id, a.bonus]))
      const full = game.answers.every(a => !a.correct || a.points === MAX_POINTS)
      put(+full, 1)
      if (!full) for (const id of played) if (hits.has(id)) put(hits.get(id), 7)
    }
  }
  // Two bits per country preserve the original facts for retries.
  if (trivia) {
    const selected = teams ? game.turns.map(t => t.country) : game.countries
    for (const id of selected.map(c => c.id).sort()) put(game.facts[id],2)
  }
  const sum = checksum(bytes)
  bytes.push(sum >> 8, sum & 255)
  return '#r' + (expanded ? 6 : format) + '.' + resultBase64(bytes)
}

function unpackResult(bytes, countries, maps, version) {
  const data = bytes.subarray(0, -2)
  checkResult(checksum(data) === bytes.at(-2) * 256 + bytes.at(-1))
  let offset = 0
  function read(width = 8) {
    checkResult(offset + width <= data.length * 8)
    let value = 0
    for (let i = 0; i < width; i++, offset++) {
      value |= ((data[offset >> 3] >> (offset % 8)) & 1) << i
    }
    return value
  }
  const expanded = version === 6
  if (expanded) {
    version = read(3)
    checkResult(version >= 2 && version <= 5)
  }
  const typing = version === 5
  const quiz = version === 3 || typing ? read(4) : 0
  const capitals = version === 4
  checkResult(quiz < quizIds.length)
  checkResult(!expanded || quiz <= 1)
  const trivia = quizIds[quiz].startsWith('trivia')
  checkResult(!typing || (!trivia && quizIds[quiz] !== 'features'))
  let filter
  if (quizIds[quiz] === 'features') {
    filter = read(10)
    countries = featureDeck(features, filter)
    checkResult(countries.length)
  } else if (!trivia && quiz >= 2) {
    const key = quizIds[quiz].split('-')[0]
    checkResult(maps?.[key]?.countries)
    countries = maps[key].countries
  } else if (!expanded && !trivia) countries = originalWorld(countries)
  const mode = resultModes[read(3)]
  checkResult(version !== 3 || quiz)
  checkResult(version === 2 || mode !== 'sample')
  let time = read(16)
  if (time === 65535) time = read(25)
  checkResult(mode && time <= 31536000)
  const pool = [...countries].sort((a, b) => a.id < b.id ? -1 : 1)
  let game
  if (mode === 'alternate' || mode === 'grouped') {
    const count = read()
    checkResult(count >= 2 && count <= pool.length)
    const decoder = new TextDecoder('utf-8', { fatal: true })
    const names = Array.from({length: count}, (_, i) => {
      const length = read(6)
      return length ? decoder.decode(Uint8Array.from({length}, () => read())) : 'Team ' + (i + 1)
    })
    const total = read(), played = read()
    checkResult(played <= total && total <= pool.length)
    const capitalDistances = capitals ? new Map() : null
    const turns = Array.from({length: total}, (_, i) => {
      const id = pool[read()]?.id
      const team = read(Math.ceil(Math.log2(count)))
      if (i >= played) return [id, -1, team]
      if (read(1)) {
        if (capitals) {
          const km = read(15)
          checkResult(km <= 20016)
          capitalDistances.set(id, km)
        }
        return [id, null, team]
      }
      if (typing) return [id, undefined, team]
      let km = read(15)
      if (trivia && km === 32766) return [id, undefined, team]
      if (km === 32767) km = new DataView(Uint8Array.from({length: 8}, () => read()).buffer).getFloat64(0)
      checkResult(km >= 0)
      return [id, km, team]
    })
    game = restoreTurns(mode, names, turns, countries, capitalDistances, typing || trivia)
  } else {
    function subset(items) {
      const count = read()
      checkResult(count <= items.length)
      const {exceptions, width, step, invert} = subsetLayout(items.length, count)
      const indices = new Set()
      let index = -1
      for (let i = 0; i < exceptions; i++) {
        while (read(1)) {
          index += step
          checkResult(index < items.length)
        }
        index += 1 + read(width)
        checkResult(index < items.length)
        indices.add(index)
      }
      return items.filter((_, i) => indices.has(i) !== invert)
    }
    const selected = mode === 'practice' || trivia ? subset(pool) : pool
    checkResult(selected.length)
    const played = new Set(subset(selected))
    const misses = new Map(subset([...played]).map(country => [country, read(10)]))
    const full = capitals && read(1)
    game = new Round(selected)
    game.capitalScoring = capitals
    game.practice = mode === 'practice'
    game.sample = mode === 'sample'
    game.queue = [...played, ...selected.filter(c => !played.has(c))]
    for (const country of played) {
      if (misses.has(country)) {
        const points = misses.get(country)
        checkResult(points <= (typing ? 0 : filter ? featurePoints(0) : distancePoints(0)))
        game.record({country, correct: false, points, km: null})
      } else if (capitals) {
        const bonus = full ? MAX_POINTS - COUNTRY_POINTS : read(7)
        checkResult(bonus <= MAX_POINTS - COUNTRY_POINTS)
        game.record({country, correct: true, points: COUNTRY_POINTS + bonus, bonus, km: null})
      } else game.answer(true)
    }
  }
  if (trivia) {
    const selected = game.turns ? game.turns.map(t => t.country) : game.countries
    game.facts = {}
    for (const id of selected.map(c => c.id).sort()) {
      game.facts[id] = read(2)
      checkResult(game.facts[id] < 3)
    }
  }
  const padding = data.length * 8 - offset
  checkResult(padding < 8 && read(padding) === 0)
  game.quizId = (typing ? 'type-' : '') + quizIds[quiz]
  if (!expanded && quiz <= 1) game.legacyCountries = countries
  game.filter = filter
  return {game, time}
}

async function decodeResult(hash, countries, maps) {
  checkResult(hash.length < 48000 && resultPrefix.test(hash))
  const encoded = hash.replace(resultPrefix, '')
  checkResult(/^[A-Za-z0-9_-]+$/.test(encoded))
  const raw = atob(encoded.replaceAll('-', '+').replaceAll('_', '/'))
  let bytes = Uint8Array.from(raw, c => c.charCodeAt(0))
  if (/^#r[2-6]\./.test(hash)) {
    checkResult(resultBase64(bytes) === encoded)
    return unpackResult(bytes, countries, maps, Number(hash[2]))
  }
  // Earlier links used JSON with optional deflate compression.
  if (hash.startsWith('#rz')) {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
    const buffer = new Uint8Array(32768)
    let size = 0
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        checkResult(size + value.length <= buffer.length)
        buffer.set(value, size)
        size += value.length
      }
    } finally { await reader.cancel() }
    bytes = buffer.subarray(0, size)
  }
  const [mode, time, names, data] = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes))
  checkResult(resultModes.includes(mode))
  checkResult(Number.isInteger(time) && time >= 0 && time <= 31536000)
  const legacy = originalWorld(countries)
  const game = restoreTurns(mode, names, data, legacy)
  game.legacyCountries = legacy
  return {game, time}
}

// A hit is null, a miss has a distance (even zero) and -1 means unplayed.
function restoreTurns(mode, names, data, countries, capitalDistances, typing = false) {
  const check = checkResult
  const teams = mode === 'alternate' || mode === 'grouped'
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
    else check(!unplayed && (km === null || (typing && km === undefined) || (Number.isFinite(km) && km >= 0 && km <= 20016)))
    if (teams) {
      check(Number.isInteger(team) && team >= 0 && team < roster.length)
      roster[team].count++
    }
    return { country, team }
  })
  const selected = turns.map(t => t.country)
  const game = teams ? new TeamMatch(countries, roster, {turnOrder: mode}) : new Round(selected)
  game.capitalScoring = !!capitalDistances
  if (teams) game.turns = turns
  else {
    game.queue = selected.slice()
    game.practice = mode === 'practice'
    game.sample = mode === 'sample'
  }
  for (const [id, km] of rows) {
    if (km === -1) break
    game.answer(km === null, km ?? capitalDistances?.get(id))
    if (teams) game.advance()
  }
  return game
}
