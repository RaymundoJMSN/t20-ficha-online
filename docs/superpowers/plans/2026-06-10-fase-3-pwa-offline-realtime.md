# Fase 3 — PWA + Offline + Realtime Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tornar a ficha um app instalável (PWA com ícone = token e nome = primeiro nome do personagem), que funciona offline, e que atualiza ao vivo quando o GM muda algo no Foundry — sem o jogador dar refresh.

**Architecture:** O serviço Node ganha (a) um hub SSE em memória que mapeia `characterId → conexões abertas` e empurra um evento quando `/api/sync` grava um snapshot; (b) uma rota de manifest PWA dinâmico por token. O viewer registra um service worker (cache-first dos assets + network-first do `/api/sheet`) e assina o SSE pra re-renderizar ao vivo. O painel do módulo ganha botões "Re-sincronizar" (re-captura sem trocar o link) e "Copiar link".

**Tech Stack:** Node 24 + Express 4, `node:sqlite`, EventSource/SSE (sem libs), Service Worker + Web App Manifest (vanilla), Vitest + Supertest. Foundry v13 (ApplicationV2 panel).

---

## File Structure

| Arquivo | Responsabilidade |
|---------|------------------|
| `server/src/sse.js` (criar) | Hub SSE em memória: `subscribe(characterId, res)`, `broadcast(characterId)`, contagem de conexões. Sem estado em disco. |
| `server/src/app.js` (modificar) | Recebe o hub; adiciona `GET /api/stream` (auth por token, mantém conexão SSE) e `GET /api/manifest` (manifest dinâmico por token); chama `sse.broadcast` ao fim do `/api/sync`. |
| `server/src/index.js` (modificar) | Cria o hub e injeta em `createApp`; desliga timeout de resposta pras conexões SSE. |
| `server/public/sw.js` (criar) | Service worker: pré-cacheia o shell; runtime cache-first pros assets do Foundry (`/css`, `/systems`, `/fonts`, `/ui`, `/tokenizer`, `/icons`, `/modules`), network-first pro `/api/sheet`. |
| `server/public/index.html` (modificar) | Registra o SW; injeta `<link rel="manifest" href="/api/manifest?t=…">` e `<meta name="theme-color">`; assina `EventSource('/api/stream?t=…')` e re-carrega a ficha no evento `update`. |
| `scripts/panel.js` (modificar) | Botões "Re-sincronizar" (chama `api.syncActor`) e "Copiar link" (reconstrói do flag `token`). |
| `scripts/main.js` (modificar) | Expõe `getMagicLink(actor)` na `api` (reconstrói link do flag `token`), além do `syncActor` já exposto. |
| `server/test/sse.test.js` (criar) | Testes do hub: subscribe/broadcast/cleanup. |
| `server/test/app.test.js` (modificar) | Testes: `/api/stream` 401 sem token; `/api/manifest` devolve nome curto + ícone; `/api/sync` dispara broadcast. |

**Decisões travadas (do brainstorming):**
- Ícone do app = **token do personagem**; nome do app = **primeiro nome**. ⇒ manifest **dinâmico por token**.
- Offline = **ficha completa** (cacheia HTML + CSS + fontes + parchment + ícones de item).
- Extra desta fase: botão **Re-sincronizar** (re-captura sem rotacionar o link).

---

## Task 1: Hub SSE em memória

**Files:**
- Create: `server/src/sse.js`
- Test: `server/test/sse.test.js`

- [ ] **Step 1: Escrever o teste que falha**

```js
// server/test/sse.test.js
import { describe, it, expect } from 'vitest';
import { createSseHub } from '../src/sse.js';

function fakeRes() {
  const calls = { writes: [], ended: false, headers: null };
  return {
    calls,
    writeHead(status, headers) { calls.headers = { status, headers }; },
    write(chunk) { calls.writes.push(chunk); return true; },
    end() { calls.ended = true; },
    on() {},
  };
}

describe('createSseHub', () => {
  it('escreve headers SSE e um comentário inicial ao subscrever', () => {
    const hub = createSseHub();
    const res = fakeRes();
    hub.subscribe('char1', res);
    expect(res.calls.headers.status).toBe(200);
    expect(res.calls.headers.headers['Content-Type']).toBe('text/event-stream');
    expect(res.calls.writes.join('')).toContain(':ok');
    expect(hub.count('char1')).toBe(1);
  });

  it('broadcast escreve um evento update só pros assinantes daquele personagem', () => {
    const hub = createSseHub();
    const a = fakeRes(), b = fakeRes(), other = fakeRes();
    hub.subscribe('char1', a);
    hub.subscribe('char1', b);
    hub.subscribe('char2', other);
    hub.broadcast('char1');
    expect(a.calls.writes.join('')).toContain('event: update');
    expect(b.calls.writes.join('')).toContain('event: update');
    expect(other.calls.writes.join('')).not.toContain('event: update');
  });

  it('unsubscribe remove a conexão e zera a contagem', () => {
    const hub = createSseHub();
    const res = fakeRes();
    const unsub = hub.subscribe('char1', res);
    unsub();
    expect(hub.count('char1')).toBe(0);
    hub.broadcast('char1'); // não deve lançar
  });
});
```

- [ ] **Step 2: Rodar e confirmar que falha**

Run: `npx vitest run server/test/sse.test.js`
Expected: FAIL — `Cannot find module '../src/sse.js'`.

- [ ] **Step 3: Implementar o hub**

```js
// server/src/sse.js
// Hub SSE em memória. Mapeia characterId -> Set<res>. Sem persistência:
// se o serviço reiniciar, os clientes EventSource reconectam sozinhos.
export function createSseHub() {
  const byChar = new Map(); // characterId -> Set<res>

  function subscribe(characterId, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no', // desliga buffering em proxies
    });
    res.write(':ok\n\n'); // comentário inicial abre o stream
    let set = byChar.get(characterId);
    if (!set) { set = new Set(); byChar.set(characterId, set); }
    set.add(res);

    let closed = false;
    const unsubscribe = () => {
      if (closed) return;
      closed = true;
      const s = byChar.get(characterId);
      if (s) { s.delete(res); if (s.size === 0) byChar.delete(characterId); }
    };
    res.on('close', unsubscribe);
    return unsubscribe;
  }

  function broadcast(characterId) {
    const set = byChar.get(characterId);
    if (!set) return;
    for (const res of set) {
      try { res.write('event: update\ndata: {}\n\n'); }
      catch { /* conexão morta: o close handler limpa */ }
    }
  }

  function count(characterId) {
    return byChar.get(characterId)?.size ?? 0;
  }

  return { subscribe, broadcast, count };
}
```

- [ ] **Step 4: Rodar e confirmar que passa**

Run: `npx vitest run server/test/sse.test.js`
Expected: PASS (3 testes).

- [ ] **Step 5: Commit**

```bash
git add server/src/sse.js server/test/sse.test.js
git commit -m "feat(sse): in-memory hub para realtime por personagem"
```

---

## Task 2: `/api/stream` (SSE) + broadcast no `/api/sync`

**Files:**
- Modify: `server/src/app.js` (assinatura de `createApp` na linha 25; rota nova após `/api/sheet` na linha 101; broadcast dentro de `/api/sync` na linha 40)
- Modify: `server/src/index.js:23-27` (passar o hub)
- Test: `server/test/app.test.js`

- [ ] **Step 1: Escrever o teste que falha**

```js
// server/test/app.test.js — adicionar (mantém os imports/helpers existentes do arquivo)
import { createSseHub } from '../src/sse.js';

it('GET /api/stream sem token responde 401', async () => {
  const app = makeTestApp(); // helper já existente no arquivo; ver nota abaixo
  const res = await request(app).get('/api/stream');
  expect(res.status).toBe(401);
});

it('POST /api/sync dispara broadcast pro personagem', async () => {
  const hub = createSseHub();
  let broadcasted = null;
  const spyHub = { ...hub, broadcast: (id) => { broadcasted = id; } };
  const app = createApp({ db, syncSecret: SECRET, sse: spyHub });
  await request(app).post('/api/sync')
    .set('x-sync-secret', SECRET)
    .send({ characterId: 'c1', name: 'Foo', data: { a: 1 } });
  expect(broadcasted).toBe('c1');
});
```

> **Nota:** o arquivo `server/test/app.test.js` já cria `app`/`db`/`SECRET` no `beforeEach`. Reuse esses. Se não houver `makeTestApp`, crie o app inline como na 2ª it: `createApp({ db, syncSecret: SECRET, sse: createSseHub() })`. Passe sempre `sse` agora.

- [ ] **Step 2: Rodar e confirmar que falha**

Run: `npx vitest run server/test/app.test.js`
Expected: FAIL — `/api/stream` retorna 404 (rota não existe) e/ou `sse` indefinido.

- [ ] **Step 3: Implementar**

Em `server/src/app.js`, mudar a assinatura e adicionar a rota + broadcast:

```js
// linha 25: aceitar o hub (default no-op pra testes que não passam sse)
export function createApp({ db, syncSecret, allowedOrigin, makeToken = defaultMakeToken,
  sse = { broadcast() {}, subscribe() {}, count() { return 0; } } }) {
```

Dentro de `/api/sync`, logo após o `db.upsertCharacter(...)` bem-sucedido (linha 40), antes do `return res.json`:

```js
      db.upsertCharacter({ id: characterId, name, data, html: html ?? null, updatedAt: Date.now() });
      sse.broadcast(characterId);
      return res.json({ ok: true });
```

Adicionar a rota SSE após `/api/sheet` (depois da linha 101):

```js
  app.get('/api/stream', (req, res) => {
    const token = getBearerToken(req) || (typeof req.query.t === 'string' ? req.query.t : null);
    if (!token) return res.status(401).json({ error: 'missing token' });
    const player = db.getActivePlayerByToken(token);
    if (!player) return res.status(401).json({ error: 'invalid token' });
    req.socket.setTimeout(0);           // sem timeout: conexão longa
    res.setHeader('Connection', 'keep-alive');
    sse.subscribe(player.characterId, res);
    // mantém viva contra proxies que cortam conexões ociosas
    const ping = setInterval(() => { try { res.write(':ping\n\n'); } catch {} }, 25000);
    res.on('close', () => clearInterval(ping));
  });
```

Em `server/src/index.js`, criar o hub e injetar:

```js
// após o import de createApp (linha 6)
import { createSseHub } from './sse.js';
// ...
// substituir o bloco createApp (linhas 22-27)
const db = createDb(process.env.DB_PATH || path.join(__dirname, '..', 'data.sqlite'));
const sse = createSseHub();
const app = createApp({
  db,
  syncSecret: process.env.SYNC_SECRET,
  allowedOrigin: process.env.ALLOWED_ORIGIN,
  sse,
});
```

- [ ] **Step 4: Rodar e confirmar que passa**

Run: `npx vitest run server/test/app.test.js`
Expected: PASS (incluindo os 2 novos). Rodar a suíte toda: `npx vitest run` → tudo verde.

- [ ] **Step 5: Commit**

```bash
git add server/src/app.js server/src/index.js server/test/app.test.js
git commit -m "feat(api): /api/stream SSE + broadcast no /api/sync"
```

---

## Task 3: Manifest PWA dinâmico (`/api/manifest`)

**Files:**
- Modify: `server/src/app.js` (rota nova após `/api/stream`)
- Test: `server/test/app.test.js`

Deriva o nome curto (primeiro nome) e o ícone (imagem do token) do snapshot guardado. O caminho do token vem de `data.prototypeToken.texture.src` (v13) com fallback `data.img`. O caminho é relativo ao Foundry (ex.: `tokenizer/pc-images/x.webp`) e o Caddy proxia esses prefixos no mesmo domínio, então serve como `/<path>`.

- [ ] **Step 1: Escrever o teste que falha**

```js
// server/test/app.test.js — adicionar
it('GET /api/manifest devolve nome curto e ícone do token', async () => {
  const app = createApp({ db, syncSecret: SECRET, sse: createSseHub() });
  // publica + sincroniza um personagem com token image
  const token = 'tok-manifest-1';
  db.upsertPlayer({ characterId: 'c9', name: 'Behrtio Osteon', token, createdAt: Date.now() });
  db.upsertCharacter({ id: 'c9', name: 'Behrtio Osteon',
    data: { img: 'a.webp', prototypeToken: { texture: { src: 'tokenizer/pc-images/behrtio.webp' } } },
    html: '<div></div>', updatedAt: Date.now() });
  const res = await request(app).get('/api/manifest?t=' + token);
  expect(res.status).toBe(200);
  expect(res.headers['content-type']).toContain('manifest');
  expect(res.body.short_name).toBe('Behrtio');
  expect(res.body.name).toBe('Behrtio Osteon');
  expect(res.body.display).toBe('standalone');
  expect(res.body.start_url).toBe('/?t=' + token);
  expect(res.body.icons[0].src).toBe('/tokenizer/pc-images/behrtio.webp');
});

it('GET /api/manifest com token inválido responde 401', async () => {
  const app = createApp({ db, syncSecret: SECRET, sse: createSseHub() });
  const res = await request(app).get('/api/manifest?t=nope');
  expect(res.status).toBe(401);
});
```

- [ ] **Step 2: Rodar e confirmar que falha**

Run: `npx vitest run server/test/app.test.js`
Expected: FAIL — rota `/api/manifest` 404.

- [ ] **Step 3: Implementar a rota**

Em `server/src/app.js`, após a rota `/api/stream`:

```js
  app.get('/api/manifest', (req, res) => {
    const token = typeof req.query.t === 'string' ? req.query.t : getBearerToken(req);
    if (!token) return res.status(401).json({ error: 'missing token' });
    const player = db.getActivePlayerByToken(token);
    if (!player) return res.status(401).json({ error: 'invalid token' });
    const character = db.getCharacter(player.characterId);
    if (!character) return res.status(404).json({ error: 'not synced yet' });

    const fullName = character.name || 'Ficha';
    const shortName = fullName.trim().split(/\s+/)[0] || 'Ficha';
    const data = character.data || {};
    const rawIcon = data?.prototypeToken?.texture?.src || data?.img || 'ui/parchment.jpg';
    // normaliza pra caminho absoluto-no-mesmo-domínio (Caddy proxia os assets do Foundry)
    const iconSrc = '/' + String(rawIcon).replace(/^\/+/, '');

    res.type('application/manifest+json');
    res.json({
      name: fullName,
      short_name: shortName,
      start_url: '/?t=' + encodeURIComponent(token),
      scope: '/',
      display: 'standalone',
      orientation: 'portrait',
      background_color: '#1b1b1b',
      theme_color: '#1b1b1b',
      icons: [
        { src: iconSrc, sizes: '192x192', type: 'image/webp', purpose: 'any' },
        { src: iconSrc, sizes: '512x512', type: 'image/webp', purpose: 'any maskable' },
      ],
    });
  });
```

- [ ] **Step 4: Rodar e confirmar que passa**

Run: `npx vitest run server/test/app.test.js`
Expected: PASS (incluindo os 2 novos).

- [ ] **Step 5: Commit**

```bash
git add server/src/app.js server/test/app.test.js
git commit -m "feat(api): /api/manifest PWA dinamico (nome curto + icone do token)"
```

---

## Task 4: Service Worker (cache do shell + assets + ficha)

**Files:**
- Create: `server/public/sw.js`

> Service workers são difíceis de unit-testar sem um harness de browser. Esta task é **manual-test** (ver Step 3). Mantenha a lógica simples e auditável.

- [ ] **Step 1: Criar o service worker**

```js
// server/public/sw.js
// Cache em duas camadas:
//  - SHELL: a própria página do viewer (network-first, cai pro cache offline).
//  - ASSETS: CSS/fontes/imagens do Foundry servidos via proxy (cache-first, imutáveis).
//  - SHEET: /api/sheet (network-first; offline usa a última ficha cacheada).
const SHELL_CACHE = 't20-shell-v1';
const ASSET_CACHE = 't20-assets-v1';
const SHEET_CACHE = 't20-sheet-v1';

const ASSET_PREFIXES = ['/css/', '/systems/', '/fonts/', '/ui/', '/tokenizer/', '/icons/', '/modules/', '/scripts/', '/sounds/', '/worlds/'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((c) => c.addAll(['/', '/index.html', '/sheet-mobile.css']))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((k) => ![SHELL_CACHE, ASSET_CACHE, SHEET_CACHE].includes(k)).map((k) => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

function isAsset(url) {
  return ASSET_PREFIXES.some((p) => url.pathname.startsWith(p));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // /api/stream nunca é cacheado (SSE).
  if (url.pathname === '/api/stream') return;

  // /api/sheet: network-first, cache de fallback.
  if (url.pathname === '/api/sheet') {
    event.respondWith(
      fetch(req).then((resp) => {
        const copy = resp.clone();
        caches.open(SHEET_CACHE).then((c) => c.put(req, copy));
        return resp;
      }).catch(() => caches.match(req))
    );
    return;
  }

  // Assets do Foundry: cache-first (imutáveis na prática).
  if (isAsset(url)) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((resp) => {
        if (resp.ok) { const copy = resp.clone(); caches.open(ASSET_CACHE).then((c) => c.put(req, copy)); }
        return resp;
      }).catch(() => hit))
    );
    return;
  }

  // Shell (a página): network-first, fallback cache.
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req).then((resp) => {
        const copy = resp.clone();
        caches.open(SHELL_CACHE).then((c) => c.put(req, copy));
        return resp;
      }).catch(() => caches.match(req).then((hit) => hit || caches.match('/')))
    );
  }
});
```

- [ ] **Step 2: Verificar sintaxe**

Run: `node --check server/public/sw.js`
Expected: sem saída (OK).

- [ ] **Step 3: Teste manual (após Task 5 registrar o SW)**

1. `nssm restart T20Ficha` (recarrega o serviço — passo do usuário, admin).
2. Abrir o link da ficha no Chrome desktop → DevTools → Application → Service Workers: deve listar `sw.js` **activated**.
3. Application → Cache Storage: `t20-shell-v1`, `t20-assets-v1`, `t20-sheet-v1` populados após carregar a ficha e trocar de abas.
4. DevTools → Network → marcar **Offline** → recarregar: a ficha (última cacheada) deve renderizar completa (texto, parchment, ícones).

- [ ] **Step 4: Commit**

```bash
git add server/public/sw.js
git commit -m "feat(pwa): service worker (shell + assets cache-first + sheet network-first)"
```

---

## Task 5: Viewer — registrar SW, manifest dinâmico, realtime ao vivo

**Files:**
- Modify: `server/public/index.html` (head: manifest + theme-color; script: registrar SW, EventSource, re-render)

- [ ] **Step 1: Injetar manifest + theme-color no `<head>`**

Em `server/public/index.html`, dentro do `<head>` (após a linha do `<title>`), adicionar:

```html
  <meta name="theme-color" content="#1b1b1b" />
  <link id="manifest" rel="manifest" />
  <link rel="apple-touch-icon" id="apple-icon" />
```

- [ ] **Step 2: No script do viewer, setar o manifest com o token e registrar o SW**

No `<script>` do viewer, logo após a linha `const token = …` (onde o token é resolvido do `?t=`/localStorage), adicionar:

```js
    // Manifest dinâmico (nome = primeiro nome, ícone = token) — precisa do token na URL.
    if (token) {
      const mf = document.getElementById('manifest');
      if (mf) mf.href = '/api/manifest?t=' + encodeURIComponent(token);
      const ai = document.getElementById('apple-icon');
      // ícone do token via /api/sheet já carregado? setado no load(); aqui só garante o manifest.
    }
    // Service worker (PWA instalável + offline).
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('SW falhou', e));
      });
    }
```

- [ ] **Step 3: Assinar o SSE e re-renderizar ao vivo**

Ainda no script, adicionar uma função `subscribeLive()` e chamá-la ao final de `load()` (quando `json.html` é renderizado com sucesso). Reaproveita o `load()` existente pra re-buscar a ficha.

```js
    let es = null;
    function subscribeLive() {
      if (!token || es) return;
      es = new EventSource('/api/stream?t=' + encodeURIComponent(token));
      es.addEventListener('update', () => { reloadSheet(); });
      es.onerror = () => { /* EventSource reconecta sozinho */ };
    }

    // re-busca só a ficha e re-injeta no iframe, sem recriar EventSource nem SW.
    async function reloadSheet() {
      try {
        const res = await fetch('/api/sheet', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
        if (!res.ok) return;
        const json = await res.json();
        if (json.html) {
          frame.addEventListener('load', () => { wireTabs(); fit(); setTimeout(fit, 400); }, { once: true });
          frame.srcdoc = buildDoc(json.html);
        }
      } catch { /* offline: ignora, fica com o que tá */ }
    }
```

No bloco `if (json.html) { … }` dentro de `load()`, após `wrap.style.display = 'block';`, adicionar:

```js
          subscribeLive();
```

- [ ] **Step 4: Teste manual**

1. `nssm restart T20Ficha`.
2. Abrir a ficha no desktop. DevTools → Application → Manifest: deve mostrar **nome = primeiro nome** e o ícone do token. Service Worker activated.
3. No Foundry, mudar o PV do personagem. Em ~1s a página do jogador deve **atualizar sozinha** (sem refresh).
4. No celular (Chrome/Safari): menu → "Adicionar à tela inicial" → instala com ícone do token + nome curto; abre em tela cheia.

- [ ] **Step 5: Commit**

```bash
git add server/public/index.html
git commit -m "feat(pwa): registra SW, manifest dinamico e realtime SSE no viewer"
```

---

## Task 6: Painel — "Re-sincronizar" + "Copiar link" (sem trocar o link)

**Files:**
- Modify: `scripts/main.js` (expor `getMagicLink` na `api`)
- Modify: `scripts/panel.js` (botões por personagem publicado)

Elimina a necessidade de "despublicar + publicar" (que rotaciona o token e quebra o link do jogador). "Re-sincronizar" re-captura com o mesmo token; "Copiar link" reconstrói do flag `token`.

- [ ] **Step 1: Expor `getMagicLink` na api do módulo**

Em `scripts/main.js`, no objeto `api` (onde já tem `syncActor`/`openPanel`), adicionar — usando o helper já existente `buildMagicLink` de `api-client.js` e as settings:

```js
    getMagicLink(actor) {
      const token = actor?.getFlag('t20-ficha-online', 'token');
      if (!token) return null;
      const serviceUrl = game.settings.get('t20-ficha-online', 'serviceUrl');
      return buildMagicLink(serviceUrl, token);
    },
```

> Garantir o import no topo de `main.js`: `import { buildMagicLink } from './api-client.js';` (adicionar se não existir).

- [ ] **Step 2: Adicionar os botões no template/render do painel**

Em `scripts/panel.js`, no ponto onde cada personagem **publicado** é renderizado (lista do painel), adicionar dois controles ao lado do toggle de publicar. No handler de clique:

```js
    // dentro do listener de cliques do painel (delegação), tratar os data-action novos:
    if (action === 'resync') {
      const actor = game.actors.get(actorId);
      if (actor) {
        await game.modules.get('t20-ficha-online').api.syncActor(actor);
        ui.notifications?.info(`"${actor.name}" re-sincronizado (mesmo link).`);
      }
      return;
    }
    if (action === 'copy-link') {
      const actor = game.actors.get(actorId);
      const link = actor && game.modules.get('t20-ficha-online').api.getMagicLink(actor);
      if (link) { await navigator.clipboard.writeText(link); ui.notifications?.info('Link copiado.'); }
      else ui.notifications?.warn('Personagem sem link — publique primeiro.');
      return;
    }
```

E no HTML de cada linha publicada (onde monta os botões), adicionar (apenas quando `isPublished(actor)`):

```html
<a class="t20-action" data-action="resync" data-actor-id="{{id}}" title="Re-sincronizar (mesmo link)"><i class="fas fa-rotate"></i></a>
<a class="t20-action" data-action="copy-link" data-actor-id="{{id}}" title="Copiar link"><i class="fas fa-link"></i></a>
```

> **Nota de implementação:** seguir o padrão EXATO já usado em `panel.js` pra montar linhas e ligar listeners (delegação vs. por-elemento). Ler o arquivo inteiro antes de editar e imitar o estilo existente (não introduzir um padrão novo de eventos).

- [ ] **Step 3: Teste manual**

1. Recarregar o módulo no Foundry (F5).
2. Abrir o painel → num personagem publicado, clicar **Re-sincronizar** → notifica "re-sincronizado (mesmo link)"; a página do jogador (se aberta) atualiza ao vivo (via SSE da Task 2/5).
3. Clicar **Copiar link** → cola o mesmo link de antes (token inalterado).

- [ ] **Step 4: Commit**

```bash
git add scripts/main.js scripts/panel.js
git commit -m "feat(painel): botoes Re-sincronizar e Copiar link (sem rotacionar token)"
```

---

## Task 7: Caddy — não bufferizar o SSE

**Files:**
- Modify: `C:\Caddy\Caddyfile` (bloco `t20.raynathus.com.br`, dentro do `handle` que vai pro Node)
- Modify: `server/deploy/Caddyfile.snippet` (espelhar a mudança no repo)

O `reverse_proxy` do Caddy faz streaming, mas pra SSE garantir o flush imediato adicionamos `flush_interval -1` no proxy do Node. O header `X-Accel-Buffering: no` (já enviado pelo hub) cobre o caso de outros proxies.

- [ ] **Step 1: Editar o Caddyfile**

No bloco `t20.raynathus.com.br`, trocar o `handle { reverse_proxy 127.0.0.1:8731 }` por:

```
	handle {
		reverse_proxy 127.0.0.1:8731 {
			flush_interval -1
		}
	}
```

Espelhar a mesma mudança em `server/deploy/Caddyfile.snippet`.

- [ ] **Step 2: Recarregar o Caddy**

Run (não precisa admin — usa a admin API): `& "C:\Caddy\caddy.exe" reload --config "C:\Caddy\Caddyfile"`
Expected: sem erro; Caddy recarrega.

> `flush_interval -1` faz o Caddy repassar cada chunk imediatamente — necessário pro evento SSE chegar na hora. Sem isso o realtime pode atrasar segundos. Assets/JSON normais não são afetados de forma perceptível.

- [ ] **Step 3: Teste manual ponta-a-ponta**

1. Abrir a ficha no celular instalada como app.
2. GM muda algo no Foundry → app atualiza em ~1s.
3. Desligar o Wi-Fi do celular → reabrir o app → ficha (cacheada) ainda abre completa (offline).

- [ ] **Step 4: Commit**

```bash
git add server/deploy/Caddyfile.snippet
git commit -m "chore(deploy): Caddy flush_interval -1 para SSE (espelho do Caddyfile do PC)"
```

---

## Self-Review

**Spec coverage (seção 3.3 do design + roadmap Fase 3):**
- PWA instalável (manifest + ícone) → Tasks 3, 5. ✅
- Offline (service worker cacheia última ficha + assets) → Task 4. ✅
- Realtime (SSE atualiza ao vivo) → Tasks 1, 2, 5, 7. ✅
- Nome = primeiro nome / ícone = token → Task 3. ✅
- Re-sincronizar sem trocar link (extra acordado) → Task 6. ✅

**Gaps conhecidos / fora de escopo (Fase 4):**
- Token por dispositivo (trocar token-do-link por token-do-device) — Fase 4.
- Ícone PWA em tamanhos exatos 192/512 (hoje declara o token "as-is"; alguns browsers podem warnar mas instalam). Redimensionar exigiria dep nativa — deixado pra Fase 4 se necessário.
- Polish de tema/responsivo fino — Fase 4.

**Consistência de tipos/nomes:**
- `createSseHub()` → `{ subscribe, broadcast, count }` usado igual em sse.js, app.js, testes. ✅
- `createApp({ …, sse })` — assinatura nova com default no-op; `index.js` passa o hub real. ✅
- `api.syncActor` (já existe) + `api.getMagicLink` (novo) usados no painel. ✅
- Caminho do ícone: `data.prototypeToken.texture.src` || `data.img`, normalizado pra `/<path>`. ✅

---

## Notas de ambiente (lembrar na execução)

- Testes da raiz: `npx vitest run`. Não fazer merge com teste vermelho.
- Recarregar serviço após mudar código do servidor: `nssm restart T20Ficha` (passo manual do usuário, admin).
- Recarregar Caddy: `& "C:\Caddy\caddy.exe" reload --config "C:\Caddy\Caddyfile"` (sem admin).
- PWA exige HTTPS — já tem (`t20.raynathus.com.br` via Caddy).
- Ao concluir a branch: merge na `master` local + apaga a branch (padrão do CLAUDE.md).
