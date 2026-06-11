import { syncActor, syncIfPublished, isPublished, forgetActor, publishActor } from './publish.js';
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

// Injeta um botão "sincronizar" no header da ficha (ao lado do X). GM only.
// Publicado -> re-sincroniza (mesmo link). Não publicado -> publica + sincroniza + copia o link.
function injectSyncButton(sheet, html) {
  if (!game.user?.isGM) return;
  const actor = sheet?.actor;
  if (!actor) return;
  const el = html?.[0] ?? html;
  const appEl = el?.closest?.('.app, .application, .window-app') || el;
  const header = appEl?.querySelector?.('.window-header');
  if (!header || header.querySelector('.t20-sync-btn')) return;

  const btn = document.createElement('a');
  btn.className = 'header-button control t20-sync-btn';
  btn.title = isPublished(actor)
    ? 'T20 Ficha: re-sincronizar (mesmo link)'
    : 'T20 Ficha: publicar + copiar link';
  btn.innerHTML = '<i class="fas fa-cloud-arrow-up"></i>';
  btn.style.cssText = 'flex:0 0 auto;cursor:pointer';
  btn.addEventListener('click', async (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    btn.querySelector('i').className = 'fas fa-spinner fa-spin';
    try {
      if (isPublished(actor)) {
        await syncActor(actor);
        ui.notifications?.info(`"${actor.name}" sincronizado.`);
      } else {
        const link = await publishActor(actor);
        if (link) {
          try { await game.clipboard.copyPlainText(link); } catch { /* sem clipboard */ }
          ui.notifications?.info(`"${actor.name}" publicado — link copiado.`);
        }
      }
    } catch (err) {
      console.error(`${MODULE_ID} | botão sync falhou`, err);
      ui.notifications?.error('T20 Ficha: falha ao sincronizar.');
    } finally {
      btn.querySelector('i').className = 'fas fa-cloud-arrow-up';
      btn.title = isPublished(actor)
        ? 'T20 Ficha: re-sincronizar (mesmo link)'
        : 'T20 Ficha: publicar + copiar link';
    }
  });

  const closeBtn = header.querySelector('[data-action="close"], a.header-button.close, .close');
  if (closeBtn) header.insertBefore(btn, closeBtn);
  else header.appendChild(btn);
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
  };

  if (!game.user?.isGM) return;

  // Registra o botão de sincronizar no header de TODA classe de ficha de Actor registrada
  // (cobre character/tabbed/npc/etc. sem depender do nome exato da classe).
  const registered = new Set();
  for (const typeEntry of Object.values(CONFIG.Actor?.sheetClasses ?? {})) {
    for (const entry of Object.values(typeEntry ?? {})) {
      const name = entry?.cls?.name;
      if (name && !registered.has(name)) {
        registered.add(name);
        Hooks.on('render' + name, injectSyncButton);
      }
    }
  }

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
