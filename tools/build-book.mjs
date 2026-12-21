// Builds public/vendor/book.json: { "<epd>": "ECO Name" } from lichess-org/chess-openings TSVs (CC0).
// usage: node tools/build-book.mjs <dir-with-a..e.tsv>
import { readFileSync, writeFileSync } from 'node:fs'
import { Chess } from '../public/vendor/chess.js'
const dir = process.argv[2], book = {}
for (const f of 'abcde') for (const line of readFileSync(`${dir}/${f}.tsv`, 'utf8').split('\n').slice(1)) {
  const [eco, name, pgn] = line.split('\t'); if (!pgn) continue
  const c = new Chess(); c.loadPgn(pgn)
  const r = new Chess()
  for (const m of c.history()) { r.move(m); const epd = r.fen().split(' ').slice(0, 4).join(' '); book[epd] ??= `${eco} ${name}` }
  book[c.fen().split(' ').slice(0, 4).join(' ')] = `${eco} ${name}` // exact line name wins
}
writeFileSync(new URL('../public/vendor/book.json', import.meta.url), JSON.stringify(book))
console.log(Object.keys(book).length, 'positions')
