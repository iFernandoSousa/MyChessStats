# MyChessStats

Revisão de partidas do chess.com no navegador, com Stockfish 19 (lite, WASM) local: classificação dos lances, precisão, explicações passo a passo, partidas em andamento (sem motor, só livro de aberturas) e tabuleiro de análise livre.

## Rodar

```bash
python3 -m http.server 8765 -d public
```

Abra http://localhost:8765 e digite seu usuário do chess.com (API pública, sem senha).

## Publicar no Cloudflare Pages

Site estático em `public/`, sem build.

**Pelo painel (Git):** Workers & Pages → Create → Pages → Connect to Git → este repositório.
Framework: *None* · Build command: *(vazio)* · Build output directory: `public`.
Cada push na `main` publica automaticamente.

**Pela CLI:**

```bash
npx wrangler login
npx wrangler pages deploy
```

(`wrangler.toml` já aponta para `public/`.)

## Prévia do link (WhatsApp etc.)

`public/og.png` e `public/apple-touch-icon.png` são gerados por `node tools/build-images.mjs` (Chrome headless, a partir de `tools/og.html`).
Depois de publicar, troque `content="og.png"` em `public/index.html` pela URL absoluta (ex.: `https://SEU-DOMINIO/og.png`) — WhatsApp e Facebook não aceitam caminho relativo.

## Teste

```bash
node test.mjs
```

## Créditos

- Stockfish.js (GPLv3) — `public/vendor/STOCKFISH-COPYING.txt`
- chess.js (BSD-2)
- Peças cburnett (CC BY-SA 3.0, via lichess)
- Aberturas: lichess-org/chess-openings (CC0) → `public/vendor/book.json` via `tools/build-book.mjs`
