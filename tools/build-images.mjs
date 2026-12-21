// Renders public/og.png (link preview) and public/apple-touch-icon.png with headless Chrome (macOS path).
// Run: node tools/build-images.mjs
import { execFileSync } from 'node:child_process'
import { writeFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const here = fileURLToPath(new URL('.', import.meta.url)), pub = fileURLToPath(new URL('../public/', import.meta.url))
const shot = (html, out, w, h) => execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
  '--allow-file-access-from-files', `--window-size=${w},${h}`, '--virtual-time-budget=2000', `--screenshot=${out}`, 'file://' + html], { stdio: 'ignore' })

shot(here + 'og.html', pub + 'og.png', 1200, 630)
// iOS masks the corners itself: render the logo full-bleed on its own tile colour.
const icon = here + '.icon.html'
writeFileSync(icon, '<body style="margin:0;background:#7d90a5"><img src="../public/favicon.svg" style="width:180px;height:180px;display:block">')
shot(icon, pub + 'apple-touch-icon.png', 180, 180)
rmSync(icon)
console.log('ok')
