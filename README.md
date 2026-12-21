# MyChessStats

Revisão de partidas do chess.com no navegador, com Stockfish 19 (lite, WASM) local: classificação dos lances, precisão, explicações passo a passo, partidas em andamento (sem motor, só livro de aberturas) e tabuleiro de análise livre.

## Rodar

```bash
python3 -m http.server 8765
```

Abra http://localhost:8765 e digite seu usuário do chess.com (API pública, sem senha).

## Teste

```bash
node test.mjs
```

## Créditos

- Stockfish.js (GPLv3) — `vendor/STOCKFISH-COPYING.txt`
- chess.js (BSD-2)
- Peças cburnett (CC BY-SA 3.0, via lichess)
- Aberturas: lichess-org/chess-openings (CC0) → `vendor/book.json` via `tools/build-book.mjs`
