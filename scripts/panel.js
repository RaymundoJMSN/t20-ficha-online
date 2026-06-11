import { publishActor, unpublishActor, isPublished } from './publish.js';
import { buildMagicLink } from './api-client.js';

const MODULE_ID = 't20-ficha-online';
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

function isPlayerOwned(actor) {
  return game.users.some((u) => !u.isGM && actor.testUserPermission(u, 'OWNER'));
}

export class PanelApp extends HandlebarsApplicationMixin(ApplicationV2) {
  showAll = false;
  #searchQuery = '';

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
      resync: this.#onResync,
      'copy-link': this.#onCopyLink,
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
    const apply = () => {
      this.#searchQuery = input.value;
      const q = input.value.trim().toLowerCase();
      for (const row of this.element.querySelectorAll('.t20fo-row')) {
        const name = (row.dataset.name ?? '').toLowerCase();
        row.hidden = q !== '' && !name.includes(q);
      }
      for (const group of this.element.querySelectorAll('.t20fo-group')) {
        const anyVisible = [...group.querySelectorAll('.t20fo-row')].some((r) => !r.hidden);
        group.hidden = !anyVisible;
      }
    };
    input.value = this.#searchQuery;
    input.addEventListener('input', apply);
    apply();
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

  /** @this {PanelApp} */
  static async #onResync(event, target) {
    const actor = game.actors.get(target.dataset.actorId);
    if (!actor) return;
    try {
      await game.modules.get(MODULE_ID).api.syncActor(actor);
      ui.notifications?.info(`"${actor.name}" re-sincronizado (mesmo link).`);
    } catch (err) {
      console.error(err);
      ui.notifications?.error('T20 Ficha Online: re-sincronização falhou (ver console).');
    }
  }

  /** @this {PanelApp} */
  static async #onCopyLink(event, target) {
    const actor = game.actors.get(target.dataset.actorId);
    const link = actor && game.modules.get(MODULE_ID).api.getMagicLink(actor);
    if (link) {
      await navigator.clipboard.writeText(link);
      ui.notifications?.info('Link copiado.');
    } else {
      ui.notifications?.warn('Personagem sem link — publique primeiro.');
    }
  }
}
