# MyChessStats

Revisão de partidas do chess.com no navegador, com Stockfish 19 (lite, WASM) local: classificação dos lances, precisão, explicações passo a passo, partidas em andamento (sem motor, só livro de aberturas) e tabuleiro de análise livre.

## Rodar

```bash
python3 -m http.server 8765 -d public
```

Abra http://localhost:8765 e digite seu usuário do chess.com (API pública, sem senha).

## Publicar no Cloudflare

Site estático em `public/`, sem build: o `wrangler.toml` publica a pasta como arquivos estáticos de um Worker (o `_headers` vale também).

**Pelo painel (Git):** Workers & Pages → Create → Import a repository → este repositório. Build command: *(vazio)* · Deploy command: `npx wrangler deploy`.
Cada push na `main` publica automaticamente.

**Pela CLI:**

```bash
npx wrangler login
npx wrangler deploy
```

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
