# Fase 1a — Auth por Link Mágico (servidor) — Plano de Implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trancar a leitura das fichas atrás de um token por jogador: cada jogador acessa **só a própria** ficha via um link mágico, e o GM cria/revoga esses tokens por endpoints protegidos pelo segredo.

**Architecture:** Adiciona uma tabela `players` (1 por personagem publicado, com token aleatório revogável) ao serviço Node/SQLite existente. Novos endpoints: `POST /api/players` e `DELETE /api/players/:characterId` (protegidos pelo `SYNC_SECRET`) para o módulo gerenciar tokens; `GET /api/sheet` (autenticado por `Authorization: Bearer <token>`) que devolve **apenas** a ficha do dono do token. Fecha o buraco da Fase 0 removendo o `GET /api/characters/:id` aberto e troca o viewer de debug por um viewer baseado em token.

**Tech Stack:** Node 24 (ESM), Express 4, `node:sqlite`, `node:crypto` (`randomBytes`). Testes: Vitest + Supertest, rodados da raiz do repo (`npx vitest run`).

**Contexto (o que já existe da Fase 0):**
- `server/src/db.js` — `createDb(path)` expõe `upsertCharacter`, `getCharacter`, `close`.
- `server/src/app.js` — `createApp({db, syncSecret, allowedOrigin})` com `safeCompare` (timing-safe), `POST /api/sync` (header `x-sync-secret`), `GET /api/characters/:id` (ABERTO — será removido), e um middleware de erro no fim.
- `server/src/index.js` — boot, fail-fast em `SYNC_SECRET`, bind `127.0.0.1`, `express.static(public)`.
- `server/public/index.html` — viewer de debug que pede um id (será substituído).

**Nota de design (ajuste vs spec):** o link mágico usa **query string** `https://t20.raynathus.com.br/?t=<token>` em vez de `/l/<token>`. Motivo: o `express.static` já serve `index.html` em `/`; com `?t=` o cliente lê o token e não precisa de rota extra no servidor nem acoplar o `publicDir` ao `app.js`. Mesma segurança (token longo aleatório), menos código.

**Escopo Fase 1a (o que NÃO entra — fica pra Fase 1b):** painel de atores no módulo, botão publicar/despublicar, geração do link pelo módulo, hooks de sync ao vivo, re-sync no `ready`. A renderização da ficha (HTML) continua sendo Fase 2 — aqui o `/api/sheet` devolve o **JSON** e o viewer mostra JSON.

---

## Estrutura de arquivos

```
server/
├── src/
│   ├── db.js        # MODIFICAR: tabela players + CRUD de players + deleteCharacter
│   ├── app.js       # MODIFICAR: makeToken + getBearerToken + 3 rotas; remover GET /api/characters/:id
│   └── index.js     # sem mudança
├── public/
│   └── index.html   # SUBSTITUIR: viewer por token (?t=) chamando /api/sheet
└── test/
    ├── db.test.js   # MODIFICAR: testes dos players
    └── app.test.js  # MODIFICAR: testes das rotas de auth + remoção do /api/characters/:id
```

Responsabilidades (mantidas): `db.js` só persistência; `app.js` só rotas/validação (recebe `db` e agora `makeToken` injetados — testável e determinístico); `index.js` só boot.

---

## Task 1: Tabela `players` + CRUD + `deleteCharacter` no `db.js`

**Files:**
- Modify: `server/src/db.js`
- Test: `server/test/db.test.js`

- [ ] **Step 1: Escrever os testes que falham**

Append to `server/test/db.test.js`:

```js
describe('players', () => {
  let db;
  beforeEach(() => { db = createDb(':memory:'); });
  afterEach(() => { db.close(); });

  it('retorna null para token/character desconhecidos', () => {
    expect(db.getPlayerByCharacterId('nope')).toBeNull();
    expect(db.getActivePlayerByToken('nope')).toBeNull();
  });

  it('cria e lê um player por character e por token', () => {
    db.upsertPlayer({ characterId: 'a1', name: 'Arsenal', token: 't1', createdAt: 1000 });
    expect(db.getPlayerByCharacterId('a1')).toEqual({
      characterId: 'a1', name: 'Arsenal', token: 't1', createdAt: 1000, revoked: false,
    });
    expect(db.getActivePlayerByToken('t1')).toEqual({
      characterId: 'a1', name: 'Arsenal', token: 't1', createdAt: 1000, revoked: false,
    });
  });

  it('revoga: token deixa de resolver, flag vira true', () => {
    db.upsertPlayer({ characterId: 'a1', name: 'Arsenal', token: 't1', createdAt: 1000 });
    db.revokePlayer('a1');
    expect(db.getActivePlayerByToken('t1')).toBeNull();
    expect(db.getPlayerByCharacterId('a1').revoked).toBe(true);
  });

  it('re-publicar (upsert) reativa com token novo e mata o token antigo', () => {
    db.upsertPlayer({ characterId: 'a1', name: 'Arsenal', token: 't1', createdAt: 1000 });
    db.revokePlayer('a1');
    db.upsertPlayer({ characterId: 'a1', name: 'Arsenal', token: 't2', createdAt: 2000 });
    expect(db.getActivePlayerByToken('t1')).toBeNull();
    expect(db.getActivePlayerByToken('t2')).not.toBeNull();
    expect(db.getPlayerByCharacterId('a1').revoked).toBe(false);
  });

  it('deleteCharacter remove o snapshot', () => {
    db.upsertCharacter({ id: 'a1', name: 'Arsenal', data: { lvl: 1 }, updatedAt: 1 });
    db.deleteCharacter('a1');
    expect(db.getCharacter('a1')).toBeNull();
  });
});
```

- [ ] **Step 2: Rodar e confirmar a falha**

Run (da raiz): `npx vitest run server/test/db.test.js`
Expected: FAIL — `db.getPlayerByCharacterId is not a function`.

- [ ] **Step 3: Implementar no `server/src/db.js`**

Dentro de `createDb`, **após** o bloco `sqlite.exec(\`CREATE TABLE IF NOT EXISTS characters ...\`)`, adicione a criação da tabela `players`:

```js
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS players (
      character_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      token TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0
    );
  `);
```

Logo abaixo das prepared statements existentes (`upsertStmt`, `getStmt`), adicione:

```js
  const upsertPlayerStmt = sqlite.prepare(`
    INSERT INTO players (character_id, name, token, created_at, revoked)
    VALUES (?, ?, ?, ?, 0)
    ON CONFLICT(character_id) DO UPDATE SET
      name = excluded.name,
      token = excluded.token,
      revoked = 0;
  `);
  const getPlayerByCharStmt = sqlite.prepare(
    `SELECT character_id, name, token, created_at, revoked FROM players WHERE character_id = ?`
  );
  const getPlayerByTokenStmt = sqlite.prepare(
    `SELECT character_id, name, token, created_at, revoked FROM players WHERE token = ? AND revoked = 0`
  );
  const revokePlayerStmt = sqlite.prepare(`UPDATE players SET revoked = 1 WHERE character_id = ?`);
  const deleteCharStmt = sqlite.prepare(`DELETE FROM characters WHERE id = ?`);

  function mapPlayer(row) {
    if (!row) return null;
    return {
      characterId: row.character_id,
      name: row.name,
      token: row.token,
      createdAt: row.created_at,
      revoked: !!row.revoked,
    };
  }
```

No objeto retornado por `createDb` (onde estão `upsertCharacter`, `getCharacter`, `close`), adicione estes métodos:

```js
    upsertPlayer({ characterId, name, token, createdAt }) {
      upsertPlayerStmt.run(characterId, name, token, createdAt);
    },
    getPlayerByCharacterId(characterId) {
      return mapPlayer(getPlayerByCharStmt.get(characterId));
    },
    getActivePlayerByToken(token) {
      return mapPlayer(getPlayerByTokenStmt.get(token));
    },
    revokePlayer(characterId) {
      revokePlayerStmt.run(characterId);
    },
    deleteCharacter(id) {
      deleteCharStmt.run(id);
    },
```

- [ ] **Step 4: Rodar e confirmar que passa**

Run: `npx vitest run server/test/db.test.js`
Expected: PASS — os 3 testes antigos + 5 novos verdes.

- [ ] **Step 5: Commit**

```bash
git add server/src/db.js server/test/db.test.js
git commit -m "feat(server): players table with token CRUD and deleteCharacter"
```

---

## Task 2: `POST /api/players` + helpers de token

**Files:**
- Modify: `server/src/app.js`
- Test: `server/test/app.test.js`

- [ ] **Step 1: Escrever os testes que falham**

Append to `server/test/app.test.js`:

```js
describe('POST /api/players', () => {
  function appWith(makeToken) {
    const db = createDb(':memory:');
    const app = createApp({ db, syncSecret: SECRET, allowedOrigin: '*', makeToken });
    return { app, db };
  }

  it('rejeita sem segredo (401)', async () => {
    const { app } = appWith(() => 'tok');
    await request(app).post('/api/players').send({ characterId: 'a1', name: 'Arsenal' }).expect(401);
  });

  it('rejeita corpo incompleto (400)', async () => {
    const { app } = appWith(() => 'tok');
    await request(app).post('/api/players').set('x-sync-secret', SECRET).send({ name: 'Arsenal' }).expect(400);
  });

  it('cria player e retorna token', async () => {
    const { app } = appWith(() => 'tok-1');
    await request(app)
      .post('/api/players').set('x-sync-secret', SECRET)
      .send({ characterId: 'a1', name: 'Arsenal' })
      .expect(200)
      .expect((res) => {
        expect(res.body).toEqual({ characterId: 'a1', name: 'Arsenal', token: 'tok-1' });
      });
  });

  it('é idempotente: 2ª chamada no mesmo character devolve o MESMO token', async () => {
    let n = 0;
    const { app } = appWith(() => `tok-${++n}`);
    const first = await request(app).post('/api/players').set('x-sync-secret', SECRET).send({ characterId: 'a1', name: 'Arsenal' });
    const second = await request(app).post('/api/players').set('x-sync-secret', SECRET).send({ characterId: 'a1', name: 'Arsenal' });
    expect(first.body.token).toBe('tok-1');
    expect(second.body.token).toBe('tok-1');
  });
});
```

- [ ] **Step 2: Rodar e confirmar a falha**

Run: `npx vitest run server/test/app.test.js`
Expected: FAIL — `POST /api/players` retorna 404 (rota inexistente).

- [ ] **Step 3: Implementar no `server/src/app.js`**

No topo, junto dos imports existentes, adicione:

```js
import { randomBytes } from 'node:crypto';
```

Entre a função `safeCompare` e `export function createApp`, adicione dois helpers:

```js
function defaultMakeToken() {
  return randomBytes(32).toString('hex');
}

function getBearerToken(req) {
  const header = req.get('authorization') ?? '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : null;
}
```

Altere a assinatura de `createApp` para aceitar `makeToken`:

```js
export function createApp({ db, syncSecret, allowedOrigin, makeToken = defaultMakeToken }) {
```

Adicione a rota abaixo **imediatamente antes** do middleware de erro final (`app.use((err, _req, res, _next) => {`):

```js
  app.post('/api/players', (req, res) => {
    const secret = req.get('x-sync-secret');
    if (!safeCompare(syncSecret, secret)) {
      return res.status(401).json({ error: 'invalid secret' });
    }
    const { characterId, name } = req.body ?? {};
    if (!characterId || !name) {
      return res.status(400).json({ error: 'missing fields' });
    }
    try {
      const existing = db.getPlayerByCharacterId(characterId);
      if (existing && !existing.revoked) {
        return res.json({ characterId, name: existing.name, token: existing.token });
      }
      const token = makeToken();
      db.upsertPlayer({ characterId, name, token, createdAt: Date.now() });
      return res.json({ characterId, name, token });
    } catch (err) {
      console.error('createPlayer failed', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });
```

- [ ] **Step 4: Rodar e confirmar que passa**

Run: `npx vitest run server/test/app.test.js`
Expected: PASS — testes antigos + 4 novos de `POST /api/players` verdes.

- [ ] **Step 5: Commit**

```bash
git add server/src/app.js server/test/app.test.js
git commit -m "feat(server): POST /api/players issues idempotent per-character token"
```

---

## Task 3: `GET /api/sheet` (autenticado por Bearer token)

**Files:**
- Modify: `server/src/app.js`
- Test: `server/test/app.test.js`

- [ ] **Step 1: Escrever os testes que falham**

Append to `server/test/app.test.js`:

```js
describe('GET /api/sheet', () => {
  function appWith(makeToken) {
    const db = createDb(':memory:');
    const app = createApp({ db, syncSecret: SECRET, allowedOrigin: '*', makeToken });
    return { app, db };
  }

  async function publish(app, characterId, name) {
    const res = await request(app).post('/api/players').set('x-sync-secret', SECRET).send({ characterId, name });
    return res.body.token;
  }
  async function sync(app, characterId, name, data) {
    await request(app).post('/api/sync').set('x-sync-secret', SECRET).send({ characterId, name, data }).expect(200);
  }

  it('sem token -> 401', async () => {
    const { app } = appWith(() => 'tok-1');
    await request(app).get('/api/sheet').expect(401);
  });

  it('token inválido -> 401', async () => {
    const { app } = appWith(() => 'tok-1');
    await request(app).get('/api/sheet').set('Authorization', 'Bearer naoexiste').expect(401);
  });

  it('token válido mas ainda não sincronizado -> 404', async () => {
    const { app } = appWith(() => 'tok-1');
    const token = await publish(app, 'a1', 'Arsenal');
    await request(app).get('/api/sheet').set('Authorization', `Bearer ${token}`).expect(404);
  });

  it('token válido após sync -> 200 com a ficha do dono', async () => {
    const { app } = appWith(() => 'tok-1');
    const token = await publish(app, 'a1', 'Arsenal');
    await sync(app, 'a1', 'Arsenal', { lvl: 3 });
    await request(app)
      .get('/api/sheet').set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect((res) => {
        expect(res.body.id).toBe('a1');
        expect(res.body.data).toEqual({ lvl: 3 });
      });
  });

  it('um token nunca lê a ficha de outro personagem', async () => {
    let n = 0;
    const { app } = appWith(() => `tok-${++n}`);
    const tokenA = await publish(app, 'a1', 'Arsenal');
    await publish(app, 'b2', 'Bardo');
    await sync(app, 'a1', 'Arsenal', { who: 'A' });
    await sync(app, 'b2', 'Bardo', { who: 'B' });
    const res = await request(app).get('/api/sheet').set('Authorization', `Bearer ${tokenA}`).expect(200);
    expect(res.body.data).toEqual({ who: 'A' });
  });
});
```

- [ ] **Step 2: Rodar e confirmar a falha**

Run: `npx vitest run server/test/app.test.js`
Expected: FAIL — `GET /api/sheet` retorna 404 (rota inexistente) onde os testes esperam 401/200.

- [ ] **Step 3: Implementar no `server/src/app.js`**

Adicione a rota abaixo **imediatamente antes** do middleware de erro final:

```js
  app.get('/api/sheet', (req, res) => {
    const token = getBearerToken(req);
    if (!token) return res.status(401).json({ error: 'missing token' });
    try {
      const player = db.getActivePlayerByToken(token);
      if (!player) return res.status(401).json({ error: 'invalid token' });
      const character = db.getCharacter(player.characterId);
      if (!character) return res.status(404).json({ error: 'not synced yet' });
      return res.json(character);
    } catch (err) {
      console.error('getSheet failed', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });
```

- [ ] **Step 4: Rodar e confirmar que passa**

Run: `npx vitest run server/test/app.test.js`
Expected: PASS — incluindo os 5 novos de `GET /api/sheet`.

- [ ] **Step 5: Commit**

```bash
git add server/src/app.js server/test/app.test.js
git commit -m "feat(server): token-gated GET /api/sheet returns only owner's sheet"
```

---

## Task 4: `DELETE /api/players/:characterId` (revogar + apagar snapshot)

**Files:**
- Modify: `server/src/app.js`
- Test: `server/test/app.test.js`

- [ ] **Step 1: Escrever os testes que falham**

Append to `server/test/app.test.js`:

```js
describe('DELETE /api/players/:characterId', () => {
  function appWith(makeToken) {
    const db = createDb(':memory:');
    const app = createApp({ db, syncSecret: SECRET, allowedOrigin: '*', makeToken });
    return { app, db };
  }

  it('rejeita sem segredo (401)', async () => {
    const { app } = appWith(() => 'tok-1');
    await request(app).delete('/api/players/a1').expect(401);
  });

  it('revoga o token e apaga o snapshot', async () => {
    const { app } = appWith(() => 'tok-1');
    const token = (await request(app).post('/api/players').set('x-sync-secret', SECRET).send({ characterId: 'a1', name: 'Arsenal' })).body.token;
    await request(app).post('/api/sync').set('x-sync-secret', SECRET).send({ characterId: 'a1', name: 'Arsenal', data: { lvl: 3 } }).expect(200);

    await request(app).delete('/api/players/a1').set('x-sync-secret', SECRET).expect(200).expect((res) => {
      expect(res.body.ok).toBe(true);
    });

    // token morto
    await request(app).get('/api/sheet').set('Authorization', `Bearer ${token}`).expect(401);
  });
});
```

- [ ] **Step 2: Rodar e confirmar a falha**

Run: `npx vitest run server/test/app.test.js`
Expected: FAIL — `DELETE /api/players/a1` retorna 404 (rota inexistente).

- [ ] **Step 3: Implementar no `server/src/app.js`**

Adicione a rota abaixo **imediatamente antes** do middleware de erro final:

```js
  app.delete('/api/players/:characterId', (req, res) => {
    const secret = req.get('x-sync-secret');
    if (!safeCompare(syncSecret, secret)) {
      return res.status(401).json({ error: 'invalid secret' });
    }
    try {
      db.revokePlayer(req.params.characterId);
      db.deleteCharacter(req.params.characterId);
      return res.json({ ok: true });
    } catch (err) {
      console.error('deletePlayer failed', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });
```

- [ ] **Step 4: Rodar e confirmar que passa**

Run: `npx vitest run server/test/app.test.js`
Expected: PASS — incluindo os 2 novos de `DELETE`.

- [ ] **Step 5: Commit**

```bash
git add server/src/app.js server/test/app.test.js
git commit -m "feat(server): DELETE /api/players revokes token and removes snapshot"
```

---

## Task 5: Fechar leitura aberta + viewer por token (`?t=`)

**Files:**
- Modify: `server/src/app.js`
- Modify: `server/test/app.test.js`
- Modify: `server/public/index.html`

- [ ] **Step 1: Trocar os testes da leitura aberta pelo teste de que ela sumiu**

Primeiro, **apague por completo** o bloco da Fase 0 que testava a rota aberta em `server/test/app.test.js`:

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

(Se o texto exato divergir um pouco, remova o `describe('GET /api/characters/:id', ...)` inteiro — os dois testes dentro dele.)

Depois, **adicione** o teste que trava a remoção:

```js
describe('GET /api/characters/:id removido (segurança)', () => {
  it('não existe mais leitura aberta por id -> 404', async () => {
    const db = createDb(':memory:');
    const app = createApp({ db, syncSecret: SECRET, allowedOrigin: '*' });
    await request(app).post('/api/sync').set('x-sync-secret', SECRET).send({ characterId: 'a1', name: 'Arsenal', data: { lvl: 3 } }).expect(200);
    await request(app).get('/api/characters/a1').expect(404);
  });
});
```

- [ ] **Step 2: Rodar e confirmar a falha**

Run: `npx vitest run server/test/app.test.js`
Expected: FAIL — a rota aberta ainda existe e retorna 200 (o teste espera 404).

- [ ] **Step 3: Remover a rota aberta do `server/src/app.js`**

Apague por completo o handler:

```js
  app.get('/api/characters/:id', (req, res) => {
    try {
      const character = db.getCharacter(req.params.id);
      if (!character) return res.status(404).json({ error: 'not found' });
      return res.json(character);
    } catch (err) {
      console.error('getCharacter failed', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });
```

(Leitura agora é só via `GET /api/sheet` autenticado. Express devolve 404 default para `/api/characters/:id`.)

- [ ] **Step 4: Rodar e confirmar que passa**

Run: `npx vitest run server/test/app.test.js`
Expected: PASS — o novo teste passa e os demais continuam verdes.

- [ ] **Step 5: Substituir o viewer por um baseado em token**

Replace the entire contents of `server/public/index.html` with:

```html
<!doctype html>
<html lang="pt-br">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>T20 Ficha Online</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 1rem; background: #1b1b1b; color: #eee; }
    pre { background: #111; padding: 1rem; overflow: auto; border-radius: 6px; }
    .msg { background: #2a2a2a; padding: 1rem; border-radius: 6px; }
  </style>
</head>
<body>
  <h1>T20 Ficha Online</h1>
  <div id="status" class="msg">Carregando…</div>
  <pre id="out" hidden></pre>
  <script>
    const STORAGE_KEY = 't20-token';
    const statusEl = document.getElementById('status');
    const out = document.getElementById('out');

    // Captura o token do link mágico (?t=...) e limpa a URL.
    const url = new URL(window.location.href);
    const tokenFromLink = url.searchParams.get('t');
    if (tokenFromLink) {
      localStorage.setItem(STORAGE_KEY, tokenFromLink);
      url.searchParams.delete('t');
      window.history.replaceState({}, '', url.pathname);
    }

    const token = localStorage.getItem(STORAGE_KEY);

    async function load() {
      if (!token) {
        statusEl.textContent = 'Abra o link que o mestre te enviou para ver sua ficha.';
        return;
      }
      try {
        const res = await fetch('/api/sheet', { headers: { Authorization: `Bearer ${token}` } });
        if (res.status === 401) {
          statusEl.textContent = 'Link inválido ou revogado. Peça um novo ao mestre.';
          localStorage.removeItem(STORAGE_KEY);
          return;
        }
        if (res.status === 404) {
          statusEl.textContent = 'Ficha ainda não sincronizada. Tente de novo em instantes.';
          return;
        }
        if (!res.ok) { statusEl.textContent = `Erro ${res.status}.`; return; }
        const json = await res.json();
        statusEl.textContent = `Ficha de ${json.name} (somente leitura).`;
        out.hidden = false;
        out.textContent = JSON.stringify(json.data, null, 2);
      } catch (e) {
        statusEl.textContent = 'Falha de conexão: ' + e.message;
      }
    }
    load();
  </script>
</body>
</html>
```

- [ ] **Step 6: Verificação manual do viewer (smoke local)**

Com o serviço rodando (service "T20Ficha" já no ar, ou `node src/index.js` em `server/`), num PowerShell:

```powershell
$dir = "X:\FoundryVTT\Data\modules\t20-ficha-online\server"
$s = (Get-Content "$dir\.env" | Select-String '^SYNC_SECRET=').ToString().Split('=',2)[1]
# cria token pro personagem demo
$tok = (Invoke-RestMethod -Uri http://127.0.0.1:8731/api/players -Method Post -Headers @{ "x-sync-secret" = $s } -ContentType "application/json" -Body '{"characterId":"demo","name":"Demo"}').token
# sincroniza um snapshot demo
Invoke-RestMethod -Uri http://127.0.0.1:8731/api/sync -Method Post -Headers @{ "x-sync-secret" = $s } -ContentType "application/json" -Body '{"characterId":"demo","name":"Demo","data":{"ok":true}}' | Out-Null
# lê via token
Invoke-RestMethod -Uri http://127.0.0.1:8731/api/sheet -Headers @{ "Authorization" = "Bearer $tok" }
Write-Host "Abra no navegador: http://127.0.0.1:8731/?t=$tok"
```

Expected: o `Invoke-RestMethod` de `/api/sheet` devolve o snapshot `demo`; abrir a URL `?t=...` mostra "Ficha de Demo" + o JSON. Sem token (abrir `http://127.0.0.1:8731/`) mostra a mensagem "Abra o link que o mestre te enviou". (Se o service estiver rodando, reinicie-o pra carregar o novo `index.html`: numa janela Admin `nssm restart T20Ficha`, ou apenas recarregue o navegador já que `index.html` é servido estático.)

- [ ] **Step 7: Commit**

```bash
git add server/src/app.js server/test/app.test.js server/public/index.html
git commit -m "feat(server): close open read, add token-based viewer (?t=)"
```

---

## Critério de conclusão da Fase 1a

- `npx vitest run` (da raiz) → tudo verde (db players + rotas de auth + remoção da leitura aberta).
- `POST /api/players` (segredo) gera token idempotente por personagem; `DELETE` revoga + apaga snapshot.
- `GET /api/sheet` só devolve a ficha do dono do token; sem/again-token inválido → 401.
- `GET /api/characters/:id` aberto não existe mais.
- Viewer `?t=<token>` mostra a ficha (JSON) do dono; sem token, orienta a usar o link.

Pronto para a **Fase 1b** (módulo Foundry): painel de atores (publicar/despublicar), gerar o link `${serviceUrl}/?t=${token}` via `POST /api/players`, revogar via `DELETE`, e sync ao vivo (`updateActor`/`updateItem` + re-sync no `ready`).
```
