// Self-check for analysis.js. Run: node test.mjs
import assert from 'node:assert/strict'
import { Chess } from './public/vendor/chess.js'
import { winFromCp, moveAccuracy, toWhite, classifyGame, isSacrifice, evalLabel, explain } from './public/analysis.js'

assert.equal(winFromCp(0), 50)
assert.ok(winFromCp(300) > 70 && winFromCp(-300) < 30)
assert.ok(Math.abs(moveAccuracy(60, 60) - 100) < 1e-6)
assert.ok(moveAccuracy(70, 40) < 30)
// UCI score is side-to-move: +100 for black = -100 for white
assert.equal(toWhite('cp', 100, 'b').cp, -100)
assert.equal(toWhite('mate', 3, 'b').win, 0)
assert.equal(evalLabel(toWhite('mate', 2, 'w')), 'M2')

// 1.e4 e5 2.Qh5 Nc6 3.Bc4 Nf6?? 4.Qxf7#  — Nf6 must be a blunder for black, Qxf7# best
const c = new Chess(); for (const m of ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#']) c.move(m)
const moves = c.history({ verbose: true })
const w = [52, 52, 52, 45, 55, 55, 100] // white win% before each move
const pos = [...moves.map((m, i) => ({ fen: m.before, win: w[i], best: ({ 2: 'g1f3', 5: 'g7g6' })[i] ?? moves[i].lan, second: null })), { fen: moves.at(-1).after, win: 100 }]
const cls = classifyGame(pos, moves)
assert.equal(cls[5].cls, 'blunder')
assert.equal(cls[6].cls, 'best')
assert.equal(cls[2].cls, 'inaccuracy') // Qh5: 52 -> 45 for white = 0.07
// Miss: opponent blunders, you don't punish
const pos2 = pos.map(p => ({ ...p })); pos2[6] = { ...pos2[6], best: 'h5f7' }; pos2[7] = { ...pos2[7], win: 58 }
const moves2 = moves.slice(); moves2[6] = { ...moves[6], from: 'a2', to: 'a3', lan: 'a2a3', san: 'a3', captured: undefined }
assert.equal(classifyGame(pos2, moves2)[6].cls, 'miss')
// Sacrifice detector
const s = new Chess('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'); const qm = s.move('Qg4')
assert.equal(isSacrifice(s.fen(), qm), true) // 1.e4 d5 2.Qg4: Bc8 takes the queen
// Explanation: a recapture after a queen trade is not "winning the queen"
const t = new Chess(); for (const m of ['d4', 'd5', 'c4', 'dxc4', 'e4', 'e5', 'dxe5', 'Qxd1+']) t.move(m)
const tm = t.history({ verbose: true }), tp = tm.map(m => ({ fen: m.before, pv: [] })).concat({ fen: tm.at(-1).after, pv: ['e1d1'] })
tp[7].best = 'd8d1'; tp[7].pv = ['d8d1']
const tl = explain(7, tp, tm, Object.assign([], { 7: { cls: 'inaccuracy', before: 50, after: 44 } }), null, 'b').lines.join(' ')
assert.ok(tl.includes('recapturando') && !tl.includes('ganhando'), tl)
console.log('ok')
