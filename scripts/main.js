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
  if (!actor) {
    ui.notifications?.warn('T20 Ficha Online: ator inválido.');
    return;
  }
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
  // Defensivo: o módulo está ativo neste hook, mas guardamos contra edge cases.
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
