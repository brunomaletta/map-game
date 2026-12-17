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

function formatTime(seconds) {
  return [Math.floor(seconds / 60), seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':')
}

if (typeof module !== 'undefined') module.exports = { deal, Round, formatTime }
