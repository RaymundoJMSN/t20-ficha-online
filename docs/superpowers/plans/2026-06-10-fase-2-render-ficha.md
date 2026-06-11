# Fase 2 — Renderizar a Ficha de Verdade — Plano de Implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax. **Task 2 é um SPIKE-gate manual:** não prossiga para o build (Tasks 3+) antes do critério de sucesso da Task 2 passar.

**Goal:** Trocar o viewer de JSON cru pela **ficha de Tormenta 20 renderizada de verdade** (somente leitura), capturando o HTML que o Foundry gera, servindo CSS+assets dele, e com camada CSS mobile.

**Architecture:** O módulo captura o HTML renderizado da sheet (ApplicationV1: `getData()` + `_renderInner()`), tira blocos secretos do GM e neutraliza, e empurra junto do snapshot (`html`). O serviço guarda/serve um campo `html`. O Caddy faz proxy dos assets do Foundry (`/systems`, `/icons`, `/css`, `/fonts`, ...). O viewer monta o wrapper de classes que o CSS do sistema espera, carrega 4 stylesheets, exibe o HTML num `<iframe sandbox="allow-same-origin">` (scripts não rodam → inerte/seguro), e o JS pai cuida só da navegação por abas.

**Tech Stack:** Foundry v13 (ApplicationV1 sheet capture), Node/Express + `node:sqlite`, Caddy. Testes: Vitest (servidor). UI/captura: `node --check` + verificação manual.

**Decisão (Plano A vs B):** **Plano A — capturar HTML renderizado.** Resolve de graça o problema dos valores derivados (atributo final, total de perícia, defesa) que o `toObject()` não tem — `getData()` lê `actor.system` já com derivados e `_renderInner` emite markup com os valores. Plano B (portar `.hbs`) exigiria manter cópia dos templates + helpers do sistema em sincronia pra sempre. Mantemos o `data` (toObject) **junto** do `html` no snapshot (fallback/debug, custo desprezível).

**Pré-requisito de runtime:** o Foundry roda sempre como service em `localhost:30000` e serve `/systems`, `/icons`, `/css`, `/fonts`, `/ui`, `/modules`, `/tokenizer`, `/worlds` como estáticos **sem auth** (verificado: 200). Com Foundry parado, o texto/valores da ficha ainda renderizam (HTML vem do SQLite); só as imagens quebram. Fase 3 (cache offline) cobre isso depois.

---

## Estrutura de arquivos

```
C:/Caddy/Caddyfile                 # MODIFICAR: bloco t20 -> proxy de assets pro Foundry
server/
├── public/
│   ├── spike.html                 # CRIAR (Task 2, descartável após o gate): cola-e-renderiza
│   ├── index.html                 # MODIFICAR (Task 5): viewer renderiza a ficha (iframe)
│   └── sheet-mobile.css           # CRIAR (Task 6): camada CSS mobile do viewer
├── src/
│   ├── db.js                      # MODIFICAR (Task 3): coluna html + migração
│   └── app.js                     # MODIFICAR (Task 3): /api/sync aceita html, /api/sheet devolve html
└── test/
    ├── db.test.js                 # MODIFICAR (Task 3): html round-trip
    └── app.test.js                # MODIFICAR (Task 3): html via sync/sheet
scripts/
├── sync.js                        # MODIFICAR (Task 4): captureActorSheetHTML + buildSnapshot async
└── publish.js                     # MODIFICAR (Task 4): caller await buildSnapshot
```

---

## Task 1: Caddy — proxy dos assets do Foundry

**Files:**
- Modify: `C:/Caddy/Caddyfile` (bloco `t20.raynathus.com.br`)

(Sem teste automatizado. O bloco atual é `t20.raynathus.com.br { encode gzip \n reverse_proxy localhost:8731 }`.)

- [ ] **Step 1: Backup do Caddyfile**

Run (PowerShell): `Copy-Item "C:\Caddy\Caddyfile" "C:\Caddy\Caddyfile.bak-fase2" -Force`
Expected: backup criado.

- [ ] **Step 2: Substituir o bloco `t20.raynathus.com.br` por:**

```caddy
# ===== T20 Ficha Online (t20.raynathus.com.br) =====
t20.raynathus.com.br {
	encode gzip zstd

	# Assets do Foundry referenciados pelas fichas capturadas -> proxy pro Foundry.
	@foundry_assets path /systems/* /modules/* /worlds/* /tokenizer/* /icons/* /css/* /fonts/* /ui/* /sounds/* /scripts/*
	handle @foundry_assets {
		header Cache-Control "public, max-age=2592000"
		reverse_proxy 127.0.0.1:30000 {
			header_up Host {host}
			header_up X-Forwarded-For {remote_host}
			header_up X-Forwarded-Proto {scheme}
		}
	}

	# Resto (/, /api/*, páginas do viewer) -> serviço Node.
	handle {
		reverse_proxy 127.0.0.1:8731
	}
}
```

- [ ] **Step 3: Validar e recarregar**

Run (PowerShell):
```powershell
& "C:\Caddy\caddy.exe" validate --config "C:\Caddy\Caddyfile"
& "C:\Caddy\caddy.exe" reload --config "C:\Caddy\Caddyfile"
```
Expected: `Valid configuration`; reload sem erro.

- [ ] **Step 4: Smoke test dos assets (via domínio público)**

Run (PowerShell):
```powershell
"system css", "/systems/tormenta20/tormenta20.css" | Out-Null
foreach ($p in @("/systems/tormenta20/tormenta20.css","/css/style.css","/css/foundry2.css","/fonts/fontawesome/css/all.min.css","/icons/svg/upgrade.svg")) {
  $code = (Invoke-WebRequest -Uri "https://t20.raynathus.com.br$p" -Method Head -UseBasicParsing).StatusCode
  Write-Host "$code  $p"
}
# E confirmar que /api ainda vai pro Node:
(Invoke-WebRequest -Uri "https://t20.raynathus.com.br/api/sheet" -UseBasicParsing -SkipHttpErrorCheck).StatusCode  # espera 401
```
Expected: cada asset → `200`; `/api/sheet` sem token → `401` (ainda roteia pro Node). Se algum asset não der 200, confirmar que o Foundry está rodando (`localhost:30000`).

- [ ] **Step 5: Commit (doc do snippet no repo)**

Atualize também o snippet versionado: substitua o conteúdo de `server/deploy/Caddyfile.snippet` pelo bloco do Step 2.
```bash
git add server/deploy/Caddyfile.snippet
git commit -m "docs(deploy): caddy proxies foundry asset prefixes for rendered sheets"
```

---

## Task 2: SPIKE — validar fidelidade CSS numa ficha real (GATE)

**Files:**
- Create: `server/public/spike.html` (descartável — apagar após o gate)

**Objetivo:** provar que [4 stylesheets + wrapper + assets proxy] renderiza uma ficha real de forma aceitável, ANTES de construir o pipeline. Se falhar, parar e reconsiderar (Plano B).

- [ ] **Step 1: Criar `server/public/spike.html`**

```html
<!doctype html>
<html lang="pt-br">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <base href="https://t20.raynathus.com.br/" />
  <title>Spike — Ficha T20</title>
  <link rel="stylesheet" href="/css/foundry2.css" />
  <link rel="stylesheet" href="/fonts/fontawesome/css/all.min.css" />
  <link rel="stylesheet" href="/systems/tormenta20/tormenta20.css" />
  <style>
    body { margin: 0; }
    #ctl { padding: 8px; background:#222; color:#eee; font-family: system-ui; }
    #ctl textarea { width: 100%; height: 90px; }
    .application.tormenta20.sheet.actor { width: 900px; max-width: 100%; margin: 0 auto; }
    /* somente leitura: bloqueia interação nos controles, mantém abas clicáveis */
    .window-content input, .window-content select, .window-content textarea, .window-content button { pointer-events: none; }
  </style>
</head>
<body>
  <div id="ctl">
    <p>Cole o HTML capturado e clique Renderizar. Tipo:
      <select id="type">
        <option>character</option><option>npc</option><option>simple</option>
        <option>bases</option><option>hazard</option>
      </select>
      <button id="go">Renderizar</button>
    </p>
    <textarea id="src" placeholder="HTML capturado aqui…"></textarea>
  </div>
  <div id="mount"></div>
  <script>
    document.getElementById('go').addEventListener('click', () => {
      const type = document.getElementById('type').value;
      const html = document.getElementById('src').value;
      document.getElementById('mount').innerHTML =
        `<div class="application tormenta20 sheet actor ${type}"><section class="window-content">${html}</section></div>`;
      // ativar navegação de abas (mesma lógica do viewer final)
      const root = document.querySelector('#mount .window-content');
      for (const nav of root.querySelectorAll('.tabs')) {
        nav.addEventListener('click', (ev) => {
          const item = ev.target.closest('[data-tab]'); if (!item) return;
          const name = item.dataset.tab;
          nav.querySelectorAll('[data-tab]').forEach(i => i.classList.toggle('active', i.dataset.tab === name));
          root.querySelectorAll('.tab[data-tab]').forEach(p => p.classList.toggle('active', p.dataset.tab === name));
        });
      }
    });
  </script>
</body>
</html>
```

- [ ] **Step 2: Capturar uma ficha real (GM, console do Foundry)**

No console do Foundry (F12), cole e rode (troque o nome do personagem):

```javascript
async function captureActorSheetHTML(actor) {
  const SheetClass = actor.sheet?.constructor ?? actor._getSheetClass();
  const sheet = new SheetClass(actor, { editable: false });
  try {
    const data = await sheet.getData();
    const $inner = await sheet._renderInner(data);
    $inner.find('.secret').remove();
    $inner.find('*').each(function () {
      for (const a of [...this.attributes]) if (a.name.startsWith('on')) this.removeAttribute(a.name);
    });
    $inner.find('a').removeAttr('href');
    return $inner[0].outerHTML;
  } finally { await sheet.close({ force: true }).catch(() => {}); }
}
copy(await captureActorSheetHTML(game.actors.getName('Behrtio')));
console.log('HTML copiado para o clipboard');
```

- [ ] **Step 3: Renderizar e avaliar (desktop + celular)**

Reinicie o serviço pra servir o spike.html novo (Admin: `nssm restart T20Ficha`) ou apenas recarregue (é estático). Abra `https://t20.raynathus.com.br/spike.html`, escolha o tipo (`character`), cole o HTML, Renderizar. Repita no celular.

**Critério de sucesso (GATE — todos precisam passar):**
1. **Valores derivados corretos:** atributos finais, totais de perícia e defesa batem com a ficha no Foundry.
2. **Reconhecível como a ficha do T20:** cores, fontes, layout, ícones FontAwesome (não quadrados).
3. **Imagens carregam:** retrato e ícones de itens (proxy de assets ok).
4. **Todas as abas acessíveis:** clicar nas abas alterna o conteúdo.

Se passar → seguir para Task 3. Se a estilização não ficar aceitável mesmo com o wrapper certo → PARAR e reconsiderar Plano B antes de gastar esforço de build.

- [ ] **Step 4: Remover o spike e commitar a remoção (após o gate passar)**

```bash
git rm server/public/spike.html 2>/dev/null; rm -f server/public/spike.html
git add -A && git commit -m "chore: remove phase-2 spike after fidelity gate passed" --allow-empty
```
(Se preferir manter o spike.html como ferramenta de debug, pule este step.)

---

## Task 3: Servidor — coluna `html` (migração + endpoints)

**Files:**
- Modify: `server/src/db.js`
- Modify: `server/src/app.js`
- Test: `server/test/db.test.js`, `server/test/app.test.js`

- [ ] **Step 1: Atualizar os testes do db (falham)**

Em `server/test/db.test.js`, no teste existente "insere e lê um personagem", troque o objeto esperado para incluir `html`:

```js
  it('insere e lê um personagem', () => {
    db.upsertCharacter({ id: 'a1', name: 'Arsenal', data: { lvl: 3 }, html: '<form>x</form>', updatedAt: 1000 });
    expect(db.getCharacter('a1')).toEqual({
      id: 'a1', name: 'Arsenal', data: { lvl: 3 }, html: '<form>x</form>', updatedAt: 1000,
    });
  });
```

E adicione um teste para `html` ausente (null):

```js
  it('html é null quando não enviado', () => {
    db.upsertCharacter({ id: 'a2', name: 'Bardo', data: {}, updatedAt: 1 });
    expect(db.getCharacter('a2').html).toBeNull();
  });
```

(O teste de upsert/overwrite existente também passa `data` sem `html`; ajuste seu objeto esperado para incluir `html: null` se ele usa `toEqual` no objeto inteiro.)

- [ ] **Step 2: Rodar e confirmar a falha**

Run (raiz): `npx vitest run server/test/db.test.js`
Expected: FAIL — `getCharacter` ainda não devolve `html`.

- [ ] **Step 3: Implementar a coluna `html` em `server/src/db.js`**

No `CREATE TABLE IF NOT EXISTS characters`, adicione a coluna `html TEXT` (depois de `data TEXT NOT NULL,`):
```sql
      data TEXT NOT NULL,
      html TEXT,
      updated_at INTEGER NOT NULL
```

Logo após o `sqlite.exec(\`CREATE TABLE ...\`)`, adicione a migração idempotente (cobre bancos antigos sem a coluna):
```js
  try { sqlite.exec('ALTER TABLE characters ADD COLUMN html TEXT'); } catch { /* coluna já existe */ }
```

Troque `upsertStmt` e `getStmt` para incluir `html`:
```js
  const upsertStmt = sqlite.prepare(`
    INSERT INTO characters (id, name, data, html, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      data = excluded.data,
      html = excluded.html,
      updated_at = excluded.updated_at;
  `);
  const getStmt = sqlite.prepare(
    `SELECT id, name, data, html, updated_at FROM characters WHERE id = ?`
  );
```

Atualize `upsertCharacter` e `getCharacter` no objeto retornado:
```js
    upsertCharacter({ id, name, data, html = null, updatedAt }) {
      upsertStmt.run(id, name, JSON.stringify(data), html, updatedAt);
    },
    getCharacter(id) {
      const row = getStmt.get(id);
      if (!row) return null;
      return {
        id: row.id,
        name: row.name,
        data: JSON.parse(row.data),
        html: row.html ?? null,
        updatedAt: row.updated_at,
      };
    },
```

- [ ] **Step 4: Rodar db tests (passam)**

Run: `npx vitest run server/test/db.test.js`
Expected: PASS.

- [ ] **Step 5: Atualizar `app.js` para aceitar/servir `html`**

Em `POST /api/sync`, troque a desestruturação e a chamada do upsert para incluir `html` (opcional — não entra na validação):
```js
    const { characterId, name, data, html } = req.body ?? {};
    if (!characterId || !name || data === undefined) {
      return res.status(400).json({ error: 'missing fields' });
    }
    try {
      db.upsertCharacter({ id: characterId, name, data, html: html ?? null, updatedAt: Date.now() });
      return res.json({ ok: true });
    } catch (err) {
```

(`GET /api/sheet` já devolve `db.getCharacter(...)` inteiro, então `html` passa a sair automaticamente. Aumente o limite do JSON se uma ficha passar de 5mb: em `app.js`, `express.json({ limit: '10mb' })`.)

- [ ] **Step 6: Teste do app para `html` via sync→sheet**

Append em `server/test/app.test.js` (no describe de GET /api/sheet, ou um novo):
```js
describe('html no fluxo sync->sheet', () => {
  function appWith(makeToken) {
    const db = createDb(':memory:');
    const app = createApp({ db, syncSecret: SECRET, allowedOrigin: '*', makeToken });
    return { app, db };
  }
  it('sync com html -> /api/sheet devolve o html', async () => {
    const { app } = appWith(() => 'tok-1');
    const token = (await request(app).post('/api/players').set('x-sync-secret', SECRET).send({ characterId: 'a1', name: 'Arsenal' })).body.token;
    await request(app).post('/api/sync').set('x-sync-secret', SECRET)
      .send({ characterId: 'a1', name: 'Arsenal', data: { lvl: 3 }, html: '<form>oi</form>' }).expect(200);
    const res = await request(app).get('/api/sheet').set('Authorization', `Bearer ${token}`).expect(200);
    expect(res.body.html).toBe('<form>oi</form>');
  });
});
```

- [ ] **Step 7: Rodar tudo e commitar**

Run (raiz): `npx vitest run`
Expected: PASS (todos verdes).
```bash
git add server/src/db.js server/src/app.js server/test/db.test.js server/test/app.test.js
git commit -m "feat(server): store and serve rendered sheet html column"
```

---

## Task 4: Módulo — capturar HTML + empurrar no snapshot

**Files:**
- Modify: `scripts/sync.js`
- Modify: `scripts/publish.js`

(`node --check` + manual; `sync.js` é importado pelos testes via `buildSnapshot` — ver nota.)

**Nota:** `scripts/test/sync.test.js` (Fase 0) testa `buildSnapshot`. A captura usa globais do Foundry (`actor.sheet`, `_renderInner`), que não existem no Node. Para os testes continuarem válidos, `buildSnapshot` recebe a função de captura **injetada** (default = a real), e os testes passam uma fake. Isso mantém `buildSnapshot` testável.

- [ ] **Step 1: Atualizar o teste de `buildSnapshot` (falha)**

Em `scripts/test/sync.test.js`, substitua o teste de `buildSnapshot` por (agora async, com captura injetada):

```js
describe('buildSnapshot', () => {
  it('extrai id, name, data e html (captura injetada)', async () => {
    const actor = { id: 'a1', name: 'Arsenal', toObject: () => ({ type: 'character', system: { lvl: 3 } }) };
    const captureFn = async () => '<form>html</form>';
    expect(await buildSnapshot(actor, captureFn)).toEqual({
      characterId: 'a1',
      name: 'Arsenal',
      data: { type: 'character', system: { lvl: 3 } },
      html: '<form>html</form>',
    });
  });

  it('html fica null se a captura falhar', async () => {
    const actor = { id: 'a1', name: 'Arsenal', toObject: () => ({}) };
    const captureFn = async () => null;
    expect((await buildSnapshot(actor, captureFn)).html).toBeNull();
  });
});
```

- [ ] **Step 2: Rodar e confirmar a falha**

Run: `npx vitest run scripts/test/sync.test.js`
Expected: FAIL — `buildSnapshot` ainda é síncrono / sem `html`.

- [ ] **Step 3: Implementar em `scripts/sync.js`**

Adicione a função de captura e torne `buildSnapshot` async com captura injetável. `buildSnapshot` e `pushSnapshot` existentes ficam; só `buildSnapshot` muda de assinatura:

```js
/**
 * Captura o HTML renderizado da sheet do ator (ApplicationV1) sem abrir janela.
 * Tira blocos secretos do GM e neutraliza handlers/links. Foundry v13 + tormenta20.
 * @returns {Promise<string|null>}
 */
export async function captureActorSheetHTML(actor) {
  try {
    // Reusa a sheet real do ator — NÃO cria nova instância nem dá close (isso quebrava a
    // ficha aberta no Foundry). _renderInner devolve um fragmento solto, não toca na janela.
    const sheet = actor.sheet;
    if (!sheet) return null;
    const data = await sheet.getData();
    const $inner = await sheet._renderInner(data);
      // Injeta descrições dos itens (o Foundry as carrega sob demanda via JS; não vêm no HTML estático).
      $inner.find('[data-item-id]').each(function () {
        try {
          const item = actor.items.get(this.getAttribute('data-item-id'));
          let raw = item?.system?.description?.value;
          if (!raw || this.querySelector(':scope > .item-summary')) return;
          raw = raw.replace(/@UUID\[[^\]]+\]\{([^}]+)\}/g, '$1').replace(/@UUID\[[^\]]+\]/g, '');
          const div = document.createElement('div');
          div.className = 'item-summary';
          div.innerHTML = raw;
          this.classList.add('expanded');
          this.appendChild(div);
        } catch (e) { console.warn('t20-ficha-online | descrição de item falhou', e); }
      });
      $inner.find('script').remove();
      $inner.find('.secret').remove();
      $inner.find('*').each(function () {
        for (const a of [...this.attributes]) if (a.name.startsWith('on')) this.removeAttribute(a.name);
      });
      $inner.find('a').removeAttr('href');
      return $inner[0].outerHTML;
  } catch (err) {
    console.error('t20-ficha-online | captureActorSheetHTML falhou', err);
    return null;
  }
}

export async function buildSnapshot(actor, captureFn = captureActorSheetHTML) {
  return {
    characterId: actor.id,
    name: actor.name,
    data: actor.toObject(),
    html: await captureFn(actor),
  };
}
```

(Mantenha `pushSnapshot` como está.)

- [ ] **Step 4: Atualizar o caller em `scripts/publish.js`**

Em `syncActor`, troque:
```js
  await pushSnapshot(buildSnapshot(actor), cfg);
```
por:
```js
  await pushSnapshot(await buildSnapshot(actor), cfg);
```

- [ ] **Step 5: Rodar testes + checar sintaxe**

Run (raiz):
```bash
npx vitest run
node --check scripts/sync.js
node --check scripts/publish.js
```
Expected: vitest PASS (sync.test atualizado verde); `node --check` sem saída.

- [ ] **Step 6: Commit**

```bash
git add scripts/sync.js scripts/publish.js scripts/test/sync.test.js
git commit -m "feat(module): capture rendered sheet html (secrets stripped) into snapshot"
```

---

## Task 5: Viewer — renderizar a ficha (iframe + wrapper + abas)

**Files:**
- Modify: `server/public/index.html`

(Reusa o wrapper + 4 CSS provados no spike. `node`-livre; teste manual.)

- [ ] **Step 1: Substituir o conteúdo de `server/public/index.html` por:**

```html
<!doctype html>
<html lang="pt-br">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>T20 Ficha Online</title>
  <style>
    html, body { margin: 0; height: 100%; background: #1b1b1b; }
    #status { font-family: system-ui, sans-serif; color: #eee; padding: 1rem; }
    #frame { width: 100%; height: 100vh; border: 0; display: none; background: #fff; }
    pre { font-family: ui-monospace, monospace; color: #ccc; padding: 1rem; overflow: auto; }
  </style>
</head>
<body>
  <div id="status">Carregando…</div>
  <iframe id="frame" sandbox="allow-same-origin" title="Ficha"></iframe>
  <pre id="raw" hidden></pre>
  <script>
    const STORAGE_KEY = 't20-token';
    const ORIGIN = location.origin;
    const statusEl = document.getElementById('status');
    const frame = document.getElementById('frame');
    const raw = document.getElementById('raw');

    const url = new URL(location.href);
    const tokenFromLink = url.searchParams.get('t');
    if (tokenFromLink) {
      localStorage.setItem(STORAGE_KEY, tokenFromLink);
      url.searchParams.delete('t');
      history.replaceState({}, '', url.pathname);
    }
    const token = localStorage.getItem(STORAGE_KEY);

    const SHEET_CSS = [
      '/css/foundry2.css',
      '/fonts/fontawesome/css/all.min.css',
      '/systems/tormenta20/tormenta20.css',
      '/sheet-mobile.css',
    ];

    function buildDoc(type, html) {
      const links = SHEET_CSS.map((h) => `<link rel="stylesheet" href="${ORIGIN}${h}">`).join('');
      // wrapper usa `app` (sheet é ApplicationV1) — NÃO `application` (v2), senão o tema v2
      // sobrepõe o fundo `.app{background:url(assets/side-bar.png)}` do sistema.
      const css = `body{margin:0}`
        + `.app.tormenta20.sheet.actor{width:900px;max-width:100%;margin:0 auto}`
        + `.app.tormenta20.sheet.actor .window-content{background-image:url(${ORIGIN}/ui/parchment.jpg)}`
        + `.window-content input,.window-content select,.window-content textarea,.window-content button{pointer-events:none}`
        + `.window-content .item .item-summary{display:block !important}`
        + `.window-content .item-control.item-create,.window-content .item-control.item-delete,`
        + `.window-content .item-control.item-edit,.window-content .item-dialog,.window-content .skill-create,`
        + `.window-content .skill-delete,.window-content .add-raca,.window-content .add-classe,`
        + `.window-content .editor-edit,.window-content .config-button,`
        + `.window-content .effect-control[data-action="create"],.window-content .effect-control[data-action="delete"],`
        + `.window-content .effect-control[data-action="edit"]{display:none !important}`;
      return `<!doctype html><html lang="pt-br"><head><meta charset="utf-8">`
        + `<meta name="viewport" content="width=device-width, initial-scale=1">`
        + `<base href="${ORIGIN}/">${links}<style>${css}</style>`
        + `</head><body><div class="app tormenta20 sheet actor ${type}">`
        + `<section class="window-content">${html}</section></div></body></html>`;
    }

    function wireTabs() {
      const doc = frame.contentDocument;
      if (!doc) return;
      const root = doc.querySelector('.window-content');
      if (!root) return;
      for (const nav of root.querySelectorAll('.tabs')) {
        nav.addEventListener('click', (ev) => {
          const item = ev.target.closest('[data-tab]');
          if (!item) return;
          const name = item.dataset.tab;
          nav.querySelectorAll('[data-tab]').forEach((i) => i.classList.toggle('active', i.dataset.tab === name));
          root.querySelectorAll('.tab[data-tab]').forEach((p) => p.classList.toggle('active', p.dataset.tab === name));
        });
      }
    }

    async function load() {
      if (!token) { statusEl.textContent = 'Abra o link que o mestre te enviou para ver sua ficha.'; return; }
      try {
        const res = await fetch('/api/sheet', { headers: { Authorization: `Bearer ${token}` } });
        if (res.status === 401) { statusEl.textContent = 'Link inválido ou revogado. Peça um novo ao mestre.'; localStorage.removeItem(STORAGE_KEY); return; }
        if (res.status === 404) { statusEl.textContent = 'Ficha ainda não sincronizada. Tente de novo em instantes.'; return; }
        if (!res.ok) { statusEl.textContent = `Erro ${res.status}.`; return; }
        const json = await res.json();
        if (json.html) {
          const type = (json.data && json.data.type) || 'character';
          frame.addEventListener('load', wireTabs, { once: true });
          frame.srcdoc = buildDoc(type, json.html);
          statusEl.style.display = 'none';
          frame.style.display = 'block';
        } else {
          // snapshot antigo sem html: cai pro JSON cru
          statusEl.textContent = `Ficha de ${json.name} (JSON — re-sincronize no Foundry para a ficha renderizada).`;
          raw.hidden = false;
          raw.textContent = JSON.stringify(json.data, null, 2);
        }
      } catch (e) {
        statusEl.textContent = 'Falha de conexão: ' + e.message;
      }
    }
    load();
  </script>
</body>
</html>
```

- [ ] **Step 2: Verificação manual**

Reinicie o serviço (Admin: `nssm restart T20Ficha`) ou recarregue (index.html é estático). No Foundry, re-sincronize o Behrtio (edite algo, ou painel → despublica/publica) para gerar o snapshot com `html`. Abra o link `?t=...`.
Expected: a ficha renderizada aparece (não JSON), com abas clicáveis, imagens, e somente leitura. Se um link antigo abrir, ele cai no JSON com aviso até re-sincronizar.

- [ ] **Step 3: Commit**

```bash
git add server/public/index.html
git commit -m "feat(viewer): render real sheet html in sandboxed iframe with tab nav"
```

---

## Task 6: Camada CSS mobile do viewer

**Files:**
- Create: `server/public/sheet-mobile.css`

(O viewer já referencia `/sheet-mobile.css` por último no `buildDoc`. Este arquivo sobrescreve o layout desktop pra caber no celular. Ajustar valores após ver no aparelho.)

- [ ] **Step 1: Criar `server/public/sheet-mobile.css`**

```css
/* Camada mobile do T20 Ficha Online — carregada por último, sobrescreve o CSS do sistema.
   Somente leitura: foco em legibilidade e reflow, não em ergonomia de edição. */
@media (max-width: 768px) {
  .app.tormenta20.sheet.actor {
    width: 100% !important;
    max-width: 100% !important;
  }
  /* empilha linhas que no desktop são flex horizontais */
  .window-content .flexrow {
    flex-direction: column !important;
  }
  /* barra de abas rolável horizontalmente em vez de quebrar */
  .window-content .tabs,
  .window-content nav.sheet-tabs {
    flex-wrap: nowrap;
    overflow-x: auto;
  }
  /* alvos de toque maiores nas abas */
  .window-content .tabs [data-tab],
  .window-content nav.sheet-tabs [data-tab] {
    padding: 6px 10px;
    white-space: nowrap;
  }
  /* evita estouro horizontal de grids/imagens */
  .window-content img { max-width: 100%; height: auto; }
}
```

- [ ] **Step 2: Verificação manual no celular**

Recarregue o viewer no celular. Ajuste seletores/valores conforme o que quebrar (o CSS do sistema pode usar nomes específicos — inspecione e refine). 
Expected: ficha legível e em coluna única no celular; abas rolam; sem estouro horizontal.

- [ ] **Step 3: Commit**

```bash
git add server/public/sheet-mobile.css
git commit -m "feat(viewer): mobile css layer for the rendered sheet"
```

---

## Task 7: Verificação ponta-a-ponta

**Files:** nenhum.

- [ ] Confirme contra **≥3 atores publicados** (um character, um NPC, e um character bem cheio de itens):
  - Valores derivados batem com o Foundry (atributos finais, perícias, defesa).
  - Todas as abas acessíveis.
  - Imagens (retrato, ícones de item) carregam.
  - **Nenhum bloco secreto do GM** aparece para o token do jogador.
  - Ficha 100% inerte (não dá pra editar; campos não respondem a clique/digitação).
  - Renderiza aceitável no desktop **e** no celular.
- [ ] **Degradação graciosa:** um snapshot antigo (sem `html`) ainda serve o JSON com aviso. Re-sincronizar gera o HTML.
- [ ] `npx vitest run` (raiz) → verde.

---

## Critério de conclusão da Fase 2

- O viewer mostra a **ficha renderizada de verdade** (somente leitura), com valores derivados corretos, abas, imagens — desktop e mobile.
- Sem vazamento de conteúdo secreto do GM.
- Servidor guarda/serve `html`; módulo captura e empurra; Caddy serve os assets.
- Degrada para JSON em snapshots antigos.

Pronto para a **Fase 3** (PWA instalável + service worker: cache offline das fichas e dos assets/CSS → funciona com PC/Foundry desligado; + SSE para atualização ao vivo na tela).
```
