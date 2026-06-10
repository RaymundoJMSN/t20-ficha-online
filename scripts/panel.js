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
