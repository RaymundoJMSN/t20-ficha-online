import { syncActor, syncIfPublished, isPublished, forgetActor } from './publish.js';
import { PanelApp } from './panel.js';
import { buildMagicLink } from './api-client.js';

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
Hooks.on('deleteActor', (actor) => forgetActor(actor.id));

Hooks.once('ready', async () => {
  const mod = game.modules.get(MODULE_ID);
  if (mod) mod.api = {
    syncActor,
    openPanel: () => new PanelApp().render(true),
    getMagicLink(actor) {
      const token = actor?.getFlag('t20-ficha-online', 'token');
      if (!token) return null;
      const serviceUrl = game.settings.get('t20-ficha-online', 'serviceUrl');
      return buildMagicLink(serviceUrl, token);
    },
  };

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
