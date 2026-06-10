# Fase 1b.1 — Filtro/Exibição do Painel — Plano de Implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O painel passa a mostrar por padrão só personagens com dono jogador (corta ~90%), com caixa de busca por nome, agrupados pelas pastas do Foundry, e um toggle "mostrar todos".

**Architecture:** Muda apenas a UI do painel: `panel.js` filtra/agrupa em `_prepareContext`, guarda o estado `showAll`, e liga a busca via `_onRender`; `templates/panel.hbs` ganha controles (busca + toggle) e seções por pasta. Servidor, api-client e publish não mudam.

**Tech Stack:** Foundry VTT v13 ESM (ApplicationV2). Validação: `node --check` + teste manual no Foundry. Sem teste unitário (código de UI Foundry).

**Contexto:** o painel atual (Fase 1b) lista TODOS os atores `character` (ex.: 29 itens). Cada ator tem `ownership` (mapa userId→nível; OWNER=3). "Dono jogador" = existe um `game.users` não-GM com `actor.testUserPermission(user, 'OWNER')`. As pastas vêm de `actor.folder?.name`.

**Escopo:** só a exibição do painel. NÃO mexe em sync, endpoints, CSS/tema (Fase 4), nem em `publish.js`/`api-client.js`/`main.js`.

---

## Task 1: Filtro por dono + busca + pastas + toggle no painel

**Files:**
- Modify: `scripts/panel.js` (substituição completa)
- Modify: `templates/panel.hbs` (substituição completa)

- [ ] **Step 1: Substituir `scripts/panel.js` por:**

```js
import { publishActor, unpublishActor, isPublished } from './publish.js';
import { buildMagicLink } from './api-client.js';

const MODULE_ID = 't20-ficha-online';
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

function isPlayerOwned(actor) {
  return game.users.some((u) => !u.isGM && actor.testUserPermission(u, 'OWNER'));
}

export class PanelApp extends HandlebarsApplicationMixin(ApplicationV2) {
  showAll = false;

  static DEFAULT_OPTIONS = {
    id: 't20-ficha-online-panel',
    classes: ['t20-ficha-online'],
    position: { width: 520, height: 'auto' },
    window: { title: 'T20 Ficha Online — Fichas publicadas', icon: 'fas fa-id-card', resizable: true },
    actions: {
      toggle: this.#onToggle,
      copy: this.#onCopy,
      revoke: this.#onRevoke,
      toggleAll: this.#onToggleAll,
    },
  };

  static PARTS = {
    body: { template: 'modules/t20-ficha-online/templates/panel.hbs' },
  };

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const serviceUrl = game.settings.get(MODULE_ID, 'serviceUrl');

    let chars = game.actors.filter((a) => a.type === 'character');
    if (!this.showAll) chars = chars.filter(isPlayerOwned);

    const groupsMap = new Map();
    for (const a of chars) {
      const folder = a.folder?.name ?? 'Sem pasta';
      if (!groupsMap.has(folder)) groupsMap.set(folder, []);
      const published = !!a.getFlag(MODULE_ID, 'published');
      const token = a.getFlag(MODULE_ID, 'token');
      groupsMap.get(folder).push({
        id: a.id,
        name: a.name,
        published,
        link: published && token ? buildMagicLink(serviceUrl, token) : '',
      });
    }

    context.groups = [...groupsMap.entries()]
      .map(([folder, actors]) => ({ folder, actors: actors.sort((x, y) => x.name.localeCompare(y.name)) }))
      .sort((a, b) => a.folder.localeCompare(b.folder));
    context.showAll = this.showAll;
    return context;
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const input = this.element.querySelector('.t20fo-search');
    if (!input) return;
    input.addEventListener('input', (ev) => {
      const q = ev.target.value.trim().toLowerCase();
      for (const row of this.element.querySelectorAll('.t20fo-row')) {
        const name = (row.dataset.name ?? '').toLowerCase();
        row.hidden = q !== '' && !name.includes(q);
      }
      for (const group of this.element.querySelectorAll('.t20fo-group')) {
        const anyVisible = [...group.querySelectorAll('.t20fo-row')].some((r) => !r.hidden);
        group.hidden = !anyVisible;
      }
    });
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

  /** @this {PanelApp} */
  static #onToggleAll(event, target) {
    this.showAll = !this.showAll;
    this.render();
  }
}
```

- [ ] **Step 2: Substituir `templates/panel.hbs` por:**

```hbs
<div class="t20fo-panel">
  <p class="t20fo-hint">Personagens com dono jogador. Cada um recebe um link próprio (somente leitura).</p>
  <div class="t20fo-controls">
    <input type="search" class="t20fo-search" placeholder="Buscar por nome…" />
    <label class="t20fo-showall">
      <input type="checkbox" data-action="toggleAll" {{#if showAll}}checked{{/if}} />
      Mostrar todos
    </label>
  </div>
  {{#each groups}}
  <section class="t20fo-group">
    <h3 class="t20fo-folder">{{this.folder}}</h3>
    <ol class="t20fo-list">
      {{#each this.actors}}
      <li class="t20fo-row" data-actor-id="{{this.id}}" data-name="{{this.name}}">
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
      {{/each}}
    </ol>
  </section>
  {{else}}
  <p class="t20fo-empty">Nenhum personagem com dono jogador. Marque "Mostrar todos" para ver todos os personagens.</p>
  {{/each}}
</div>
```

- [ ] **Step 3: Checar sintaxe**

Run: `node --check scripts/panel.js`
Expected: sem saída (exit 0).

- [ ] **Step 4: Garantir que a suíte segue verde (nada quebrou)**

Run (da raiz): `npx vitest run`
Expected: PASS — 35 testes (panel.js não é importado por testes; nada deve mudar).

- [ ] **Step 5: Commit**

```bash
git add scripts/panel.js templates/panel.hbs
git commit -m "feat(module): panel filters to player-owned actors, searchable, grouped by folder"
```

---

## Task 2: Verificação manual no Foundry

**Files:** nenhum. Recarregar o mundo (F5) — é código de cliente, sem reiniciar serviço.

- [ ] **Step 1: Abrir o painel e conferir o filtro**

1. F5 no mundo.
2. Abrir o painel (menu do módulo ou `game.modules.get('t20-ficha-online').api.openPanel()`).

Expected: a lista mostra **só** personagens com dono jogador (não os 29) — agrupados pelas pastas do Foundry.

- [ ] **Step 2: Busca**

Digitar parte de um nome na caixa de busca.
Expected: linhas filtram ao vivo; pastas sem resultado somem.

- [ ] **Step 3: Mostrar todos**

Marcar "Mostrar todos".
Expected: a lista passa a incluir todos os personagens `character` (volta a aparecer os sem dono). Desmarcar volta ao filtrado.

- [ ] **Step 4: Publicar/copiar/revogar ainda funcionam**

Publicar um personagem, copiar o link, revogar.
Expected: igual antes — toggle publica/despublica, copia o link, revoga.

---

## Critério de conclusão

- `node --check scripts/panel.js` passa; `npx vitest run` segue 35 verdes.
- Painel mostra por padrão só personagens com dono não-GM, agrupados por pasta, com busca; toggle "mostrar todos" alterna; publicar/copiar/revogar intactos.
