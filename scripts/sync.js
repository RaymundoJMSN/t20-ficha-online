/**
 * Captura o HTML renderizado da sheet do ator (ApplicationV1) sem abrir janela.
 * Tira blocos secretos do GM e neutraliza handlers/links. Foundry v13 + tormenta20.
 * @returns {Promise<string|null>}
 */
export async function captureActorSheetHTML(actor) {
  let host = null;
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
      // Wrapper com as classes REAIS do sheet (app/window-app/<tipo>/tabbed/themed/theme-light).
      const cls = [...new Set(['app', 'window-app', ...(sheet.options?.classes ?? []), 'themed', 'theme-light'])].join(' ');
      // Anexa fora da tela (no contexto/classes certos) para LER o getComputedStyle e CONGELAR a
      // tipografia inline. Assim o viewer mostra fonte/tamanho/cor EXATOS do Foundry, sem depender de
      // reproduzir a cascade @layer/módulos/settings lá fora. O layout continua vindo do CSS.
      host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:-99999px;top:0;width:900px;pointer-events:none;visibility:hidden';
      host.innerHTML = `<div class="${cls}"><section class="window-content">${$inner[0].outerHTML}</section></div>`;
      document.body.appendChild(host);
      const TYPO = ['font-family', 'font-size', 'font-weight', 'font-style', 'color', 'line-height', 'text-align', 'text-transform', 'letter-spacing'];
      for (const el of host.querySelectorAll('.window-content *')) {
        const c = getComputedStyle(el);
        let s = '';
        for (const p of TYPO) { const v = c.getPropertyValue(p); if (v) s += `${p}:${v};`; }
        if (s) {
          const existing = el.getAttribute('style') || '';
          // garante ';' separador — o style inline do Foundry (ex.: background-image dos ícones)
          // vem SEM ';' no fim; sem o separador a tipografia gruda e invalida a regra anterior.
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
