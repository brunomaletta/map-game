// Embed all assets for a single portable file. No build step is needed to
// play from the source tree.
import { readFileSync, writeFileSync } from 'node:fs'

const read = (file, encoding = 'utf8') => readFileSync(new URL('../' + file, import.meta.url), encoding)
const data = (file, mime) => 'data:' + mime + ';base64,' + read(file, 'base64')
const scripts = []

let html = read('index.html')
  .replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, file) => '<style>\n' + read(file) + '</style>')
  .replace(/assets\/\w+\.woff2/g, file => data(file, 'font/woff2'))
  .replace(/assets\/\w+\.svg/g, file => data(file, 'image/svg+xml'))
  .replace(/<script defer src="([^"]+)"><\/script>/g, (_, file) => {
    scripts.push('<script>\n' + read(file) + '</script>')
    return ''
  })

const credits = ['Made with Natural Earth.', read('assets/geo-LICENSE.txt'), read('assets/flags-LICENSE.txt'),
  read('assets/outfit-LICENSE.txt'), read('assets/mandarin-LICENSE.txt')]
html = html.replace('</body>', () => scripts.join('\n') + '\n<!--\n' + credits.join('\n') + '\n-->\n</body>')
writeFileSync(process.argv[2] || 'Borderless.html', html)
