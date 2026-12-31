// Embed all assets for a single portable file. No build step is needed to
// play from the source tree.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'

const read = (file, encoding = 'utf8') => readFileSync(new URL('../' + file, import.meta.url), encoding)
const data = (file, mime) => 'data:' + mime + ';base64,' + read(file, 'base64')
const scripts = []

let html = read('index.html')
  .replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, file) => '<style>\n' + read(file) + '</style>')
  .replace(/assets\/\w+\.woff2/g, file => data(file, 'font/woff2'))
  .replace(/assets\/\w+\.svg/g, file => data(file, 'image/svg+xml'))
  .replace('assets/scene-preview.webp', () => data('assets/scene-preview.webp','image/webp'))
  .replace(/<script defer src="([^"]+)"><\/script>/g, (_, file) => {
    let script = read(file)
    if (file === 'panorama.js') {
      const scenes = JSON.parse(read('assets/scenes.js').split('const scenes = ')[1])
      const images = Object.fromEntries(scenes.map(({id}) => [id,data('assets/scenes/'+id+'.webp','image/webp')]))
      script = script.replace("'assets/scenes/' + id + '.webp'",'embeddedScenes[id]')
      script = 'const embeddedScenes = ' + JSON.stringify(images) + '\n' + script
    }
    if (file === 'trivia.js') {
      const names = readdirSync(new URL('../assets/trivia/', import.meta.url))
      const images = Object.fromEntries(names.map(name => [name, data('assets/trivia/' + name,
        'image/' + name.split('.').pop().replace('jpg', 'jpeg'))]))
      script = script.replace("'assets/trivia/' + photo", 'embeddedTrivia[photo]')
      script = 'const embeddedTrivia = ' + JSON.stringify(images) + '\n' + script
    }
    if (file === 'physical.js') {
      const cards = JSON.parse(read('scripts/features.json'))
      const images = Object.fromEntries(cards.map(({photo}) => [photo, data('assets/photos/' + photo,
        'image/' + photo.split('.').pop().replace('jpg', 'jpeg'))]))
      script = script.replace("'assets/photos/' + c.photo", () => 'embeddedPhotos[c.photo]')
      script = 'const embeddedPhotos = ' + JSON.stringify(images) + '\n' + script
    }
    scripts.push('<script>\n' + script + '</script>')
    return ''
  })

const credits = ['Made with Natural Earth.', read('assets/geo-LICENSE.txt'), read('assets/flags-LICENSE.txt'),
  read('assets/outfit-LICENSE.txt'), read('assets/mandarin-LICENSE.txt')]
html = html.replace('</body>', () => scripts.join('\n') + '\n<!--\n' + credits.join('\n') + '\n-->\n</body>')
writeFileSync(process.argv[2] || 'Borderless.html', html)
