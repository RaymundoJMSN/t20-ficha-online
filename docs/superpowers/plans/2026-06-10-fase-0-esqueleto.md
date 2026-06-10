# Fase 0 — Esqueleto Ponta-a-Ponta — Plano de Implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Provar o fluxo Foundry → serviço → tela: um ator do tormenta20 é empurrado para um serviço Node/SQLite e exibido (JSON cru) numa página web.

**Architecture:** Um serviço Node (Express + better-sqlite3) recebe o snapshot de um ator via `POST /api/sync` (protegido por segredo), guarda em SQLite, e devolve por `GET /api/characters/:id`. Uma página estática mínima mostra o JSON. Um módulo Foundry serializa um ator (`actor.toObject()`) e faz o POST. Atrás do Caddy em `t20.raynathus.com.br`.

**Tech Stack:** Node 20+ (ESM), Express 4, better-sqlite3, cors, dotenv. Testes: Vitest + Supertest. Módulo: JS ES module para Foundry VTT v13.

**Nota de design (correção do spec):** o módulo posta no serviço público via HTTPS (`serviceUrl` configurável, default `https://t20.raynathus.com.br`), não em `localhost` — o navegador do GM pode rodar em outra máquina. O `SYNC_SECRET` viaja sobre TLS; o CORS libera a origem do Foundry. A captura de **HTML renderizado** da ficha é da Fase 2; a Fase 0 empurra apenas o **JSON** (`actor.toObject()`), exibido cru para provar o fluxo.

**Escopo da Fase 0 (o que NÃO entra):** auth por link mágico, painel de atores, hooks de sync ao vivo, SSE, PWA/offline, passthrough de assets, renderização da ficha. Tudo isso são fases 1–4.

---

## Estrutura de arquivos

```
t20-ficha-online/
├── module.json                 # MODIFICAR: registrar esmodule do módulo
├── .gitignore                  # CRIAR: ignorar node_modules, *.sqlite
├── package.json                # CRIAR (root): tooling de teste (vitest, supertest)
├── scripts/
│   ├── sync.js                 # CRIAR: buildSnapshot + pushSnapshot (puros, testáveis)
│   └── main.js                 # CRIAR: hooks/settings/api do módulo (teste manual no Foundry)
├── scripts/test/
│   └── sync.test.js            # CRIAR: testes de sync.js
└── server/
    ├── package.json            # CRIAR: deps de runtime do serviço
    ├── .env.example            # CRIAR: variáveis de ambiente documentadas
    ├── src/
    │   ├── db.js               # CRIAR: camada SQLite (createDb)
    │   ├── app.js              # CRIAR: app Express (createApp)
    │   └── index.js            # CRIAR: boot + static + listen
    ├── public/
    │   └── index.html          # CRIAR: visualizador mínimo (JSON cru)
    ├── test/
    │   ├── db.test.js          # CRIAR: testes da camada SQLite
    │   └── app.test.js         # CRIAR: testes das rotas HTTP
    └── deploy/
        └── Caddyfile.snippet   # CRIAR: bloco Caddy para t20.raynathus.com.br
```

Responsabilidades:
- `server/src/db.js` — só persistência. Sem HTTP.
- `server/src/app.js` — só rotas/validação. Recebe `db` injetado (testável sem disco).
- `server/src/index.js` — só boot/config (lê env, abre arquivo SQLite, serve estáticos).
- `scripts/sync.js` — funções puras, sem globais do Foundry no topo (importável em teste).
- `scripts/main.js` — só fiação com o runtime do Foundry (settings, hooks, API).

---

## Task 1: Scaffold do root (tooling de teste) + pacote do serviço

**Files:**
- Create: `.gitignore`
- Create: `package.json` (root — só tooling de teste)
- Create: `server/package.json` (deps de runtime do serviço)

**Por quê dois `package.json`:** o Vitest precisa rodar a partir do root para descobrir os testes do serviço (`server/test/`) **e** do módulo (`scripts/test/`) — ambos abaixo do root. As deps de runtime do serviço (express, cors, dotenv) ficam isoladas em `server/`. A resolução de módulos do Node sobe diretórios, então testes no root acham `vitest`/`supertest` (root) e o código do serviço acha `express` (server). O banco usa `node:sqlite` (embutido no Node 24+), sem dependência nativa.

- [ ] **Step 1: Criar `.gitignore`**

```
node_modules/
*.sqlite
*.sqlite-shm
*.sqlite-wal
.env
```

- [ ] **Step 2: Criar `package.json` (root)**

```json
{
  "name": "t20-ficha-online",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=20"
  },
  "scripts": {
    "test": "vitest run"
  },
  "devDependencies": {
    "supertest": "^7.0.0",
    "vitest": "^3.0.5"
  }
}
```

- [ ] **Step 3: Criar `server/package.json`**

```json
{
  "name": "t20-ficha-online-server",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=20"
  },
  "scripts": {
    "start": "node src/index.js"
  },
  "dependencies": {
    "cors": "^2.8.5",
    "dotenv": "^16.4.7",
    "express": "^4.21.2"
  }
}
```

- [ ] **Step 4: Instalar dependências (root + server)**

Run:
```bash
npm install
cd server && npm install
```
Expected: cria `node_modules` no root (vitest, supertest) e `server/node_modules` (express, cors, dotenv) sem erros. O banco usa `node:sqlite` (embutido no Node 24+) — nenhuma compilação nativa.

- [ ] **Step 5: Commit**

```bash
git add .gitignore package.json package-lock.json server/package.json server/package-lock.json
git commit -m "chore: scaffold root test tooling and node sync service package"
```

---

## Task 2: Camada SQLite (`db.js`)

**Files:**
- Create: `server/src/db.js`
- Test: `server/test/db.test.js`

- [ ] **Step 1: Escrever o teste que falha**

Create `server/test/db.test.js`:

```js
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createDb } from '../src/db.js';

describe('createDb', () => {
  let db;
  beforeEach(() => { db = createDb(':memory:'); });
  afterEach(() => { db.close(); });

  it('retorna null para personagem inexistente', () => {
    expect(db.getCharacter('nope')).toBeNull();
  });

  it('insere e lê um personagem', () => {
    db.upsertCharacter({ id: 'a1', name: 'Arsenal', data: { lvl: 3 }, updatedAt: 1000 });
    expect(db.getCharacter('a1')).toEqual({
      id: 'a1', name: 'Arsenal', data: { lvl: 3 }, updatedAt: 1000,
    });
  });

  it('upsert sobrescreve o registro existente', () => {
    db.upsertCharacter({ id: 'a1', name: 'Arsenal', data: { lvl: 3 }, updatedAt: 1000 });
    db.upsertCharacter({ id: 'a1', name: 'Arsenal', data: { lvl: 4 }, updatedAt: 2000 });
    expect(db.getCharacter('a1')).toEqual({
      id: 'a1', name: 'Arsenal', data: { lvl: 4 }, updatedAt: 2000,
    });
  });
});
```

- [ ] **Step 2: Rodar o teste e confirmar a falha**

Run (da raiz do repo): `npx vitest run server/test/db.test.js`
Expected: FAIL — `Cannot find module '../src/db.js'`.

- [ ] **Step 3: Implementar `server/src/db.js`**

```js
import { DatabaseSync } from 'node:sqlite';

export function createDb(path = ':memory:') {
  const sqlite = new DatabaseSync(path);
  sqlite.exec('PRAGMA journal_mode = WAL');
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS characters (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      data TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  const upsertStmt = sqlite.prepare(`
    INSERT INTO characters (id, name, data, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      data = excluded.data,
      updated_at = excluded.updated_at;
  `);
  const getStmt = sqlite.prepare(
    `SELECT id, name, data, updated_at FROM characters WHERE id = ?`
  );

  return {
    upsertCharacter({ id, name, data, updatedAt }) {
      upsertStmt.run(id, name, JSON.stringify(data), updatedAt);
    },
    getCharacter(id) {
      const row = getStmt.get(id);
      if (!row) return null;
      return {
        id: row.id,
        name: row.name,
        data: JSON.parse(row.data),
        updatedAt: row.updated_at,
      };
    },
    close() { sqlite.close(); },
    raw: sqlite,
  };
}
```

**Nota:** `node:sqlite` é experimental no Node 24 e emite um `ExperimentalWarning` no stderr ao importar — esperado, não é erro. Retorna linhas como objetos simples; `get()` devolve `undefined` quando não há linha (tratado pelo `if (!row)`).

- [ ] **Step 4: Rodar o teste e confirmar que passa**

Run (da raiz do repo): `npx vitest run server/test/db.test.js`
Expected: PASS — 3 testes verdes.

- [ ] **Step 5: Commit**

```bash
git add server/src/db.js server/test/db.test.js
git commit -m "feat(server): sqlite character store with upsert"
```

---

## Task 3: Rota `POST /api/sync` (segredo + persistência)

**Files:**
- Create: `server/src/app.js`
- Test: `server/test/app.test.js`

- [ ] **Step 1: Escrever o teste que falha**

Create `server/test/app.test.js`:

```js
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createDb } from '../src/db.js';

const SECRET = 'test-secret';

function makeApp() {
  const db = createDb(':memory:');
  const app = createApp({ db, syncSecret: SECRET, allowedOrigin: '*' });
  return { app, db };
}

describe('POST /api/sync', () => {
  let app;
  beforeEach(() => { ({ app } = makeApp()); });

  it('rejeita sem segredo (401)', async () => {
    await request(app)
      .post('/api/sync')
      .send({ characterId: 'a1', name: 'Arsenal', data: {} })
      .expect(401);
  });

  it('rejeita segredo errado (401)', async () => {
    await request(app)
      .post('/api/sync')
      .set('x-sync-secret', 'wrong')
      .send({ characterId: 'a1', name: 'Arsenal', data: {} })
      .expect(401);
  });

  it('rejeita corpo incompleto (400)', async () => {
    await request(app)
      .post('/api/sync')
      .set('x-sync-secret', SECRET)
      .send({ name: 'Arsenal' })
      .expect(400);
  });

  it('aceita e persiste com segredo correto (200)', async () => {
    await request(app)
      .post('/api/sync')
      .set('x-sync-secret', SECRET)
      .send({ characterId: 'a1', name: 'Arsenal', data: { lvl: 3 } })
      .expect(200)
      .expect((res) => { expect(res.body.ok).toBe(true); });
  });
});
```

- [ ] **Step 2: Rodar o teste e confirmar a falha**

Run (da raiz do repo): `npx vitest run server/test/app.test.js`
Expected: FAIL — `Cannot find module '../src/app.js'`.

- [ ] **Step 3: Implementar `server/src/app.js`**

```js
import express from 'express';
import cors from 'cors';

export function createApp({ db, syncSecret, allowedOrigin }) {
  const app = express();
  app.use(cors({ origin: allowedOrigin || true }));
  app.use(express.json({ limit: '5mb' }));

  app.post('/api/sync', (req, res) => {
    const secret = req.get('x-sync-secret');
    if (!syncSecret || secret !== syncSecret) {
      return res.status(401).json({ error: 'invalid secret' });
    }
    const { characterId, name, data } = req.body ?? {};
    if (!characterId || !name || data === undefined) {
      return res.status(400).json({ error: 'missing fields' });
    }
    db.upsertCharacter({ id: characterId, name, data, updatedAt: Date.now() });
    return res.json({ ok: true });
  });

  return app;
}
```

- [ ] **Step 4: Rodar o teste e confirmar que passa**

Run (da raiz do repo): `npx vitest run server/test/app.test.js`
Expected: PASS — 4 testes verdes.

- [ ] **Step 5: Commit**

```bash
git add server/src/app.js server/test/app.test.js
git commit -m "feat(server): POST /api/sync with shared-secret guard"
```

---

## Task 4: Rota `GET /api/characters/:id`

**Files:**
- Modify: `server/src/app.js`
- Modify: `server/test/app.test.js`

- [ ] **Step 1: Adicionar o teste que falha**

Append to `server/test/app.test.js`:

```js
describe('GET /api/characters/:id', () => {
  let app;
  beforeEach(() => { ({ app } = makeApp()); });

  it('retorna 404 para id desconhecido', async () => {
    await request(app).get('/api/characters/nope').expect(404);
  });

  it('retorna o personagem após sync', async () => {
    await request(app)
      .post('/api/sync')
      .set('x-sync-secret', SECRET)
      .send({ characterId: 'a1', name: 'Arsenal', data: { lvl: 3 } })
      .expect(200);

    await request(app)
      .get('/api/characters/a1')
      .expect(200)
      .expect((res) => {
        expect(res.body.id).toBe('a1');
        expect(res.body.name).toBe('Arsenal');
        expect(res.body.data).toEqual({ lvl: 3 });
        expect(typeof res.body.updatedAt).toBe('number');
      });
  });
});
```

- [ ] **Step 2: Rodar o teste e confirmar a falha**

Run (da raiz do repo): `npx vitest run server/test/app.test.js`
Expected: FAIL — GET `/api/characters/a1` retorna 404 (rota inexistente cai no handler padrão do Express).

- [ ] **Step 3: Adicionar a rota em `server/src/app.js`**

Insira o handler abaixo logo após o handler de `POST /api/sync`, antes do `return app;`:

```js
  app.get('/api/characters/:id', (req, res) => {
    const character = db.getCharacter(req.params.id);
    if (!character) return res.status(404).json({ error: 'not found' });
    return res.json(character);
  });
```

- [ ] **Step 4: Rodar o teste e confirmar que passa**

Run (da raiz do repo): `npx vitest run server/test/app.test.js`
Expected: PASS — 6 testes verdes (4 do sync + 2 do GET).

- [ ] **Step 5: Commit**

```bash
git add server/src/app.js server/test/app.test.js
git commit -m "feat(server): GET /api/characters/:id read endpoint"
```

---

## Task 5: CORS para a origem do Foundry

**Files:**
- Modify: `server/test/app.test.js`

(A implementação já existe via `cors()` na Task 3; aqui travamos o comportamento com um teste para evitar regressão.)

- [ ] **Step 1: Adicionar o teste que falha (ou já passa)**

Append to `server/test/app.test.js`:

```js
describe('CORS', () => {
  it('reflete a origem permitida no preflight OPTIONS', async () => {
    const db = createDb(':memory:');
    const app = createApp({ db, syncSecret: SECRET, allowedOrigin: 'https://foundry.raynathus.com.br' });
    await request(app)
      .options('/api/sync')
      .set('Origin', 'https://foundry.raynathus.com.br')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'x-sync-secret,content-type')
      .expect(204)
      .expect('access-control-allow-origin', 'https://foundry.raynathus.com.br');
  });
});
```

- [ ] **Step 2: Rodar o teste**

Run (da raiz do repo): `npx vitest run server/test/app.test.js`
Expected: PASS — o middleware `cors` configurado por `allowedOrigin` já responde ao preflight. Se FAIL, confirmar que `app.use(cors(...))` está antes das rotas em `app.js`.

- [ ] **Step 3: Commit**

```bash
git add server/test/app.test.js
git commit -m "test(server): lock CORS preflight behavior for foundry origin"
```

---

## Task 6: Boot do serviço + visualizador estático

**Files:**
- Create: `server/src/index.js`
- Create: `server/public/index.html`
- Create: `server/.env.example`

- [ ] **Step 1: Criar `server/.env.example`**

```
# Porta do serviço (Caddy faz reverse_proxy para esta porta)
PORT=8731
# Segredo compartilhado com o módulo Foundry (settings > Segredo de sincronização)
SYNC_SECRET=troque-este-segredo
# Origem do Foundry permitida no CORS
ALLOWED_ORIGIN=https://foundry.raynathus.com.br
# Caminho do arquivo SQLite
DB_PATH=./data.sqlite
```

- [ ] **Step 2: Criar `server/src/index.js`**

```js
import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb } from './db.js';
import { createApp } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const db = createDb(process.env.DB_PATH || path.join(__dirname, '..', 'data.sqlite'));
const app = createApp({
  db,
  syncSecret: process.env.SYNC_SECRET,
  allowedOrigin: process.env.ALLOWED_ORIGIN,
});

app.use(express.static(path.join(__dirname, '..', 'public')));

const port = Number(process.env.PORT || 8731);
app.listen(port, () => {
  console.log(`t20-ficha-online | serviço ouvindo na porta ${port}`);
});
```

- [ ] **Step 3: Criar `server/public/index.html`**

```html
<!doctype html>
<html lang="pt-br">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>T20 Ficha Online — Fase 0</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 1rem; background: #1b1b1b; color: #eee; }
    input, button { font-size: 1rem; padding: .4rem; }
    pre { background: #111; padding: 1rem; overflow: auto; border-radius: 6px; }
  </style>
</head>
<body>
  <h1>T20 Ficha Online — Fase 0</h1>
  <p>Cole o ID do ator e clique em Buscar (prova de fluxo; JSON cru).</p>
  <input id="cid" placeholder="ID do ator" size="30" />
  <button id="go">Buscar</button>
  <pre id="out">—</pre>
  <script>
    const out = document.getElementById('out');
    document.getElementById('go').addEventListener('click', async () => {
      const id = document.getElementById('cid').value.trim();
      if (!id) return;
      out.textContent = 'carregando...';
      try {
        const res = await fetch(`/api/characters/${encodeURIComponent(id)}`);
        if (!res.ok) { out.textContent = `erro ${res.status}`; return; }
        const json = await res.json();
        out.textContent = JSON.stringify(json, null, 2);
      } catch (e) {
        out.textContent = 'falha: ' + e.message;
      }
    });
  </script>
</body>
</html>
```

- [ ] **Step 4: Rodar o serviço e verificar manualmente**

Run:
```bash
cd server && copy .env.example .env
node src/index.js
```
Expected: console imprime `serviço ouvindo na porta 8731`. Abrir `http://localhost:8731` mostra a página. Em outro terminal:
```bash
curl -X POST http://localhost:8731/api/sync -H "x-sync-secret: troque-este-segredo" -H "Content-Type: application/json" -d "{\"characterId\":\"demo\",\"name\":\"Demo\",\"data\":{\"ok\":true}}"
```
Expected: `{"ok":true}`. Na página, digitar `demo` → Buscar → mostra o JSON. Parar o serviço (Ctrl+C).

- [ ] **Step 5: Commit**

```bash
git add server/src/index.js server/public/index.html server/.env.example
git commit -m "feat(server): boot, static viewer and env example"
```

---

## Task 7: Funções de sync do módulo (`sync.js`)

**Files:**
- Create: `scripts/sync.js`
- Test: `scripts/test/sync.test.js`

(Estas funções são puras — não tocam globais do Foundry no topo — para serem testáveis com Vitest. Reutilizam o `package.json`/Vitest do `server/` rodando a partir da raiz.)

- [ ] **Step 1: Escrever o teste que falha**

Create `scripts/test/sync.test.js`:

```js
import { describe, it, expect, vi } from 'vitest';
import { buildSnapshot, pushSnapshot } from '../sync.js';

describe('buildSnapshot', () => {
  it('extrai id, name e data do ator', () => {
    const actor = {
      id: 'a1',
      name: 'Arsenal',
      toObject: () => ({ type: 'character', system: { lvl: 3 } }),
    };
    expect(buildSnapshot(actor)).toEqual({
      characterId: 'a1',
      name: 'Arsenal',
      data: { type: 'character', system: { lvl: 3 } },
    });
  });
});

describe('pushSnapshot', () => {
  const snapshot = { characterId: 'a1', name: 'Arsenal', data: { lvl: 3 } };

  it('faz POST para /api/sync com segredo e corpo', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    await pushSnapshot(snapshot, {
      serviceUrl: 'https://t20.raynathus.com.br/',
      secret: 's3cr3t',
      fetchImpl,
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, opts] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://t20.raynathus.com.br/api/sync');
    expect(opts.method).toBe('POST');
    expect(opts.headers['x-sync-secret']).toBe('s3cr3t');
    expect(JSON.parse(opts.body)).toEqual(snapshot);
  });

  it('lança erro quando a resposta não é ok', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
    await expect(
      pushSnapshot(snapshot, { serviceUrl: 'https://x', secret: 'bad', fetchImpl })
    ).rejects.toThrow('401');
  });
});
```

- [ ] **Step 2: Rodar o teste e confirmar a falha**

Run (da raiz do repo): `cd server && npx vitest run ../scripts/test/sync.test.js`
Expected: FAIL — `Cannot find module '../sync.js'`.

- [ ] **Step 3: Implementar `scripts/sync.js`**

```js
export function buildSnapshot(actor) {
  return {
    characterId: actor.id,
    name: actor.name,
    data: actor.toObject(),
  };
}

export async function pushSnapshot(snapshot, { serviceUrl, secret, fetchImpl = fetch }) {
  const base = serviceUrl.replace(/\/$/, '');
  const res = await fetchImpl(`${base}/api/sync`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-sync-secret': secret,
    },
    body: JSON.stringify(snapshot),
  });
  if (!res.ok) {
    throw new Error(`sync falhou: ${res.status}`);
  }
  return res.json();
}
```

- [ ] **Step 4: Rodar o teste e confirmar que passa**

Run (da raiz do repo): `npx vitest run scripts/test/sync.test.js`
Expected: PASS — 3 testes verdes.

- [ ] **Step 5: Commit**

```bash
git add scripts/sync.js scripts/test/sync.test.js
git commit -m "feat(module): pure buildSnapshot/pushSnapshot helpers"
```

---

## Task 8: Fiação do módulo no Foundry (`main.js` + `module.json`)

**Files:**
- Modify: `module.json`
- Create: `scripts/main.js`

(Sem teste automatizado — exige runtime do Foundry. Verificação manual no Step 4.)

- [ ] **Step 1: Modificar `module.json`**

Substituir o conteúdo de `module.json` por (adiciona `esmodules`):

```json
{
  "id": "t20-ficha-online",
  "title": "T20 Ficha Online",
  "version": "1.0.0",
  "compatibility": {
    "minimum": "13",
    "verified": "13"
  },
  "esmodules": [
    "scripts/main.js"
  ],
  "flags": {
    "canUpload": true
  },
  "relationships": {
    "systems": [
      {
        "id": "tormenta20",
        "type": "system",
        "compatibility": {}
      }
    ]
  },
  "description": "Acesso somente-leitura às fichas de Tormenta 20 por site/celular, com sincronização a partir do Foundry."
}
```

- [ ] **Step 2: Criar `scripts/main.js`**

```js
import { buildSnapshot, pushSnapshot } from './sync.js';

const MODULE_ID = 't20-ficha-online';

Hooks.once('init', () => {
  game.settings.register(MODULE_ID, 'serviceUrl', {
    name: 'URL do serviço',
    hint: 'Endereço público do serviço de fichas. Ex: https://t20.raynathus.com.br',
    scope: 'world',
    config: true,
    type: String,
    default: 'https://t20.raynathus.com.br',
  });

  game.settings.register(MODULE_ID, 'syncSecret', {
    name: 'Segredo de sincronização',
    hint: 'Mesmo valor de SYNC_SECRET configurado no serviço.',
    scope: 'world',
    config: true,
    type: String,
    default: '',
  });

  game.settings.register(MODULE_ID, 'testActorId', {
    name: '[Fase 0] ID do ator de teste',
    hint: 'Ator sincronizado automaticamente ao carregar o mundo (prova de fluxo).',
    scope: 'world',
    config: true,
    type: String,
    default: '',
  });
});

async function syncActor(actor) {
  if (!actor) throw new Error('Ator inválido para sincronização.');
  const serviceUrl = game.settings.get(MODULE_ID, 'serviceUrl');
  const secret = game.settings.get(MODULE_ID, 'syncSecret');
  if (!serviceUrl || !secret) {
    ui.notifications?.warn('T20 Ficha Online: configure URL do serviço e segredo.');
    return;
  }
  const snapshot = buildSnapshot(actor);
  const result = await pushSnapshot(snapshot, { serviceUrl, secret });
  ui.notifications?.info(`Ficha "${actor.name}" sincronizada.`);
  console.log(`${MODULE_ID} | sincronizado`, snapshot.characterId);
  return result;
}

Hooks.once('ready', async () => {
  const mod = game.modules.get(MODULE_ID);
  if (mod) mod.api = { syncActor };

  const testActorId = game.settings.get(MODULE_ID, 'testActorId');
  if (testActorId) {
    const actor = game.actors.get(testActorId);
    if (!actor) {
      console.warn(`${MODULE_ID} | ator de teste ${testActorId} não encontrado`);
      return;
    }
    try {
      await syncActor(actor);
    } catch (e) {
      console.error(`${MODULE_ID} | sync inicial falhou`, e);
      ui.notifications?.error('T20 Ficha Online: sync inicial falhou (ver console).');
    }
  }
});
```

- [ ] **Step 3: Commit**

```bash
git add module.json scripts/main.js
git commit -m "feat(module): settings, ready auto-sync and module api"
```

- [ ] **Step 4: Verificação manual no Foundry**

1. Subir o serviço local: `cd server && node src/index.js`.
2. No Foundry (mundo tormenta20), ativar o módulo "T20 Ficha Online".
3. Configurações do módulo: `URL do serviço` = `http://localhost:8731`, `Segredo` = valor de `SYNC_SECRET` do `.env`, `ID do ator de teste` = id de um personagem (pegar via console: `game.actors.getName('NomeDoPersonagem').id`).
4. Recarregar o mundo (F5). Esperado: notificação "Ficha ... sincronizada".
5. Abrir `http://localhost:8731`, digitar o id do ator → Buscar → ver o JSON completo do ator (`actor.toObject()`).
6. Alternativa manual no console: `game.modules.get('t20-ficha-online').api.syncActor(game.actors.getName('NomeDoPersonagem'))`.

Expected: JSON do ator aparece na página. Fluxo Foundry → serviço → tela provado.

---

## Task 9: Bloco Caddy + verificação ponta-a-ponta pública

**Files:**
- Create: `server/deploy/Caddyfile.snippet`

- [ ] **Step 1: Criar `server/deploy/Caddyfile.snippet`**

```
# Adicionar ao Caddyfile do PC (ao lado do bloco foundry.raynathus.com.br).
# Recarregar Caddy depois: caddy reload  (ou o comando do seu service).
t20.raynathus.com.br {
	encode gzip
	reverse_proxy localhost:8731
}
```

- [ ] **Step 2: Aplicar e recarregar o Caddy**

Adicionar o bloco ao Caddyfile real, garantir o serviço Node rodando na porta 8731, recarregar o Caddy.
Expected: `https://t20.raynathus.com.br` abre a página da Fase 0 com TLS válido (Caddy emite o certificado).

- [ ] **Step 3: Verificação ponta-a-ponta pública**

1. Nas settings do módulo, trocar `URL do serviço` para `https://t20.raynathus.com.br`.
2. Recarregar o mundo no Foundry (ou chamar a API de sync).
3. Esperado: notificação de sync OK (sem erro de CORS — confirmar `ALLOWED_ORIGIN=https://foundry.raynathus.com.br` no `.env`).
4. Abrir `https://t20.raynathus.com.br` no **celular**, digitar o id do ator → ver o JSON.

Expected: ficha visível pelo domínio público, do celular, com o mundo podendo estar fechado (serviço independe do Foundry). Fim da Fase 0.

- [ ] **Step 4: Commit**

```bash
git add server/deploy/Caddyfile.snippet
git commit -m "docs(deploy): caddy reverse-proxy snippet for t20 subdomain"
```

---

## Critério de conclusão da Fase 0

- `npm test` (da raiz) → todos os testes verdes (db + app + sync).
- Serviço sobe e serve a página.
- Módulo Foundry empurra um ator e o JSON aparece na página, local e pelo domínio público.
- Caddy expõe `t20.raynathus.com.br` com HTTPS.

Pronto para a Fase 1 (link mágico, painel de atores, sync ao vivo).
```
