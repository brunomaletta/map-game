/** Give each country's area rank independent jitter of ±25% of the deck.
 * Countries close in size can trade places without rigid bucket boundaries.
 */
function deal(countries, random = Math.random) {
  return [...countries].sort((a, b) => b.area - a.area)
    .map((country, rank) => ({ country, key: rank + (random() - .5) * countries.length / 2 }))
    .sort((a, b) => a.key - b.key)
    .map(entry => entry.country)
}

class Round {
  constructor(countries, random) {
    this.queue = deal(countries, random)
    this.total = this.queue.length
    this.answers = []
    this.found = 0
  }

  get target() { return this.queue[0] }
  get missed() { return this.answers.length - this.found }

  skip() {
    if (this.queue.length > 1) this.queue.push(this.queue.shift())
  }

  answer(correct) {
    const country = this.queue.shift()
    this.answers.push({ country, correct })
    if (correct) this.found++
  }
}

// Each team samples one country from each of its own equal-sized area-rank
// bands. Sharing the offset within a band keeps equally sized teams close.
// Reserve one rank per slot, then distribute unused ranks by percentile.
// This keeps every country unique even when all 196 slots are requested.
function teamDeal(countries, teams, random = Math.random) {
  const sorted = [...countries].sort((a, b) => b.area - a.area)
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
  // Space each team's turns across the full match, even with unequal counts.
  return turns.sort((a, b) => a.position - b.position || a.team - b.team)
}

function distancePoints(km) {
  return Math.round(1000 * 2 ** (-km / 1000))
}

class TeamMatch {
  constructor(countries, teams, random) {
    this.teams = teams.map(({name, count}, index) =>
      ({ name, count, index, played: 0, points: 0, hits: 0, average: 0 }))
    this.turns = teamDeal(countries, this.teams, random)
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
    const points = correct ? 1000 : Math.min(999, distancePoints(km))
    team.played++
    if (correct) team.hits++
    team.points += points
    team.average = team.points / team.played
    this.answers.push({ country: this.target, team: team.index, correct, km, points })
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

if (typeof module !== 'undefined') module.exports = { deal, Round, formatTime, TeamMatch, distancePoints }
