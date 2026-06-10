# Fase 1b — Painel + Link no Foundry (módulo) — Plano de Implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dar ao GM, dentro do Foundry, um painel para publicar/despublicar atores, gerar/copiar o link mágico de cada jogador e revogar — e sincronizar as fichas publicadas ao vivo (sem console).

**Architecture:** Um cliente HTTP puro (`api-client.js`) consome os endpoints da Fase 1a (`POST /api/players`, `DELETE /api/players/:id`). Uma camada de orquestração (`publish.js`) liga publicar/despublicar a flags no ator + sync. Um painel ApplicationV2 (`panel.js` + `templates/panel.hbs`) lista os personagens com toggle/copiar/revogar. `main.js` registra settings, o menu do painel, os hooks de sync ao vivo e re-sincroniza tudo no `ready`.

**Tech Stack:** Foundry VTT v13 ESM (ApplicationV2 + HandlebarsApplicationMixin), `node:fetch`. Testes: Vitest (só o `api-client.js` puro), rodados da raiz (`npx vitest run`). UI do Foundry: verificação manual.

**Contexto (Fase 1a, já na master):** o servidor expõe `POST /api/players {characterId,name}` (header `x-sync-secret`) → `{characterId,name,token}` (idempotente por personagem; atualiza nome em re-publish); `DELETE /api/players/:characterId` (header `x-sync-secret`) → `{ok:true}` (revoga token + apaga snapshot); `GET /api/sheet` (Bearer token) → ficha do dono; link mágico = `${serviceUrl}/?t=${token}`. O módulo (Fase 0) já tem `scripts/sync.js` (`buildSnapshot`, `pushSnapshot`) e `scripts/main.js` (settings `serviceUrl`/`syncSecret`/`testActorId`, `ready` auto-sync do ator de teste, `api.syncActor`).

**Mudança vs Fase 0:** a setting `testActorId` e o auto-sync do ator de teste **saem**; quem é sincronizado agora são os atores com a flag `published`. A renderização da ficha continua JSON (HTML é Fase 2) — esta fase empurra o snapshot via `pushSnapshot` (JSON), igual hoje.

**Escopo Fase 1b (NÃO entra):** captura/render de HTML da ficha (Fase 2), PWA/offline/SSE (Fase 3), token-por-dispositivo/tema (Fase 4).

**Padrões v13 confirmados (referência ao escrever):**
- ApplicationV2: `const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;`. `static DEFAULT_OPTIONS` (com `actions: { nome: this.#handler }`), `static PARTS = { body: { template: 'modules/.../x.hbs' } }`, `async _prepareContext(options)`, handlers `static async #h(event, target)` com `this` = instância. Abrir: `new App().render(true)`.
- Templates: `foundry.applications.handlebars.loadTemplates([path])` no `init`.
- Flags: `await actor.setFlag(scope,key,val)`, `actor.getFlag(scope,key)`, `await actor.unsetFlag(scope,key)`.
- Hooks de mudança: `updateActor(actor,changes,opts,userId)`, `createItem/updateItem/deleteItem(item,...)` (ator = `item.parent` quando `documentName==='Actor'`), `create/update/deleteActiveEffect(effect,...)`.
- Clipboard: `await game.clipboard.copyPlainText(text)`.
- PCs: `game.actors.filter(a => a.type === 'character')`.
- Menu de settings (botão GM): `game.settings.registerMenu(scope, key, { ..., type: PanelApp, restricted: true })`.

---

## Estrutura de arquivos

```
scripts/
├── api-client.js        # CRIAR: createPlayer, revokePlayer, buildMagicLink (puro, testável)
├── test/
│   └── api-client.test.js  # CRIAR: testes do api-client
├── publish.js           # CRIAR: syncActor, publishActor, unpublishActor, syncIfPublished, isPublished (orquestração; usa Foundry no runtime)
├── panel.js             # CRIAR: PanelApp (ApplicationV2) com toggle/copiar/revogar
├── sync.js              # (Fase 0, sem mudança) buildSnapshot, pushSnapshot
└── main.js              # SUBSTITUIR: settings + registerMenu + loadTemplates + hooks de sync + ready re-sync + api
templates/
└── panel.hbs            # CRIAR: template do painel
```

Responsabilidades: `api-client.js` = só HTTP puro (testável, sem globais Foundry). `publish.js` = orquestra flags + sync + api-client. `panel.js` = só a UI do painel. `main.js` = só a fiação (settings, hooks, menu, api). Separação evita arquivo gigante e mantém `main.js` focado.

---

## Task 1: `api-client.js` (cliente dos endpoints de player) — TDD

**Files:**
- Create: `scripts/api-client.js`
- Test: `scripts/test/api-client.test.js`

- [ ] **Step 1: Escrever os testes que falham**

Create `scripts/test/api-client.test.js`:

```js
import { describe, it, expect, vi } from 'vitest';
import { createPlayer, revokePlayer, buildMagicLink } from '../api-client.js';

describe('createPlayer', () => {
  it('faz POST /api/players com segredo e corpo, e retorna o json', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ characterId: 'a1', name: 'Arsenal', token: 'tok' }) });
    const out = await createPlayer('a1', 'Arsenal', { serviceUrl: 'https://x/', secret: 's3', fetchImpl });
    expect(out).toEqual({ characterId: 'a1', name: 'Arsenal', token: 'tok' });
    const [url, opts] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://x/api/players');
    expect(opts.method).toBe('POST');
    expect(opts.headers['x-sync-secret']).toBe('s3');
    expect(opts.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(opts.body)).toEqual({ characterId: 'a1', name: 'Arsenal' });
  });

  it('lança erro quando a resposta não é ok', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
    await expect(createPlayer('a1', 'Arsenal', { serviceUrl: 'https://x', secret: 'bad', fetchImpl })).rejects.toThrow('401');
  });
});

describe('revokePlayer', () => {
  it('faz DELETE /api/players/:id (id encodado) com segredo', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    const out = await revokePlayer('a 1', { serviceUrl: 'https://x', secret: 's3', fetchImpl });
    expect(out).toEqual({ ok: true });
    const [url, opts] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://x/api/players/a%201');
    expect(opts.method).toBe('DELETE');
    expect(opts.headers['x-sync-secret']).toBe('s3');
  });

  it('lança erro quando a resposta não é ok', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    await expect(revokePlayer('a1', { serviceUrl: 'https://x', secret: 's3', fetchImpl })).rejects.toThrow('500');
  });
});

describe('buildMagicLink', () => {
  it('monta o link e tira a barra final do serviceUrl', () => {
    expect(buildMagicLink('https://t20.x/', 'TKN')).toBe('https://t20.x/?t=TKN');
    expect(buildMagicLink('https://t20.x', 'TKN')).toBe('https://t20.x/?t=TKN');
  });
});
```

- [ ] **Step 2: Rodar e confirmar a falha**

Run (da raiz): `npx vitest run scripts/test/api-client.test.js`
Expected: FAIL — `Cannot find module '../api-client.js'`.

- [ ] **Step 3: Implementar `scripts/api-client.js`**

```js
function base(serviceUrl) {
  return serviceUrl.replace(/\/$/, '');
}

export async function createPlayer(characterId, name, { serviceUrl, secret, fetchImpl = fetch }) {
  const res = await fetchImpl(`${base(serviceUrl)}/api/players`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-sync-secret': secret },
    body: JSON.stringify({ characterId, name }),
  });
  if (!res.ok) throw new Error(`createPlayer falhou: ${res.status}`);
  return res.json();
}

export async function revokePlayer(characterId, { serviceUrl, secret, fetchImpl = fetch }) {
  const res = await fetchImpl(`${base(serviceUrl)}/api/players/${encodeURIComponent(characterId)}`, {
    method: 'DELETE',
    headers: { 'x-sync-secret': secret },
  });
  if (!res.ok) throw new Error(`revokePlayer falhou: ${res.status}`);
  return res.json();
}

export function buildMagicLink(serviceUrl, token) {
  return `${base(serviceUrl)}/?t=${token}`;
}
```

- [ ] **Step 4: Rodar e confirmar que passa**

Run: `npx vitest run scripts/test/api-client.test.js`
Expected: PASS — 5 testes verdes.

- [ ] **Step 5: Commit**

```bash
git add scripts/api-client.js scripts/test/api-client.test.js
git commit -m "feat(module): api-client for player token endpoints"
```

---

## Task 2: `publish.js` (orquestração publicar/despublicar/sync)

**Files:**
- Create: `scripts/publish.js`

(Usa globais do Foundry em tempo de execução — não é importado por testes. Validação: `node --check` para sintaxe + verificação manual na Task 5.)

- [ ] **Step 1: Criar `scripts/publish.js`**

```js
import { buildSnapshot, pushSnapshot } from './sync.js';
import { createPlayer, revokePlayer, buildMagicLink } from './api-client.js';

const MODULE_ID = 't20-ficha-online';

function readSettings() {
  return {
    serviceUrl: game.settings.get(MODULE_ID, 'serviceUrl'),
    secret: game.settings.get(MODULE_ID, 'syncSecret'),
  };
}

function configured() {
  const { serviceUrl, secret } = readSettings();
  if (!serviceUrl || !secret) {
    ui.notifications?.warn('T20 Ficha Online: configure URL do serviço e segredo nas settings.');
    return null;
  }
  return { serviceUrl, secret };
}

export function isPublished(actor) {
  return !!actor?.getFlag(MODULE_ID, 'published');
}

export async function syncActor(actor) {
  if (!actor) return;
  const cfg = configured();
  if (!cfg) return;
  await pushSnapshot(buildSnapshot(actor), cfg);
  console.log(`${MODULE_ID} | sincronizado`, actor.id);
}

export async function publishActor(actor) {
  const cfg = configured();
  if (!cfg) return null;
  const { token } = await createPlayer(actor.id, actor.name, cfg);
  await actor.setFlag(MODULE_ID, 'published', true);
  await actor.setFlag(MODULE_ID, 'token', token);
  await syncActor(actor);
  ui.notifications?.info(`"${actor.name}" publicado.`);
  return buildMagicLink(cfg.serviceUrl, token);
}

export async function unpublishActor(actor) {
  const cfg = configured();
  if (cfg) {
    try {
      await revokePlayer(actor.id, cfg);
    } catch (err) {
      console.error(`${MODULE_ID} | revoke falhou`, err);
    }
  }
  await actor.unsetFlag(MODULE_ID, 'published');
  await actor.unsetFlag(MODULE_ID, 'token');
  ui.notifications?.info(`"${actor.name}" despublicado (link revogado).`);
}

const debouncers = new Map();
export function syncIfPublished(actor) {
  if (!isPublished(actor)) return;
  if (!debouncers.has(actor.id)) {
    debouncers.set(actor.id, foundry.utils.debounce((a) => { syncActor(a); }, 800));
  }
  debouncers.get(actor.id)(actor);
}
```

- [ ] **Step 2: Checar sintaxe**

Run: `node --check scripts/publish.js`
Expected: sem saída (exit 0). (`node --check` só faz parsing — não executa, então os globais do Foundry não são avaliados.)

- [ ] **Step 3: Commit**

```bash
git add scripts/publish.js
git commit -m "feat(module): publish/unpublish orchestration with debounced live sync"
```

---

## Task 3: `panel.js` + `templates/panel.hbs` (UI do painel)

**Files:**
- Create: `scripts/panel.js`
- Create: `templates/panel.hbs`

- [ ] **Step 1: Criar `templates/panel.hbs`**

```hbs
<div class="t20fo-panel">
  <p class="t20fo-hint">Marque os personagens dos jogadores. Cada um recebe um link próprio (somente leitura).</p>
  <ol class="t20fo-list">
    {{#each actors}}
    <li class="t20fo-row" data-actor-id="{{this.id}}">
      <span class="t20fo-name">{{this.name}}</span>
      <label class="t20fo-pub">
        <input type="checkbox" data-action="toggle" data-actor-id="{{this.id}}" {{#if this.published}}checked{{/if}} />
        Publicado
      </label>
      {{#if this.published}}
      <span class="t20fo-actions">
        <button type="button" data-action="copy" data-link="{{this.link}}"><i class="fas fa-copy"></i> Copiar link</button>
        <button type="button" data-action="revoke" data-actor-id="{{this.id}}"><i class="fas fa-ban"></i> Revogar</button>
      </span>
      {{/if}}
    </li>
    {{else}}
    <li class="t20fo-empty">Nenhum personagem (tipo "character") encontrado.</li>
    {{/each}}
  </ol>
</div>
```

- [ ] **Step 2: Criar `scripts/panel.js`**

```js
import { publishActor, unpublishActor, isPublished } from './publish.js';
import { buildMagicLink } from './api-client.js';

const MODULE_ID = 't20-ficha-online';
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class PanelApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: 't20-ficha-online-panel',
    classes: ['t20-ficha-online'],
    position: { width: 520, height: 'auto' },
    window: { title: 'T20 Ficha Online — Fichas publicadas', icon: 'fas fa-id-card' },
    actions: {
      toggle: this.#onToggle,
      copy: this.#onCopy,
      revoke: this.#onRevoke,
    },
  };

  static PARTS = {
    body: { template: 'modules/t20-ficha-online/templates/panel.hbs' },
  };

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const serviceUrl = game.settings.get(MODULE_ID, 'serviceUrl');
    context.actors = game.actors
      .filter((a) => a.type === 'character')
      .map((a) => {
        const published = !!a.getFlag(MODULE_ID, 'published');
        const token = a.getFlag(MODULE_ID, 'token');
        return {
          id: a.id,
          name: a.name,
          published,
          link: published && token ? buildMagicLink(serviceUrl, token) : '',
        };
      });
    return context;
  }

  /** @this {PanelApp} */
  static async #onToggle(event, target) {
    const actor = game.actors.get(target.dataset.actorId);
    if (!actor) return;
    try {
      if (isPublished(actor)) await unpublishActor(actor);
      else await publishActor(actor);
    } catch (err) {
      console.error(err);
      ui.notifications?.error('T20 Ficha Online: operação falhou (ver console).');
    }
    this.render();
  }

  /** @this {PanelApp} */
  static async #onCopy(event, target) {
    const link = target.dataset.link;
    if (!link) return;
    await game.clipboard.copyPlainText(link);
    ui.notifications?.info('Link copiado para a área de transferência.');
  }

  /** @this {PanelApp} */
  static async #onRevoke(event, target) {
    const actor = game.actors.get(target.dataset.actorId);
    if (!actor) return;
    try {
      await unpublishActor(actor);
    } catch (err) {
      console.error(err);
      ui.notifications?.error('T20 Ficha Online: revogar falhou (ver console).');
    }
    this.render();
  }
}
```

- [ ] **Step 3: Checar sintaxe**

Run: `node --check scripts/panel.js`
Expected: sem saída (exit 0). (Parsing apenas; o `foundry.applications.api` não é avaliado.)

- [ ] **Step 4: Commit**

```bash
git add scripts/panel.js templates/panel.hbs
git commit -m "feat(module): ApplicationV2 panel to publish/copy-link/revoke"
```

---

## Task 4: Reescrever `main.js` (settings, menu, hooks, ready, api)

**Files:**
- Modify: `scripts/main.js`

- [ ] **Step 1: Substituir o conteúdo de `scripts/main.js`**

```js
import { syncActor, syncIfPublished, isPublished } from './publish.js';
import { PanelApp } from './panel.js';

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

  game.settings.registerMenu(MODULE_ID, 'panelMenu', {
    name: 'Fichas publicadas',
    label: 'Gerenciar fichas publicadas',
    hint: 'Publicar/despublicar atores, copiar o link mágico e revogar.',
    icon: 'fas fa-id-card',
    type: PanelApp,
    restricted: true,
  });

  foundry.applications.handlebars.loadTemplates([
    'modules/t20-ficha-online/templates/panel.hbs',
  ]);
});

function actorFromItem(item) {
  const parent = item?.parent;
  return parent?.documentName === 'Actor' ? parent : null;
}

function actorFromEffect(effect) {
  const parent = effect?.parent;
  if (!parent) return null;
  if (parent.documentName === 'Actor') return parent;
  if (parent.documentName === 'Item' && parent.parent?.documentName === 'Actor') return parent.parent;
  return null;
}

Hooks.on('updateActor', (actor) => syncIfPublished(actor));
Hooks.on('createItem', (item) => { const a = actorFromItem(item); if (a) syncIfPublished(a); });
Hooks.on('updateItem', (item) => { const a = actorFromItem(item); if (a) syncIfPublished(a); });
Hooks.on('deleteItem', (item) => { const a = actorFromItem(item); if (a) syncIfPublished(a); });
Hooks.on('createActiveEffect', (effect) => { const a = actorFromEffect(effect); if (a) syncIfPublished(a); });
Hooks.on('updateActiveEffect', (effect) => { const a = actorFromEffect(effect); if (a) syncIfPublished(a); });
Hooks.on('deleteActiveEffect', (effect) => { const a = actorFromEffect(effect); if (a) syncIfPublished(a); });

Hooks.once('ready', async () => {
  const mod = game.modules.get(MODULE_ID);
  if (mod) mod.api = { syncActor, openPanel: () => new PanelApp().render(true) };

  if (!game.user?.isGM) return;
  const published = game.actors.filter((a) => isPublished(a));
  for (const actor of published) {
    try {
      await syncActor(actor);
    } catch (err) {
      console.error(`${MODULE_ID} | re-sync inicial falhou para ${actor.id}`, err);
    }
  }
  if (published.length) console.log(`${MODULE_ID} | re-sincronizados ${published.length} ator(es) publicado(s)`);
});
```

- [ ] **Step 2: Checar sintaxe**

Run: `node --check scripts/main.js`
Expected: sem saída (exit 0).

- [ ] **Step 3: Garantir que a suíte de testes segue verde (nada quebrou)**

Run (da raiz): `npx vitest run`
Expected: PASS — os testes existentes + os 5 novos do `api-client` (o servidor não foi tocado). `main.js`/`publish.js`/`panel.js` não são importados por nenhum teste.

- [ ] **Step 4: Commit**

```bash
git add scripts/main.js
git commit -m "feat(module): wire panel menu, live-sync hooks, ready re-sync; drop testActorId"
```

---

## Task 5: Verificação manual no Foundry (ponta-a-ponta)

**Files:** nenhum (verificação). Pré-requisito: Fase 1a já deployada no serviço (`nssm restart T20Ficha` feito). O módulo é código de cliente: basta **recarregar o mundo (F5)** para carregar o novo código — não precisa reiniciar o serviço.

- [ ] **Step 1: Recarregar e abrir o painel**

1. No Foundry, recarregue o mundo (F5).
2. Confirme as settings do módulo: `serviceUrl=https://t20.raynathus.com.br` e `Segredo` = o `SYNC_SECRET` do `.env`.
3. Abra o painel: **Configurações → Configurações do Módulo → T20 Ficha Online → "Gerenciar fichas publicadas"**. (Alternativa garantida: no console `game.modules.get('t20-ficha-online').api.openPanel()`.)

Expected: abre uma janela listando os personagens (tipo character), cada um com checkbox "Publicado".

- [ ] **Step 2: Publicar e copiar o link**

1. Marque "Publicado" no Behrtio.
2. Clique "Copiar link".
3. Cole o link no navegador/celular.

Expected: notificação "Behrtio publicado." → "Link copiado." O link abre a ficha do Behrtio (JSON) só leitura. (O token é estável: re-publicar o mesmo ator mantém o mesmo link.)

- [ ] **Step 3: Sync ao vivo**

1. Com a ficha aberta no navegador, edite algo no Behrtio no Foundry (ex.: PV, adicionar um item).
2. Recarregue a página da ficha (a atualização ao vivo na tela é Fase 3 — aqui basta o dado novo estar no servidor).

Expected: o JSON reflete a mudança (o hook `updateActor`/`updateItem` re-sincronizou, com debounce de ~0,8s).

- [ ] **Step 4: Revogar**

1. No painel, clique "Revogar" no Behrtio (ou desmarque "Publicado").
2. Recarregue a página da ficha no navegador.

Expected: notificação "despublicado (link revogado)". A página passa a mostrar "Link inválido ou revogado. Peça um novo ao mestre." (token morto + snapshot apagado no servidor).

- [ ] **Step 5: Re-sync no carregamento**

1. Publique o Behrtio de novo (novo link).
2. Feche e reabra o mundo (ou F5).

Expected: no console aparece `re-sincronizados 1 ator(es) publicado(s)`; a ficha continua acessível pelo link novo.

---

## Critério de conclusão da Fase 1b

- `npx vitest run` (raiz) → verde (api-client + tudo da 1a/0).
- `node --check` passa em `publish.js`, `panel.js`, `main.js`.
- No Foundry: painel publica/despublica, copia link, revoga; link abre só a ficha do dono; editar a ficha re-sincroniza ao vivo; re-sync acontece ao abrir o mundo.
- `testActorId` removido; sync agora é dirigido pela flag `published`.

Pronto para a **Fase 2** (capturar o HTML renderizado da ficha + servir assets + CSS mobile, trocando o JSON cru pela ficha de verdade). O ponto de captura natural é o `syncActor`/`buildSnapshot` em `publish.js`/`sync.js`.
```
