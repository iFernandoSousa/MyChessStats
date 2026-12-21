// Pure analysis logic: win%, accuracy, move classification, coach text. No DOM, no engine.
import { Chess } from './vendor/chess.js'

// Lichess formulas (lila: WinPercent.scala / AccuracyPercent.scala)
export const winFromCp = cp => {
  const c = Math.max(-1000, Math.min(1000, cp))
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1)
}
export const moveAccuracy = (winBefore, winAfter) => {
  const a = 103.1668100711649 * Math.exp(-0.04354415386753951 * Math.max(0, winBefore - winAfter)) - 3.166924740191411
  return Math.max(0, Math.min(100, a + 1)) // lila adds +1 "uncertainty bonus"
}
// ponytail: lila weights by volatility windows; plain (arith + harmonic)/2 is close enough for a review.
export const gameAccuracy = accs => {
  if (!accs.length) return null
  const arith = accs.reduce((s, a) => s + a, 0) / accs.length
  const harm = accs.length / accs.reduce((s, a) => s + 1 / Math.max(a, 1), 0)
  return (arith + harm) / 2
}

// Expected-points loss bands (chess.com "How are moves classified")
export const BANDS = { excellent: 0.02, good: 0.05, inaccuracy: 0.10, mistake: 0.20 }
export const ERRORS = new Set(['inaccuracy', 'mistake', 'miss', 'blunder'])

const BOOK_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M2.5 5.2C5.3 4.1 8.6 4.3 11 6v13.3c-2.4-1.6-5.6-1.8-8.5-.8zM21.5 5.2c-2.8-1.1-6.1-.9-8.5.8v13.3c2.4-1.6 5.6-1.8 8.5-.8z"/></svg>'
export const CLASSES = {
  brilliant:  { label: 'Brilhante',  icon: '!!', color: '#22ada0', verb: 'é brilhante' },
  great:      { label: 'Ótimo',      icon: '!',  color: '#5a8fd0', verb: 'é um ótimo lance' },
  best:       { label: 'Melhor',     icon: '★',  color: '#5fb36f', verb: 'é o melhor lance' },
  excellent:  { label: 'Excelente',  icon: '✓',  color: '#5fb36f', verb: 'é excelente' },
  good:       { label: 'Bom',        icon: '✓',  color: '#83a170', verb: 'é bom' },
  book:       { label: 'Teoria',     icon: BOOK_SVG, color: '#a98b6c', verb: 'é um lance de teoria' },
  inaccuracy: { label: 'Imprecisão', icon: '?!', color: '#e3b23c', verb: 'é uma imprecisão' },
  mistake:    { label: 'Erro',       icon: '?',  color: '#ec8a3f', verb: 'é um erro' },
  miss:       { label: 'Chance perdida', icon: '✕', color: '#ea6a5c', verb: 'perdeu uma chance' },
  blunder:    { label: 'Erro grave', icon: '??', color: '#dc4a43', verb: 'é um erro grave' },
}

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }
const NAME = { p: 'um peão', n: 'um cavalo', b: 'um bispo', r: 'uma torre', q: 'a dama', k: 'o rei' }

// ponytail: naive sacrifice detector (moved piece left en prise for net material); no SEE.
export function isSacrifice(fenAfter, move) {
  if (move.piece === 'p' || move.piece === 'k') return false
  const c = new Chess(fenAfter), them = c.turn()
  const attackers = c.attackers(move.to, them)
  if (!attackers.length) return false
  const defended = c.attackers(move.to, move.color).length > 0
  const cheapest = Math.min(...attackers.map(sq => VAL[c.get(sq).type] || 99))
  const hanging = !defended || cheapest < VAL[move.piece]
  return hanging && VAL[move.piece] - (move.captured ? VAL[move.captured] : 0) >= 2
}

/**
 * pos[i]: { fen, win (white %), best (uci), pv: [uci], second (white %|null) } for i=0..n
 * moves[i]: chess.js verbose move from pos[i] to pos[i+1]
 * inBook(i): whether position after move i is a known opening position
 */
export function classifyGame(pos, moves, inBook = () => false) {
  const out = []
  let book = true
  moves.forEach((m, i) => {
    const sgn = m.color === 'w' ? 1 : -1
    const mv = w => (sgn === 1 ? w : 100 - w) // mover's point of view
    const before = mv(pos[i].win), after = mv(pos[i + 1].win)
    const loss = Math.max(0, before - after) / 100
    const uci = m.from + m.to + (m.promotion || '')
    let cls
    book = book && inBook(i)
    if (book) cls = 'book'
    else if (uci === pos[i].best || loss < 0.005) {
      cls = 'best'
      const second = pos[i].second == null ? null : mv(pos[i].second)
      const recapture = moves[i - 1]?.captured && moves[i - 1].to === m.to // obvious, not "great"
      if (uci === pos[i].best && !recapture && second != null && before - second >= 20 && before < 90) cls = 'great'
      if (before < 95 && after >= 45 && isSacrifice(pos[i + 1].fen, m)) cls = 'brilliant'
    }
    else if (loss < BANDS.excellent) cls = 'excellent'
    else if (loss < BANDS.good) cls = 'good'
    else if (loss < BANDS.inaccuracy) cls = 'inaccuracy'
    else if (loss < BANDS.mistake) cls = 'mistake'
    else cls = 'blunder'
    // Miss: opponent just erred and you didn't punish it (but didn't fall below where you were before their error).
    const prev = out[i - 1]
    if (prev && ['mistake', 'blunder'].includes(prev.cls) && loss >= BANDS.inaccuracy && after >= mv(pos[i - 1].win) - 5) cls = 'miss'
    out.push({ cls, loss, before, after, acc: moveAccuracy(before, after), color: m.color })
  })
  return out
}

// Phase by ply / material. ponytail: crude, endgame = ≤ 13 points of non-pawn material on board.
export function phaseOf(fen, ply) {
  const board = fen.split(' ')[0]
  const mat = [...board].reduce((s, ch) => s + ('nbrq'.includes(ch.toLowerCase()) ? VAL[ch.toLowerCase()] : 0), 0)
  if (mat <= 13) return 'endgame'
  return ply < 20 ? 'opening' : 'middlegame'
}

export function uciToSan(fen, ucis, max = 6) {
  const c = new Chess(fen), san = []
  for (const u of ucis.slice(0, max)) {
    try { san.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san) } catch { break }
  }
  return san
}

// UCI score is from side-to-move's view; normalize to White's. Returns { cp|mate, win }.
export function toWhite(kind, val, turn) {
  const v = turn === 'w' ? val : -val
  return kind === 'mate' ? { mate: v, win: v > 0 ? 100 : 0 } : { cp: v, win: winFromCp(v) }
}

export function evalLabel(p) {
  if (p.mate != null) return p.mate === 0 ? (p.win > 50 ? '1-0' : p.win < 50 ? '0-1' : '½') : (p.mate > 0 ? 'M' : '-M') + Math.abs(p.mate)
  return (p.cp >= 0 ? '+' : '') + (p.cp / 100).toFixed(2)
}

// Coach text for move i. Returns { title, lines: [] }
export function explain(i, pos, moves, cls, bookName, me) {
  const m = moves[i], c = cls[i], info = CLASSES[c.cls]
  const title = `${m.san} ${info.verb}`
  const lines = []
  const bestSan = uciToSan(pos[i].fen, [pos[i].best], 1)[0]
  const line = uciToSan(pos[i].fen, pos[i].pv, 6).join(' ')
  if (c.cls === 'book') lines.push(bookName ? `Abertura: ${bookName}.` : 'Ainda na teoria de abertura.')
  else if (c.cls === 'brilliant') lines.push('Sacrifício correto: você entregou material e a posição continua boa.')
  else if (c.cls === 'great') lines.push('Era o único lance que mantinha a avaliação — todas as alternativas pioravam bastante.')
  else if (c.cls === 'best') lines.push('Exatamente o que o motor jogaria.')
  else if (bestSan) lines.push(`O melhor era ${bestSan}. Linha: ${line}`)

  if (ERRORS.has(c.cls)) {
    // What does the opponent get now? Engine's best reply in the position after the move.
    const after = pos[i + 1]
    const reply = after.pv?.[0]
    if (c.cls === 'miss') lines.unshift('O adversário tinha acabado de errar, e você não aproveitou.')
    if (reply) {
      const r = new Chess(after.fen)
      let mv; try { mv = r.move({ from: reply.slice(0, 2), to: reply.slice(2, 4), promotion: reply[4] }) } catch {}
      if (mv) {
        if (after.mate != null && after.mate !== 0 && Math.sign(after.mate) !== (m.color === 'w' ? 1 : -1))
          lines.push(`Isso permite ${mv.san}, com mate em ${Math.abs(after.mate)}.`)
        else if (mv.captured && m.captured && mv.to === m.to) // recapture: a trade, not a free piece
          lines.push(VAL[mv.captured] > VAL[m.captured] ? `Depois de ${mv.san}, ${NAME[mv.captured]} sai em troca de ${NAME[m.captured]}.` : `A resposta é ${mv.san}, recapturando.`)
        else if (mv.captured) lines.push(`Isso permite ${mv.san}, ganhando ${NAME[mv.captured]}.`)
        else lines.push(`A ameaça agora é ${mv.san}.`)
      }
    }
    lines.push(`${m.color === me ? 'Sua chance de vitória' : `A chance de vitória ${m.color === 'w' ? 'das brancas' : 'das pretas'}`} caiu de ${c.before.toFixed(0)}% para ${c.after.toFixed(0)}%.`)
  }
  return { title, lines }
}

export function summarize(cls, moves, pos, me) {
  const res = {}
  for (const color of ['w', 'b']) {
    const mine = cls.filter(c => c.color === color)
    const counts = Object.fromEntries(Object.keys(CLASSES).map(k => [k, mine.filter(c => c.cls === k).length]))
    const phases = {}
    for (const ph of ['opening', 'middlegame', 'endgame']) {
      const accs = cls.map((c, i) => [c, i]).filter(([c, i]) => c.color === color && phaseOf(pos[i].fen, i) === ph).map(([c]) => c.acc)
      phases[ph] = gameAccuracy(accs)
    }
    res[color] = { accuracy: gameAccuracy(mine.map(c => c.acc)), counts, phases }
  }
  // Coach line for the user
  const u = res[me], acc = u.accuracy ?? 0
  const errByPhase = { opening: 0, middlegame: 0, endgame: 0 }
  cls.forEach((c, i) => { if (c.color === me && ERRORS.has(c.cls)) errByPhase[phaseOf(pos[i].fen, i)]++ })
  const worst = Object.entries(errByPhase).sort((a, b) => b[1] - a[1])[0]
  const tips = {
    opening: 'Você teve dificuldade na abertura. Foque no básico: desenvolva cavalos, depois bispos, depois faça o roque.',
    middlegame: 'Seus erros vieram no meio-jogo. Antes de cada lance, pergunte: o que o adversário ameaça? Quais peças minhas estão soltas?',
    endgame: 'O final custou caro. Ative o rei e empurre peões passados.',
  }
  const head = acc >= 90 ? 'Partida excelente!' : acc >= 80 ? 'Boa partida.' : acc >= 65 ? 'Partida com altos e baixos.' : 'Partida difícil — bom material para aprender.'
  res.coach = worst[1] ? `${head} ${tips[worst[0]]}` : `${head} Nenhum erro relevante — parabéns!`
  return res
}
