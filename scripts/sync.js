/**
 * Captura o HTML renderizado da sheet do ator (ApplicationV1) sem abrir janela.
 * Tira blocos secretos do GM e neutraliza handlers/links. Foundry v13 + tormenta20.
 * @returns {Promise<string|null>}
 */
export async function captureActorSheetHTML(actor) {
  try {
    // Reusa a sheet real do ator — NÃO cria nova instância nem dá close (isso quebrava a
    // ficha aberta no Foundry, mexendo em actor.apps / hooks de close). _renderInner devolve
    // um fragmento solto e não toca na janela aberta.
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
      // Monta o wrapper com as classes REAIS do sheet (inclui o tipo + 'tabbed' quando for o caso)
      // + as classes de janela/tema do Foundry v13 (window-app, themed, theme-light) que definem
      // os tokens de cor/tamanho. Sem isso o CSS do sistema não casa e as cores/tamanhos saem errados.
      const cls = [...new Set(['app', 'window-app', ...(sheet.options?.classes ?? []), 'themed', 'theme-light'])].join(' ');
      return `<div class="${cls}"><section class="window-content">${$inner[0].outerHTML}</section></div>`;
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

export async function pushSnapshot(snapshot, { serviceUrl, secret, fetchImpl = fetch }) {
  const base = serviceUrl.replace(/\/$/, '');
  const res = await fetchImpl(`${base}/api/sync`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-sync-secret': secret,
    },
    body: JSON.stringify(snapshot),
  });
  if (!res.ok) {
    throw new Error(`sync falhou: ${res.status}`);
  }
  return res.json();
}
