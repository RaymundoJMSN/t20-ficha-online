// Hub SSE em memória. Mapeia characterId -> Set<res>. Sem persistência:
// se o serviço reiniciar, os clientes EventSource reconectam sozinhos.
export function createSseHub() {
  const byChar = new Map(); // characterId -> Set<res>

  function subscribe(characterId, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no', // desliga buffering em proxies
    });
    res.write(':ok\n\n'); // comentário inicial abre o stream
    let set = byChar.get(characterId);
    if (!set) { set = new Set(); byChar.set(characterId, set); }
    set.add(res);

    let closed = false;
    const unsubscribe = () => {
      if (closed) return;
      closed = true;
      const s = byChar.get(characterId);
      if (s) { s.delete(res); if (s.size === 0) byChar.delete(characterId); }
    };
    res.on('close', unsubscribe);
    return unsubscribe;
  }

  function broadcast(characterId) {
    const set = byChar.get(characterId);
    if (!set) return;
    for (const res of set) {
      try { res.write('event: update\ndata: {}\n\n'); }
      catch { /* conexão morta: o close handler limpa */ }
    }
  }

  function count(characterId) {
    return byChar.get(characterId)?.size ?? 0;
  }

  return { subscribe, broadcast, count };
}
