/** Give each country's area rank independent jitter of ±25% of the deck.
 * Countries close in size can trade places without rigid bucket boundaries.
 */
function ranked(countries, random) {
  if (!countries[0]?.difficulty) return [...countries].sort((a, b) => b.area - a.area)
  // Within each difficulty level, every feature gets an equal chance.
  return countries.map(country => ({country, tie: random()}))
    .sort((a, b) => a.country.difficulty - b.country.difficulty || a.tie - b.tie)
    .map(entry => entry.country)
}

function deal(countries, random = Math.random) {
  return ranked(countries, random)
    .map((country, rank) => ({ country, key: rank + (random() - .5) * countries.length / 2 }))
    .sort((a, b) => a.key - b.key)
    .map(entry => entry.country)
}

const MAX_POINTS = 1000
const HIT_BONUS = 200
const COUNTRY_POINTS = 900
const CAPITAL_RADIUS = 25

function distancePoints(km) {
  return Math.round((MAX_POINTS - HIT_BONUS) * 2 ** (-km / 1000))
}

// Interpolate between the distances shown in How to play. Exact hits
// keep a distinct bonus, even when a miss is just outside the outline.
function featurePoints(km) {
  const steps = [[0, 950], [10, 900], [50, 800], [100, 700], [500, 400], [1000, 200]]
  for (let i = 1; i < steps.length; i++) {
    const [end, b] = steps[i]
    const [start, a] = steps[i - 1]
    if (km <= end) return Math.round(a + (b - a) * (km - start) / (end - start))
  }
  return Math.round(200 * 2 ** (1 - km / 1000))
}

// Give the whole city some room. Beyond that radius, another 225 km
// halves the bonus. A smooth tail still rewards closer long-range hits.
function capitalBonus(km) {
  const excess = Math.max(0, km - CAPITAL_RADIUS)
  return Math.floor((MAX_POINTS - COUNTRY_POINTS) * 225 / (225 + excess))
}

function scoreGuess(country, correct, km, capitalScoring) {
  if (!correct) {
    km ??= Infinity
    return {country, correct, km, points: country.geometry ? featurePoints(km) : distancePoints(km)}
  }
  if (!capitalScoring) return {country, correct, km: 0, points: MAX_POINTS}
  // Use the same whole kilometres on the scoreboard and in shared matches.
  const distance = Math.round(km ?? 0)
  const bonus = capitalBonus(distance)
  return {country, correct, km: distance, bonus, points: COUNTRY_POINTS + bonus}
}

// A team or a practice round may only have a few countries in a region.
// The award still requires every prompt from the full world deck.
function regionStats(countries, answers, selected = countries) {
  const groups = new Map()
  for (const { region: name } of countries) {
    if (!groups.has(name)) groups.set(name, { name, size: 0, total: 0, played: 0, found: 0, points: 0 })
    groups.get(name).size++
  }
  for (const country of selected) groups.get(country.region).total++
  for (const { country, correct, points } of answers) {
    const group = groups.get(country.region)
    group.played++
    if (correct) group.found++
    group.points += points
  }
  return [...groups.values()].filter(group => group.total).map(group => ({
    ...group,
    perfect: group.found === group.size,
    accuracy: group.played ? group.points / (group.played * MAX_POINTS) : null
  })).sort((a, b) => a.name.localeCompare(b.name))
}

class Round {
  constructor(countries, random) {
    this.countries = countries
    this.queue = deal(countries, random)
    this.total = this.queue.length
    this.answers = []
    this.found = 0
    this.points = 0
  }

  get target() { return this.queue[0] }
  get missed() { return this.answers.length - this.found }
  get maxPoints() { return this.total * MAX_POINTS }
  get accuracy() {
    return this.answers.length ? this.points / (this.answers.length * MAX_POINTS) : null
  }

  skip() {
    if (this.queue.length > 1) this.queue.push(this.queue.shift())
  }

  answer(correct, km) {
    return this.record(scoreGuess(this.target, correct, km, this.capitalScoring))
  }

  record(answer) {
    this.queue.shift()
    this.answers.push(answer)
    this.points += answer.points
    if (answer.correct) this.found++
    return answer
  }
}

// Each team samples one country from each of its own equal-sized area-rank
// bands. Sharing the offset within a band keeps equally sized teams close.
// Reserve one rank per slot, then distribute unused ranks by percentile.
// This keeps every country unique even when all 196 slots are requested.
function teamDeal(countries, teams, turnOrder, random) {
  const sorted = ranked(countries, random)
  const remaining = sorted.length - teams.reduce((n, t) => n + t.count, 0)
  if (teams.length < 2 || remaining < 0 || teams.some(t => !Number.isInteger(t.count) || t.count < 1)) {
    throw new RangeError('Choose at least two teams with one or more countries each, within the deck size.')
  }
  const offsets = []
  const turns = []
  teams.forEach(({ count }, team) => {
    for (let i = 0; i < count; i++) {
      offsets[i] ??= random()
      turns.push({ team, position: (i + .5) / count, rank: (i + offsets[i]) / count, tie: random() })
    }
  })
  turns.sort((a, b) => a.rank - b.rank || a.tie - b.tie)
  turns.forEach((turn, i) => {
    turn.country = sorted[i + Math.floor(turn.rank * (remaining + 1))]
  })
  // Use the solo game's loose size order within each team's own selection.
  // Teams with equal quotas share the same shuffle of their size bands.
  const jitter = []
  teams.forEach((_, team) => {
    const slots = turns.filter(turn => turn.team === team)
    let i = 0
    const shuffled = deal(slots.map(slot => slot.country), () => jitter[i++] ??= random())
    slots.forEach((slot, j) => { slot.country = shuffled[j] })
  })
  // Schedule only after dealing so turn order never changes a team's draw.
  if (turnOrder === 'grouped') return turns.sort((a, b) => a.team - b.team || a.position - b.position)
  turns.sort((a, b) => a.position - b.position || a.team - b.team)
  const left = teams.map(t => t.count)
  // If one team has more turns than all the others plus one, consecutive
  // turns are unavoidable. Keep the shorter teams spread across the match.
  if (Math.max(...left) > Math.ceil(turns.length / 2)) return turns

  const schedule = []
  while (turns.length) {
    // A team holding more than half the remaining turns must play now
    // to leave enough other turns between its guesses.
    const required = left.findIndex(n => n > turns.length / 2)
    const previous = schedule.at(-1)?.team
    const next = turns.findIndex(t => required >= 0 ? t.team === required : t.team !== previous)
    const [turn] = turns.splice(next, 1)
    left[turn.team]--
    schedule.push(turn)
  }
  return schedule
}

class TeamMatch {
  constructor(countries, teams, { turnOrder = 'alternate', random = Math.random } = {}) {
    this.teams = teams.map(({name, count}, index) =>
      ({ name, count, index, played: 0, points: 0, hits: 0, average: 0 }))
    this.turnOrder = turnOrder
    this.turns = teamDeal(countries, this.teams, turnOrder, random)
    this.answers = []
    this.turn = 0
  }

  get total() { return this.turns.length }
  get current() { return this.teams[this.turns[this.turn].team] }
  get target() { return this.turns[this.turn].country }
  get result() { return this.answers[this.turn] }
  get last() { return this.turn === this.total - 1 }
  get canSkip() { return !this.result && this.current.count - this.current.played > 1 }

  skip() {
    if (!this.canSkip) return
    // Only rotate the current team's countries. Nobody loses a turn.
    const first = this.target
    let prev = this.turn
    for (let i = prev + 1; i < this.total; i++) {
      if (this.turns[i].team !== this.current.index) continue
      this.turns[prev].country = this.turns[i].country
      prev = i
    }
    this.turns[prev].country = first
  }

  answer(correct, km) {
    if (this.result) return
    const team = this.current
    const answer = scoreGuess(this.target, correct, km, this.capitalScoring)
    answer.team = team.index
    team.played++
    if (correct) team.hits++
    team.points += answer.points
    team.average = team.points / team.played
    this.answers.push(answer)
    return answer
  }

  advance() {
    if (this.result && !this.last) this.turn++
  }

  standings() {
    return [...this.teams].sort((a, b) => Boolean(b.played) - Boolean(a.played) || b.average - a.average)
  }
}

function formatTime(seconds) {
  return [Math.floor(seconds / 60), seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':')
}

if (typeof module !== 'undefined') module.exports = {
  deal, Round, formatTime, TeamMatch, distancePoints, featurePoints, regionStats, capitalBonus, COUNTRY_POINTS, MAX_POINTS
}
