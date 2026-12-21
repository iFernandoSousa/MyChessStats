import { Chess, validateFen } from './vendor/chess.js'
import { CLASSES, ERRORS, BANDS, classifyGame, explain, summarize, evalLabel, toWhite, uciToSan } from './analysis.js'

const $ = id => document.getElementById(id)
const API = 'https://api.chess.com/pub/player/'
const svg = d => `<svg class="i" viewBox="0 0 24 24">${d}</svg>`
const ICON = { chev: svg('<path d="M9 6l6 6-6 6"/>'), check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'), lock: svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>') }

/* ---------------- Labels: chess.com API codes -> Portuguese ---------------- */
const WHY = { lose: '', checkmated: 'xeque-mate', resigned: 'desistência', timeout: 'tempo', abandoned: 'abandono', agreed: 'acordo', repetition: 'repetição', stalemate: 'afogamento', insufficient: 'material insuficiente', '50move': 'regra dos 50 lances', timevsinsufficient: 'tempo × material insuficiente' }
const PACE = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rápida', daily: 'Diária', classical: 'Clássica' }
// "180+2" -> "3+2", "600" -> "10 min", "1/86400" -> "1 dia"
const clock = tc => {
  if (!tc) return ''
  if (tc.includes('/')) { const d = +tc.split('/')[1] / 86400; return `${d} ${d === 1 ? 'dia' : 'dias'}` }
  const [b, inc] = tc.split('+').map(Number), base = b >= 60 ? b / 60 : `${b}s`
  return inc ? `${base}+${inc}` : b >= 60 ? `${base} min` : base
}
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const when = t => {
  const d = new Date(t * 1000), now = new Date(), hm = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  const days = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5)
  if (days === 0) return `hoje, ${hm}`
  if (days === 1) return `ontem, ${hm}`
  if (days === -1) return `amanhã, ${hm}`
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : ''}, ${hm}`
}
const dec = v => v == null ? '–' : v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const RES = { win: ['V', 'Vitória', 'Você venceu'], loss: ['D', 'Derrota', 'Você perdeu'], draw: ['E', 'Empate', 'Empate'], void: ['–', 'Anulada', 'Partida anulada'] }
const outcome = (g, color) => { // from `color`'s side: ['win'|'loss'|'draw'|'void', reason]
  const mine = g[color].result, theirs = g[color === 'white' ? 'black' : 'white'].result
  if (mine === 'aborted') return ['void', '']
  if (mine === 'win') return ['win', WHY[theirs] ?? theirs]
  return [DRAWS.includes(mine) ? 'draw' : 'loss', WHY[mine] ?? mine]
}

/* ---------------- Settings ---------------- */
for (const id of ['onlyMine', 'sound']) {
  $(id).checked = (localStorage[id] ?? (id === 'sound' ? '1' : '0')) === '1'
  $(id).onchange = () => { localStorage[id] = $(id).checked ? '1' : '0'; if (S?.cls) S.mode === 'review' ? (buildStrip(), go(S.idx)) : showSummary() }
}
const onlyMine = () => $('onlyMine').checked
// Is move i "visible" for review (classification, badges, explanation)?
const shown = i => !onlyMine() || S.moves[i].color === S.me
// Moves where "Próximo" stops: something worth explaining.
const STOP = new Set(['brilliant', 'great', 'inaccuracy', 'mistake', 'miss', 'blunder'])
const DRAWS = ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']
const isFinalDraw = i => i === S.moves.length - 1 && DRAWS.includes(S.g.white.result)
// Closing line for the last move: how the game ended, from your point of view.
const endLine = i => {
  if (i !== S.moves.length - 1) return []
  const mine = S.g[S.me === 'w' ? 'white' : 'black'].result
  if (S.moves[i].san.endsWith('#')) return [mine === 'win' ? '<b>Xeque-mate. Você venceu!</b>' : '<b>Xeque-mate. Você perdeu.</b>']
  const [r, why] = outcome(S.g, S.me === 'w' ? 'white' : 'black')
  return [`<b>${RES[r][2]}${why ? ` por ${why}` : ''}.</b>`]
}
const isKey = i => i === S.moves.length - 1 || (shown(i) && STOP.has(S.cls[i].cls))

/* ---------------- Engine ---------------- */
class Engine {
  constructor() {
    this.w = new Worker('vendor/stockfish-19-lite-single.js')
    this.w.onmessage = e => this.on?.(String(e.data))
    this.q = this.wait('uci', l => l === 'uciok')
      .then(() => { this.w.postMessage('setoption name MultiPV value 2'); return this.wait('isready', l => l === 'readyok') })
  }
  wait(cmd, done, onLine) {
    return new Promise(res => { this.on = l => { onLine?.(l); if (done(l)) { this.on = null; res(l) } }; this.w.postMessage(cmd) })
  }
  // Serialized: one position at a time.
  analyse(fen, depth) { return (this.q = this.q.then(() => this.#run(fen, depth))) }
  async #run(fen, depth) {
    const c = new Chess(fen), turn = c.turn()
    if (c.isCheckmate()) return { fen, mate: 0, win: turn === 'w' ? 0 : 100, pv: [] }
    if (c.isDraw() || c.isStalemate()) return { fen, cp: 0, win: 50, pv: [] }
    const lines = {}
    this.w.postMessage('position fen ' + fen)
    await this.wait('go depth ' + depth, l => l.startsWith('bestmove'), l => {
      if (!l.startsWith('info') || !l.includes(' pv ')) return
      const k = +(l.match(/ multipv (\d+)/)?.[1] || 1), s = l.match(/ score (cp|mate) (-?\d+)/)
      if (s) lines[k] = { ...toWhite(s[1], +s[2], turn), pv: l.split(' pv ')[1].trim().split(' ') }
    })
    const a = lines[1]
    return { fen, ...a, best: a.pv[0], second: lines[2]?.win ?? null, lines: [lines[1], lines[2]].filter(Boolean) }
  }
}
let engine
const getEngine = () => (engine ??= new Engine())

/* ---------------- Avatars (public profile, cached per session) ---------------- */
const avatarCache = {}
const getAvatar = u => (avatarCache[u.toLowerCase()] ??= fetch(API + u.toLowerCase()).then(r => r.ok ? r.json() : {}).then(p => p.avatar || null).catch(() => null))

/* ---------------- Book ---------------- */
let bookP
const getBook = () => (bookP ??= fetch('vendor/book.json').then(r => r.json()))
const epd = fen => fen.split(' ').slice(0, 4).join(' ')

/* ---------------- Home: games list ---------------- */
let archives = [], archIdx = 0, me = '', queue = []
const PAGE = 25
$('user').value = localStorage.user || ''
$('login').onsubmit = async e => {
  e.preventDefault()
  me = $('user').value.trim().toLowerCase()
  $('homeMsg').classList.add('hidden'); $('profile').innerHTML = $('live').innerHTML = ''
  for (const id of ['liveTitle', 'doneTitle', 'more']) $(id).classList.add('hidden')
  $('games').innerHTML = '<div class="loading">Carregando partidas…</div>'
  try {
    const [p, a] = await Promise.all([fetch(API + me).then(r => r.ok ? r.json() : Promise.reject(r.status === 404 ? 'notfound' : 'down')), fetch(API + me + '/games/archives').then(r => r.ok ? r.json() : { archives: [] })])
    localStorage.user = me; document.body.classList.add('has-user')
    $('profile').innerHTML = `${p.avatar ? `<img src="${esc(p.avatar)}" alt="">` : ''}<div><b>${esc(p.username || me)}</b>${p.name ? `<br><span class="muted">${esc(p.name)}</span>` : ''}</div>`
    archives = a.archives.slice().reverse(); archIdx = 0; queue = []; $('games').innerHTML = ''
    await Promise.all([loadLive(), loadMore()])
    $('doneTitle').classList.toggle('hidden', !$('live').children.length || !$('games').children.length)
    if (!$('games').children.length && !$('live').children.length) homeMsg('Nenhuma partida de xadrez encontrada para esse usuário.')
  } catch (err) {
    $('games').innerHTML = ''
    homeMsg(err === 'notfound' ? `Não encontramos o usuário “${esc(me)}” no chess.com. Confira a grafia.` : 'Não foi possível falar com o chess.com agora. Tente de novo em instantes.')
  }
}
const homeMsg = html => { $('homeMsg').innerHTML = html; $('homeMsg').classList.remove('hidden') }
$('more').onclick = loadMore
if (localStorage.user) { document.body.classList.add('has-user'); $('login').requestSubmit() }
// Monthly archives can hold hundreds of games: fetch months until a page is filled, render PAGE rows at a time.
async function loadMore() {
  $('more').disabled = true
  try {
    while (queue.length < PAGE && archIdx < archives.length) {
      const { games = [] } = await fetch(archives[archIdx++]).then(r => r.json())
      queue.push(...games.filter(g => g.rules === 'chess' && g.pgn).sort((a, b) => b.end_time - a.end_time))
    }
  } finally { $('more').disabled = false }
  $('games').append(...queue.splice(0, PAGE).map(gameRow))
  $('more').classList.toggle('hidden', !queue.length && archIdx >= archives.length)
}
function gameRow(g) {
  const myColor = g.white.username.toLowerCase() === me ? 'white' : 'black', opp = g[myColor === 'white' ? 'black' : 'white']
  const [res, why] = outcome(g, myColor)
  const done = Object.keys(localStorage).some(k => k.startsWith(`an:${g.uuid}:`))
  const acc = g.accuracies?.[myColor]
  const el = document.createElement('div'); el.className = 'game'
  el.innerHTML = `<div class="res ${res}" title="${RES[res][1]}">${RES[res][0]}</div>
    <div class="who-line"><b>${esc(opp.username)}</b> <span class="muted">${opp.rating}</span></div>
    <div class="meta"><span class="r">${res === 'void' ? 'Partida anulada' : RES[res][1] + (why ? ` por ${esc(why)}` : '')}</span><span>${PACE[g.time_class] ?? esc(g.time_class)} ${clock(g.time_control)}</span><span><i class="side ${myColor[0]}"></i>${myColor === 'white' ? 'Brancas' : 'Pretas'}</span><span>${when(g.end_time)}</span></div>
    <div class="end">${done ? `<span class="tag">${ICON.check}Analisada</span>` : acc != null ? `<span class="acc"><b>${dec(acc)}</b><small>precisão</small></span>` : ''}${ICON.chev}</div>`
  rowAction(el, () => openGame(g, myColor[0]))
  return el
}
// Rows are divs: make them reachable and usable from the keyboard too.
const rowAction = (el, fn) => {
  el.tabIndex = 0; el.setAttribute('role', 'button'); el.onclick = fn
  el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn() } }
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

/* ---------------- Review state ---------------- */
let S = null // { g, me, moves, pos, cls, sum, idx, flip, mode, overlay }
// Review is a history entry, so the phone's back gesture returns to the list instead of leaving the site.
$('back').onclick = () => history.state?.review ? history.back() : leave()
addEventListener('popstate', () => S && leave())
if (history.state?.review) history.replaceState(null, '') // reloaded on a review entry: we always start at home
const leave = () => { stopLine(); S = null; show('home') }
let homeScroll = 0
function show(view) {
  const wasHome = !$('home').classList.contains('hidden')
  if (view === 'review' && wasHome) { homeScroll = scrollY; history.pushState({ review: 1 }, '') }
  $('home').classList.toggle('hidden', view !== 'home'); $('review').classList.toggle('hidden', view !== 'review')
  $('back').classList.toggle('hidden', view === 'home')
  if (view === 'review' && wasHome) scrollTo(0, 0)
  if (view === 'home') scrollTo(0, homeScroll)
}

async function openGame(g, my) {
  const c = new Chess(); c.loadPgn(g.pgn)
  const moves = c.history({ verbose: true })
  const depth = +$('depth').value
  S = { g, me: my, moves, idx: -1, flip: my === 'b', mode: 'progress', pos: null, avatars: {} }
  for (const p of [g.white, g.black]) getAvatar(p.username).then(url => { if (S?.g !== g) return; S.avatars[p.username] = url; renderPlayers(S.fen) })
  show('review')
  showPane('progressBox'); $('pbar').style.width = 0; $('ptext').textContent = ''
  drawBoard(moves[0]?.before || c.fen())

  const key = `an:${g.uuid}:${depth}`
  // Saved analysis at the chosen depth, else any depth already done for this game.
  const saved = localStorage[key] ?? Object.keys(localStorage).filter(k => k.startsWith(`an:${g.uuid}:`)).map(k => localStorage[k])[0]
  let pos = JSON.parse(saved || 'null')
  if (!pos) {
    const fens = [moves[0]?.before ?? c.fen(), ...moves.map(m => m.after)]
    const eng = getEngine(); pos = []
    for (const [i, fen] of fens.entries()) {
      const p = await eng.analyse(fen, depth)
      if (S?.g !== g) return // user left
      pos.push(p)
      $('pbar').style.width = (100 * (i + 1) / fens.length) + '%'; $('ptext').textContent = `Posição ${i + 1} de ${fens.length}. `
      if (i > 0) drawBoard(fen, { lastMove: moves[i - 1] }), setEvalBar(p)
    }
    try { localStorage[key] = JSON.stringify(pos.map(({ lines, ...p }) => p)) } catch { /* quota: fine, just no cache */ }
  }
  const book = await getBook()
  S.pos = pos
  S.cls = classifyGame(pos, moves, i => !!book[epd(pos[i + 1].fen)])
  S.bookName = i => book[epd(pos[i + 1].fen)]
  S.sum = summarize(S.cls, moves, pos, my)
  showSummary()
}

const START = { p: 8, n: 2, b: 2, r: 2, q: 1 }, VAL = { p: 1, n: 3, b: 3, r: 5, q: 9 }
// Opponent on top, you at the bottom; captured pieces + material lead at the current position.
function renderPlayers(fen) {
  if (!S.g) { $('ptop').innerHTML = $('pbot').innerHTML = ''; return }
  const { g, me: my } = S, opp = my === 'w' ? 'b' : 'w'
  const left = { w: {}, b: {} }
  for (const ch of fen.split(' ')[0]) if (/[pnbrq]/i.test(ch)) { const col = ch === ch.toUpperCase() ? 'w' : 'b', t = ch.toLowerCase(); left[col][t] = (left[col][t] || 0) + 1 }
  const mat = col => Object.entries(left[col]).reduce((s, [t, n]) => s + VAL[t] * n, 0)
  const diff = mat('w') - mat('b')
  const row = col => { // pieces this side has captured = missing pieces of the other color
    const other = col === 'w' ? 'b' : 'w'
    const imgs = 'pnbrq'.split('').flatMap(t => Array(Math.max(0, START[t] - (left[other][t] || 0))).fill(`<img src="vendor/pieces/${other}${t.toUpperCase()}.svg" alt="">`)).join('')
    const lead = col === 'w' ? diff : -diff
    return `<span class="caps">${imgs}${lead > 0 ? `<b>+${lead}</b>` : ''}</span>`
  }
  const fmt = col => {
    const p = g[col === 'w' ? 'white' : 'black'], url = S.avatars[p.username]
    const av = url ? `<img class="avatar" src="${esc(url)}" alt="">` : `<span class="avatar ph"><img src="vendor/pieces/${col}P.svg" alt=""></span>`
    return `${av}<span class="who"><span>${esc(p.username)} <span class="muted">(${p.rating})</span></span>${row(col)}</span>`
  }
  $('ptop').innerHTML = fmt(opp); $('pbot').innerHTML = fmt(my)
}

/* ---------------- Summary ---------------- */
function showSummary() {
  S.mode = 'summary'; showPane('summary')
  const { sum, g, me: my } = S, w = sum.w, b = sum.b
  const om = onlyMine(), hideW = om && my !== 'w', hideB = om && my !== 'b'
  const td = (hide, v, st = '') => `<td style="${st}">${hide ? '' : v}</td>`
  const box = (v, dark) => `<span class="accbox ${dark ? 'b' : ''}">${dec(v)}</span>`
  const ph = { opening: 'Abertura', middlegame: 'Meio-jogo', endgame: 'Final' }
  const cmp = g.accuracies ? `<p class="note">Precisão no chess.com: brancas ${dec(g.accuracies.white)}, pretas ${dec(g.accuracies.black)}. A fórmula do chess.com não é pública; aqui usamos a fórmula aberta do Lichess, então os números podem diferir um pouco.</p>` : ''
  $('summary').innerHTML = `
    <div class="bubble"><p style="margin:0">${sum.coach}</p></div>
    <svg class="graph" id="graph" viewBox="0 0 600 110" preserveAspectRatio="none"></svg>
    <table class="sum">
      <tr><td></td>${td(hideW, `<b>${esc(g.white.username)}</b>`)}<td></td>${td(hideB, `<b>${esc(g.black.username)}</b>`)}</tr>
      <tr><td>Precisão</td>${td(hideW, box(w.accuracy, false))}<td></td>${td(hideB, box(b.accuracy, true))}</tr>
      ${Object.entries(CLASSES).map(([k, c]) => { const st = `color:${c.color};font-weight:750;font-size:18px`; return `<tr><td>${c.label}</td>${td(hideW, w.counts[k], st)}<td>${icon(k)}</td>${td(hideB, b.counts[k], st)}</tr>` }).join('')}
      ${Object.entries(ph).map(([k, l]) => `<tr><td>${l}</td>${td(hideW, w.phases[k]?.toFixed(0) ?? '–')}<td class="note">precisão</td>${td(hideB, b.phases[k]?.toFixed(0) ?? '–')}</tr>`).join('')}
    </table>
    ${cmp}
    <button class="primary" id="start">Iniciar revisão</button>`
  $('summary').classList.remove('hidden')
  drawGraph($('graph'))
  $('start').onclick = () => { S.mode = 'review'; showPane('walk'); buildStrip(); go(-1) }
  drawBoard(S.pos.at(-1).fen, { lastMove: S.moves.at(-1), finalDraw: DRAWS.includes(S.g.white.result) }); setEvalBar(S.pos.at(-1))
}
const icon = k => `<span class="icon" style="background:${CLASSES[k].color}" title="${CLASSES[k].label}">${CLASSES[k].icon}</span>`
$('legend').innerHTML = ['brilliant', 'great', 'best', 'inaccuracy', 'mistake', 'blunder'].map(k => `<span>${icon(k)}${CLASSES[k].label}</span>`).join('')
// Settings menu: close on outside click.
document.addEventListener('click', e => { if (!$('settings').contains(e.target)) $('settings').open = false })

function drawGraph(svg) {
  const { pos, cls } = S, n = pos.length - 1 || 1
  const x = i => (i / n) * 600, y = p => 110 - (p.win / 100) * 110
  const pts = pos.map((p, i) => `${x(i)},${y(p)}`).join(' ')
  const dots = cls.map((c, i) => shown(i) && STOP.has(c.cls)
    ? `<circle cx="${x(i + 1)}" cy="${y(pos[i + 1])}" r="5" fill="${CLASSES[c.cls].color}" data-i="${i}"/>` : '').join('')
  const cur = S.mode === 'review' && S.idx >= 0 ? `<line x1="${x(S.idx + 1)}" x2="${x(S.idx + 1)}" y1="0" y2="110" class="cur"/>` : ''
  svg.innerHTML = `<polygon class="area" points="0,110 ${pts} 600,110"/><line class="mid" x1="0" x2="600" y1="55" y2="55"/>${cur}${dots}`
  svg.onclick = e => {
    const r = svg.getBoundingClientRect(), i = Math.round(((e.clientX - r.left) / r.width) * n) - 1
    if (S.mode !== 'review') $('start').click()
    go(Math.max(-1, Math.min(S.moves.length - 1, i)))
  }
}

/* ---------------- Guided review ---------------- */
function buildStrip() {
  $('strip').innerHTML = S.moves.map((m, i) => `${m.color === 'w' ? `<span class="num">${Math.floor(i / 2) + 1}.</span>` : ''}<span class="mv" data-i="${i}">${!shown(i) || ['best', 'excellent', 'good'].includes(S.cls[i].cls) ? '' : icon(S.cls[i].cls)}${m.san}</span>`).join('')
  $('strip').onclick = e => { const el = e.target.closest('.mv'); if (el) go(+el.dataset.i) }
}

function go(i, { keepPlaying = false } = {}) {
  if (!keepPlaying) stopLine()
  const step = i === S.idx + 1
  S.idx = i; S.overlay = null
  const { pos, moves, cls } = S
  document.querySelectorAll('#strip .mv').forEach(el => el.classList.toggle('on', +el.dataset.i === i))
  document.querySelector(`#strip .mv[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center' })
  drawGraph($('graph2'))
  $('prev').disabled = i < 0; $('next').disabled = i >= moves.length - 1
  if (i < 0) {
    drawBoard(pos[0].fen); setEvalBar(pos[0])
    bubble(`Partida de ${esc(S.g.white.username)} × ${esc(S.g.black.username)}`, ['Clique em Próximo para revisar lance a lance.'], null, pos[0])
    $('bestBtn').disabled = $('retry').disabled = true
    return
  }
  const m = moves[i]
  if (!shown(i)) { // opponent move, onlyMine on: just show it
    drawBoard(pos[i + 1].fen, { lastMove: m, animate: step, finalDraw: isFinalDraw(i) }); setEvalBar(pos[i + 1])
    bubble(`Adversário jogou ${m.san}`, endLine(i), null, pos[i + 1])
    $('bestBtn').disabled = $('retry').disabled = true
    return
  }
  const c = cls[i], isErr = ERRORS.has(c.cls)
  const arrows = []
  if (!['book', 'best', 'great', 'brilliant'].includes(c.cls) && pos[i].best && pos[i].best !== m.from + m.to + (m.promotion || '')) arrows.push({ uci: pos[i].best, color: CLASSES.best.color })
  if (isErr && pos[i + 1].pv?.[0]) arrows.push({ uci: pos[i + 1].pv[0], color: CLASSES.blunder.color })
  drawBoard(pos[i + 1].fen, { lastMove: m, cls: c.cls, arrows, animate: step, finalDraw: isFinalDraw(i) })
  setEvalBar(pos[i + 1])
  const ex = explain(i, pos, moves, cls, S.bookName(i), S.me)
  bubble(ex.title, [...ex.lines, ...endLine(i)], c.cls, pos[i + 1])
  $('bestBtn').disabled = !pos[i].pv?.length
  $('retry').disabled = !(isErr && m.color === S.me)
}

function bubble(title, lines, k, p) {
  const ev = p ? evalLabel(p) : ''
  $('bubble').innerHTML = `<div class="t">${k ? icon(k) : ''}<span>${title}</span>${ev ? `<span class="ev ${p.win < 50 ? 'neg' : ''}">${ev}</span>` : ''}</div>${lines.map(l => `<p>${l}</p>`).join('')}`
}

let playing = false
$('next').onclick = () => {
  if (!S) return
  let t = S.idx + 1; while (t < S.moves.length - 1 && !isKey(t)) t++
  if (playing) return go(t) // second click while playing: jump straight there
  playing = true
  go(S.idx + 1, { keepPlaying: true })
  lineTimer = setInterval(() => S.idx >= t ? stopLine() : go(S.idx + 1, { keepPlaying: true }), 550)
}
$('prev').onclick = () => {
  if (!S) return
  let t = S.idx - 1; while (t > -1 && !isKey(t)) t--
  go(t)
}
document.addEventListener('keydown', e => {
  if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return
  const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
  if (d && S?.mode === 'live') return liveGo(Math.max(-1, Math.min(S.moves.length - 1, S.idx + d)))
  if (d && S?.mode === 'free') return freeGo(Math.max(-1, Math.min(S.moves.length - 1, S.idx + d)))
  if (S?.mode !== 'review') return
  if (e.key === 'ArrowLeft' && S.idx > -1) go(S.idx - 1)
  if (e.key === 'ArrowRight' && S.idx < S.moves.length - 1) go(S.idx + 1)
})

// "Melhor": play the engine line from the position before the move.
let lineTimer
const stopLine = () => { clearInterval(lineTimer); playing = false }
$('bestBtn').onclick = () => {
  stopLine()
  const i = S.idx, p = S.pos[i], c = new Chess(p.fen), san = uciToSan(p.fen, p.pv, 8)
  bubble(`Melhor: ${san[0]}`, [`Linha do motor: ${san.join(' ')}`], 'best', p)
  drawBoard(p.fen, { arrows: [{ uci: p.pv[0], color: CLASSES.best.color }] }); setEvalBar(p)
  let k = 0
  lineTimer = setInterval(() => {
    const u = p.pv[k++]
    if (!u || k > 8) return stopLine()
    const mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })
    drawBoard(c.fen(), { lastMove: mv, cls: k === 1 ? 'best' : null, animate: true })
  }, 900)
}

// "Tentar": put the position back and let the user find a better move.
$('retry').onclick = () => {
  stopLine()
  const i = S.idx, p = S.pos[i]
  bubble('Tente de novo', ['Encontre um lance melhor para ' + (S.moves[i].color === 'w' ? 'as brancas.' : 'as pretas.')], null, p)
  drawBoard(p.fen, { interactive: async (mv, fenAfter) => {
    bubble('Calculando…', [], null, null)
    const r = await getEngine().analyse(fenAfter, Math.min(+$('depth').value, 14))
    const sgn = mv.color === 'w' ? 1 : -1, mover = w => sgn === 1 ? w : 100 - w
    const loss = Math.max(0, mover(p.win) - mover(r.win)) / 100
    const ok = mv.lan === p.best || loss < BANDS.excellent
    const k = mv.lan === p.best ? 'best' : loss < BANDS.excellent ? 'excellent' : loss < BANDS.good ? 'good' : 'mistake'
    drawBoard(fenAfter, { lastMove: mv, cls: k })
    setEvalBar(r)
    if (ok) bubble(`${mv.san} — muito bem!`, ['Esse era o caminho. Clique em Próximo para continuar.'], k, r)
    else bubble(`${mv.san} não é o melhor`, [`Ainda perde ${(loss * 100).toFixed(0)}% de chance de vitória.`, 'Clique em Tentar para outra chance, ou em Melhor para ver a solução.'], k, r)
  } })
}

/* ---------------- Board ---------------- */
const files = 'abcdefgh'
function drawBoard(fen, { lastMove, cls, arrows = [], interactive, animate, finalDraw } = {}) {
  const el = $('board'), flip = S?.flip, c = new Chess(fen)
  // Game-over markers on the kings: mate = loser red + "#", winner crown; draw = "½" on both.
  const mated = c.isCheckmate(), drawn = !mated && (finalDraw || c.isStalemate() || c.isInsufficientMaterial())
  const kingSq = col => c.findPiece({ type: 'k', color: col })[0]
  const end = {}
  if (mated) { end[kingSq(c.turn())] = 'loss'; end[kingSq(c.turn() === 'w' ? 'b' : 'w')] = 'win' }
  if (drawn) { end[kingSq('w')] = 'draw'; end[kingSq('b')] = 'draw' }
  const END = { loss: ['#', CLASSES.blunder.color], win: ['♛', CLASSES.best.color], draw: ['½', '#8c949e'] }
  if (S) { S.fen = fen; renderPlayers(fen) }
  const grid = c.board() // [rank8..rank1][a..h]
  const col = cls ? CLASSES[cls].color : '#f2d466'
  let selected = null
  const render = () => {
    const targets = selected ? c.moves({ square: selected, verbose: true }).map(m => m.to) : []
    let html = ''
    for (let row = 0; row < 8; row++) for (let colI = 0; colI < 8; colI++) {
      const f = flip ? 7 - colI : colI, r = flip ? row + 1 : 8 - row, sq = files[f] + r, p = grid[8 - r][f]
      const hl = lastMove && (sq === lastMove.from || sq === lastMove.to) ? col : sq === selected ? '#f2d466' : null
      html += `<div class="sq ${(f + r) % 2 ? 'd' : 'l'}" data-sq="${sq}">`
        + (hl ? `<div class="hl" style="background:${hl}"></div>` : '')
        + (colI === 0 ? `<span class="coord r">${r}</span>` : '') + (row === 7 ? `<span class="coord f">${files[f]}</span>` : '')
        + (p ? `<img src="vendor/pieces/${p.color}${p.type.toUpperCase()}.svg" alt="">` : '')
        + (targets.includes(sq) ? '<div class="dot"></div>' : '')
        + (end[sq] === 'loss' ? '<div class="mated"></div>' : '')
        + (end[sq] ? `<div class="badge end" style="background:${END[end[sq]][1]}">${END[end[sq]][0]}</div>`
          : cls && lastMove?.to === sq ? `<div class="badge" style="background:${CLASSES[cls].color}">${CLASSES[cls].icon}</div>` : '')
        + '</div>'
    }
    el.innerHTML = html + arrowSvg(arrows, flip)
  }
  render()
  if (animate && lastMove) {
    slide(lastMove, flip); playSound(lastMove)
    if (mated) endSound(S?.me && c.turn() !== S.me ? 'win' : 'loss')
    else if (drawn) endSound('draw')
  }
  el.onclick = !interactive ? null : e => {
    const sq = e.target.closest('.sq')?.dataset.sq; if (!sq) return
    const p = c.get(sq)
    if (selected && sq !== selected) {
      try {
        const mv = c.move({ from: selected, to: sq, promotion: 'q' }) // ponytail: auto-queen
        el.onclick = null; playSound(mv); render(); return interactive(mv, c.fen())
      } catch { /* illegal: fall through to reselect */ }
    }
    selected = p && p.color === c.turn() && sq !== selected ? sq : null
    render()
  }
}

// Slide the moved piece (and the rook when castling) from its origin square.
function slide(mv, flip) {
  const xy = sq => { const f = files.indexOf(sq[0]), r = +sq[1]; return [flip ? 7 - f : f, flip ? r - 1 : 8 - r] }
  const pairs = [[mv.from, mv.to]]
  if (mv.flags?.includes('k')) pairs.push(['h' + mv.to[1], 'f' + mv.to[1]])
  if (mv.flags?.includes('q')) pairs.push(['a' + mv.to[1], 'd' + mv.to[1]])
  for (const [from, to] of pairs) {
    const img = document.querySelector(`#board [data-sq="${to}"] img`); if (!img) continue
    const [x1, y1] = xy(from), [x2, y2] = xy(to)
    img.style.zIndex = 5
    img.animate([{ transform: `translate(${(x1 - x2) * 100}%, ${(y1 - y2) * 100}%)` }, { transform: 'none' }], { duration: 180, easing: 'ease-out' })
  }
}

// Synthesized board sounds (Web Audio, no assets): wooden knock; capture = heavier double knock; check = short ping.
let ac
function knock(t, vol, freq, len = 0.07) {
  const buf = ac.createBuffer(1, ac.sampleRate * len, ac.sampleRate), d = buf.getChannelData(0)
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 5
  const src = ac.createBufferSource(), bp = ac.createBiquadFilter(), g = ac.createGain()
  src.buffer = buf; bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 2.5; g.gain.value = vol
  src.connect(bp).connect(g).connect(ac.destination); src.start(t)
}
function playSound(mv) {
  if (!$('sound').checked) return
  ac ??= new AudioContext(); const t = ac.currentTime
  if (mv.captured) { knock(t, 3, 700, 0.09); knock(t + 0.045, 2.2, 1100) }
  else if (mv.flags?.match(/[kq]/)) { knock(t, 2, 1300); knock(t + 0.09, 2, 1100) }
  else knock(t, 2.2, 1300)
  if (mv.san.endsWith('+')) { tone(t + 0.04, 1175, 0.09, 0.14, 'square'); tone(t + 0.12, 1568, 0.16, 0.12, 'square') } // check: sharp rising chime
}
function tone(t, freq, dur, vol = 0.15, type = 'triangle') {
  const o = ac.createOscillator(), g = ac.createGain()
  o.type = type; o.frequency.value = freq
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  o.connect(g).connect(ac.destination); o.start(t); o.stop(t + dur + 0.02)
}
// End of game: win = rising major arpeggio, loss = falling minor line, draw = two neutral notes.
function endSound(kind) {
  if (!$('sound').checked) return
  ac ??= new AudioContext(); const t = ac.currentTime + 0.18
  const notes = { win: [[523, 0], [659, 0.12], [784, 0.24], [1047, 0.36, 0.6]],
                  loss: [[392, 0], [370, 0.22], [349, 0.44], [262, 0.66, 0.9]],
                  draw: [[587, 0], [587, 0.25, 0.5]] }[kind]
  for (const [f, dt, dur = 0.25] of notes) tone(t + dt, f, dur, 0.18)
}

function arrowSvg(arrows, flip) {
  const ctr = sq => { const f = files.indexOf(sq[0]), r = +sq[1]; return [(flip ? 7 - f : f) + 0.5, (flip ? r - 1 : 8 - r) + 0.5] }
  const body = arrows.map(({ uci, color }, k) => {
    const [x1, y1] = ctr(uci.slice(0, 2)), [x2, y2] = ctr(uci.slice(2, 4))
    const d = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / d, uy = (y2 - y1) / d, ex = x2 - ux * 0.35, ey = y2 - uy * 0.35
    return `<marker id="ah${k}" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${color}"/></marker>
      <line x1="${x1}" y1="${y1}" x2="${ex}" y2="${ey}" stroke="${color}" stroke-width="0.17" stroke-opacity=".85" marker-end="url(#ah${k})"/>`
  }).join('')
  return `<svg class="arrows" viewBox="0 0 8 8">${body}</svg>`
}

function setEvalBar(p) {
  const bar = $('evalbar'), w = bar.querySelector('.w'), lbl = bar.querySelector('span')
  w.style.height = p.win + '%'
  w.style[S?.flip ? 'top' : 'bottom'] = 0; w.style[S?.flip ? 'bottom' : 'top'] = 'auto'
  const whiteBetter = p.win >= 50
  lbl.textContent = p.mate != null ? evalLabel(p).replace(/^-/, '') : Math.abs(p.cp / 100).toFixed(1)
  lbl.style.color = whiteBetter ? '#14181d' : '#fff'
  lbl.style.top = (whiteBetter !== !!S?.flip) ? 'auto' : '2px'; lbl.style.bottom = (whiteBetter !== !!S?.flip) ? '2px' : 'auto'
}

/* ---------------- Panes ---------------- */
function showPane(name) {
  for (const id of ['progressBox', 'summary', 'walk', 'livePane', 'freePane']) $(id).classList.toggle('hidden', id !== name)
  $('panel').classList.toggle('walking', ['walk', 'livePane', 'freePane'].includes(name))
  $('evalbar').style.visibility = name === 'livePane' ? 'hidden' : ''
}
function simpleStrip(el, moves, active, onPick, iconFor = () => '') {
  el.innerHTML = moves.map((m, i) => `${m.color === 'w' ? `<span class="num">${m.moveNo ?? Math.floor(i / 2) + 1}.</span>` : ''}<span class="mv ${i === active ? 'on' : ''}" data-i="${i}">${iconFor(i)}${m.san}</span>`).join('')
  el.onclick = e => { const t = e.target.closest('.mv'); if (t) onPick(+t.dataset.i) }
  el.querySelector('.mv.on')?.scrollIntoView({ block: 'nearest', inline: 'center' })
}

/* ---------------- Ongoing games: no engine, book only ---------------- */
let ongoingEpds = new Set() // non-book positions of your open games: blocked on the free board
async function loadLive() {
  $('live').innerHTML = ''; ongoingEpds = new Set()
  const [{ games = [] }, book] = await Promise.all([fetch(API + me + '/games').then(r => r.json()).catch(() => ({})), getBook()])
  const list = games.filter(g => g.rules === 'chess' && g.pgn)
  $('liveTitle').classList.toggle('hidden', !list.length)
  for (const raw of list) {
    const c = new Chess(); c.loadPgn(raw.pgn)
    const h = c.getHeaders(), moves = c.history({ verbose: true }), start = moves[0]?.before ?? c.fen()
    for (const f of [start, ...moves.map(m => m.after)]) if (!book[epd(f)] && f !== START_FEN) ongoingEpds.add(epd(f))
    const my = h.White?.toLowerCase() === me ? 'w' : 'b'
    const lg = { white: { username: h.White, rating: h.WhiteElo ?? '?' }, black: { username: h.Black, rating: h.BlackElo ?? '?' }, url: raw.url, pgn: raw.pgn, moves, start, me: my, turn: raw.turn, moveBy: raw.move_by }
    const opp = my === 'w' ? lg.black : lg.white, myTurn = raw.turn === (my === 'w' ? 'white' : 'black')
    const el = document.createElement('div'); el.className = 'game'
    el.innerHTML = `<div class="res ${myTurn ? 'turn' : 'wait'}">${myTurn ? '!' : '…'}</div>
      <div class="who-line"><b>${esc(opp.username)}</b> <span class="muted">${esc(opp.rating)}</span></div>
      <div class="meta">${myTurn ? '<span class="r turn-label">Sua vez</span>' : '<span class="r">Vez do adversário</span>'}${raw.move_by ? `<span>prazo ${when(raw.move_by)}</span>` : ''}<span>${Math.ceil(moves.length / 2)} lances</span><span><i class="side ${my}"></i>${my === 'w' ? 'Brancas' : 'Pretas'}</span></div>
      <div class="end">${ICON.chev}</div>`
    rowAction(el, () => openLive(lg))
    $('live').append(el)
  }
}

async function openLive(lg) {
  const book = await getBook()
  let bookUntil = -1, opening = null
  for (const [k, m] of lg.moves.entries()) { const n = book[epd(m.after)]; if (!n) break; bookUntil = k; opening = n }
  S = { g: lg, me: lg.me, moves: lg.moves, start: lg.start, idx: -1, flip: lg.me === 'b', mode: 'live', avatars: {}, bookUntil, opening, book }
  for (const p of [lg.white, lg.black]) getAvatar(p.username).then(url => { if (S?.g !== lg) return; S.avatars[p.username] = url; renderPlayers(S.fen) })
  show('review'); showPane('livePane')
  liveGo(lg.moves.length - 1)
}
function liveGo(i) {
  const step = i === S.idx + 1; S.idx = i
  const m = S.moves[i], fen = i < 0 ? S.start : m.after
  drawBoard(fen, { lastMove: m, animate: step })
  simpleStrip($('liveStrip'), S.moves, i, liveGo, k => k <= S.bookUntil ? icon('book') : '')
  const lines = []
  const name = i >= 0 ? S.book[epd(fen)] : null
  if (i < 0) lines.push('Posição inicial.')
  else if (i <= S.bookUntil) lines.push(`Teoria: ${esc(name || S.opening)}.`)
  else if (S.bookUntil >= 0) lines.push(`Fora da teoria desde ${S.moves[S.bookUntil + 1].san}. Última abertura conhecida: ${esc(S.opening)}.`)
  else lines.push('Fora do livro de aberturas desde o primeiro lance.')
  if (i === S.moves.length - 1) {
    const myTurn = S.g.turn === (S.me === 'w' ? 'white' : 'black')
    lines.push(myTurn ? '<b>Sua vez de jogar.</b>' : 'Aguardando o adversário.')
    if (S.g.moveBy) lines.push(`Prazo: ${when(S.g.moveBy)}.`)
  }
  lines.push(`<a href="${esc(S.g.url)}" target="_blank" rel="noopener">Abrir no chess.com ↗</a>`)
  const title = i < 0 ? 'Início' : `${Math.floor(i / 2) + 1}.${m.color === 'b' ? '..' : ''} ${m.san}`
  $('liveBubble').innerHTML = `<div class="t">${i >= 0 && i <= S.bookUntil ? icon('book') : ''}<span>${title}</span></div>${lines.map(l => `<p>${l}</p>`).join('')}`
}
$('lFirst').onclick = () => liveGo(-1)
$('lPrev').onclick = () => S.idx > -1 && liveGo(S.idx - 1)
$('lNext').onclick = () => S.idx < S.moves.length - 1 && liveGo(S.idx + 1)
$('lLast').onclick = () => liveGo(S.moves.length - 1)

/* ---------------- Free analysis board ---------------- */
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
let freeToken = 0
$('freeBtn').onclick = () => openFree(START_FEN, [])
function openFree(start, moves) {
  S = { mode: 'free', start, moves, idx: -1, flip: S?.mode === 'free' ? S.flip : false, me: 'w', avatars: {} }
  show('review'); showPane('freePane')
  freeGo(moves.length - 1, { animate: false })
}
const freeFen = i => i < 0 ? S.start : S.moves[i].after
async function freeGo(i, { animate = i === S.idx + 1, arrows = [] } = {}) {
  S.idx = i
  const fen = freeFen(i), tok = ++freeToken
  const redraw = arrows => drawBoard(fen, { lastMove: S.moves[i], animate: false, arrows, interactive: onFreeMove })
  drawBoard(fen, { lastMove: S.moves[i], animate, interactive: onFreeMove })
  simpleStrip($('freeStrip'), S.moves, i, k => freeGo(k))
  $('evalbar').style.visibility = ongoingEpds.has(epd(fen)) ? 'hidden' : '' // no stale eval next to a locked position
  if (ongoingEpds.has(epd(fen))) {
    $('freeLines').innerHTML = `<div class="t">${ICON.lock}Análise bloqueada</div><p>Esta posição é de uma partida sua em andamento. O motor fica liberado quando ela terminar.</p>`
    return
  }
  $('freeLines').innerHTML = '<div class="t">Calculando…</div>'
  const r = await getEngine().analyse(fen, +$('depth').value)
  if (tok !== freeToken) return // user already moved on
  setEvalBar(r)
  if (!r.pv.length) { $('freeLines').innerHTML = `<div class="t">Fim de jogo <span class="ev">${evalLabel(r)}</span></div>`; return }
  const c = new Chess(fen), n0 = +fen.split(' ')[5], black = c.turn() === 'b'
  const fmt = pv => uciToSan(fen, pv, 10).map((san, k) => { const ply = k + (black ? 1 : 0); return (ply % 2 === 0 ? `${n0 + ply / 2}. ` : k === 0 ? `${n0}... ` : '') + san }).join(' ')
  $('freeLines').innerHTML = `<div class="t">Linhas do motor <span class="ev ${r.win < 50 ? 'neg' : ''}">${evalLabel(r)}</span></div>
    <div class="lines">${r.lines.map((l, k) => `<div class="ln" data-k="${k}"><b>${evalLabel(l)}</b> ${fmt(l.pv)}</div>`).join('')}</div>`
  $('freeLines').querySelectorAll('.ln').forEach(el => el.onclick = () => {
    const u = r.lines[+el.dataset.k].pv[0], mv = new Chess(fen).move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })
    S.moves = S.moves.slice(0, S.idx + 1).concat(mv); freeGo(S.idx + 1)
  })
  redraw(r.lines.map((l, k) => ({ uci: l.pv[0], color: k ? CLASSES.great.color : CLASSES.best.color })))
}
function onFreeMove(mv) { S.moves = S.moves.slice(0, S.idx + 1).concat(mv); freeGo(S.idx + 1, { animate: false }) }
$('fStart').onclick = () => freeGo(-1)
$('fPrev').onclick = () => S.idx > -1 && freeGo(S.idx - 1)
$('fUndo').onclick = () => { if (S.idx < 0) return; S.moves = S.moves.slice(0, S.idx); freeGo(S.idx - 1) }
$('fFlip').onclick = () => { S.flip = !S.flip; freeGo(S.idx, { animate: false }) }
$('fLoad').onclick = () => {
  const txt = $('fInput').value.trim()
  if (!txt) return
  if (validateFen(txt).ok) return openFree(txt, [])
  try { const c = new Chess(); c.loadPgn(txt); const mv = c.history({ verbose: true }); openFree(mv[0]?.before ?? c.fen(), mv) }
  catch { $('freeLines').innerHTML = '<div class="t err">FEN ou PGN inválido</div><p>Confira o texto colado e tente de novo.</p>' }
}

/* ---------------- Export FEN / PGN ---------------- */
// PGN: chess.com's original for loaded games; built from the move list (with SetUp/FEN if needed) on the free board.
function currentPgn() {
  if (S.g?.pgn) return S.g.pgn
  const c = new Chess(S.start); for (const m of S.moves) c.move(m.san)
  return c.pgn()
}
function flash(msg) { $('xMsg').textContent = msg; clearTimeout(flash.t); flash.t = setTimeout(() => $('xMsg').textContent = '', 2000) }
async function copy(text, what) {
  try { await navigator.clipboard.writeText(text); flash(`${what} copiado ✓`) } catch { prompt(`Copie o ${what}:`, text) }
}
$('xFen').onclick = () => S && copy(S.fen, 'FEN')
$('xPgn').onclick = () => S && copy(currentPgn(), 'PGN')
$('xDl').onclick = () => {
  if (!S) return
  const name = S.g ? `${S.g.white.username}_vs_${S.g.black.username}` : 'analise'
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([currentPgn()], { type: 'application/x-chess-pgn' })), download: `${name}.pgn`.replace(/[^\w.-]+/g, '_') })
  a.click(); URL.revokeObjectURL(a.href)
}
