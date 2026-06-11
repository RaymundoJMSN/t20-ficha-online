/**
 * Captura o HTML renderizado da sheet do ator (ApplicationV1) sem abrir janela.
 * Tira blocos secretos do GM e neutraliza handlers/links. Foundry v13 + tormenta20.
 * @returns {Promise<string|null>}
 */
export async function captureActorSheetHTML(actor) {
  let host = null;
  try {
    const sheet = actor.sheet;
    if (!sheet) return null;
    // getData() é read-only (o Foundry chama a cada render — seguro). renderTemplate() é Handlebars
    // PURO: gera o HTML SEM instanciar/renderizar/fechar nenhum sheet → não congela nem fecha a ficha
    // real. (Reusar _renderInner no sheet vivo congelava os saves; clonar com keepId compartilhava o
    // DOM id e o close() do clone matava a ficha aberta. Por isso: só getData + renderTemplate.)
    const data = await sheet.getData();
    const tpl = sheet.template || sheet.options?.template;
    if (!tpl) return null;
    const renderTemplate = foundry?.applications?.handlebars?.renderTemplate || globalThis.renderTemplate;
    const htmlStr = await renderTemplate(tpl, data);

    const cls = [...new Set(['app', 'window-app', ...(sheet.options?.classes ?? []), 'themed', 'theme-light'])].join(' ');
    // Anexa fora da tela (no contexto/classes certos) para LER o getComputedStyle e CONGELAR a
    // tipografia inline — viewer mostra fonte/tamanho/cor EXATOS do Foundry; layout vem do CSS.
    host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-99999px;top:0;width:900px;pointer-events:none;visibility:hidden';
    host.innerHTML = `<div class="${cls}"><section class="window-content">${htmlStr}</section></div>`;
    document.body.appendChild(host);

    // Descrições dos itens (o Foundry carrega sob demanda; não vêm no template). Lê do ator real (read-only).
    for (const node of host.querySelectorAll('[data-item-id]')) {
      try {
        const item = actor.items.get(node.getAttribute('data-item-id'));
        let raw = item?.system?.description?.value;
        if (!raw || node.querySelector(':scope > .item-summary')) continue;
        raw = raw.replace(/@UUID\[[^\]]+\]\{([^}]+)\}/g, '$1').replace(/@UUID\[[^\]]+\]/g, '');
        const div = document.createElement('div');
        div.className = 'item-summary';
        div.innerHTML = raw;
        node.classList.add('expanded');
        node.appendChild(div);
      } catch (e) { console.warn('t20-ficha-online | descrição de item falhou', e); }
    }
    // Tira scripts/segredos/handlers/links.
    for (const s of host.querySelectorAll('script, .secret')) s.remove();
    for (const el of host.querySelectorAll('*')) {
      for (const a of [...el.attributes]) if (a.name.startsWith('on')) el.removeAttribute(a.name);
    }
    for (const a of host.querySelectorAll('a[href]')) a.removeAttribute('href');

    // Congela a tipografia computada inline.
    const TYPO = ['font-family', 'font-size', 'font-weight', 'font-style', 'color', 'line-height', 'text-align', 'text-transform', 'letter-spacing'];
    for (const el of host.querySelectorAll('.window-content *')) {
      const c = getComputedStyle(el);
      let s = '';
      for (const p of TYPO) { const v = c.getPropertyValue(p); if (v) s += `${p}:${v};`; }
      if (s) {
        const existing = el.getAttribute('style') || '';
        const sep = existing.trim() && !existing.trim().endsWith(';') ? ';' : '';
        el.setAttribute('style', existing + sep + s);
      }
    }
    return host.firstElementChild.outerHTML;
  } catch (err) {
    console.error('t20-ficha-online | captureActorSheetHTML falhou', err);
    return null;
  } finally {
    if (host && host.parentNode) host.parentNode.removeChild(host);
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
