import { buildSnapshot, pushSnapshot } from './sync.js';
import { createPlayer, revokePlayer, buildMagicLink } from './api-client.js';

const MODULE_ID = 't20-ficha-online';

const debouncers = new Map();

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

export function forgetActor(actorId) {
  debouncers.delete(actorId);
}

export async function syncActor(actor) {
  if (!actor) return;
  const cfg = configured();
  if (!cfg) return;
  await pushSnapshot(await buildSnapshot(actor), cfg);
  console.log(`${MODULE_ID} | sincronizado`, actor.id);
}

export async function publishActor(actor) {
  const cfg = configured();
  if (!cfg) return null;
  const { token } = await createPlayer(actor.id, actor.name, cfg);
  if (!token) throw new Error('createPlayer: token ausente na resposta do servidor');
  await actor.setFlag(MODULE_ID, 'published', true);
  await actor.setFlag(MODULE_ID, 'token', token);
  try {
    await syncActor(actor);
  } catch (err) {
    console.error(`${MODULE_ID} | sync inicial após publicar falhou (re-tentado no próximo load)`, err);
  }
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
  debouncers.delete(actor.id);
  await actor.unsetFlag(MODULE_ID, 'published');
  await actor.unsetFlag(MODULE_ID, 'token');
  ui.notifications?.info(`"${actor.name}" despublicado (link revogado).`);
}

export function syncIfPublished(actor) {
  if (!isPublished(actor)) return;
  if (!debouncers.has(actor.id)) {
    debouncers.set(actor.id, foundry.utils.debounce((a) => {
      if (isPublished(a)) {
        syncActor(a).catch((err) => console.error(`${MODULE_ID} | sync falhou`, err));
      }
    }, 800));
  }
  debouncers.get(actor.id)(actor);
}
