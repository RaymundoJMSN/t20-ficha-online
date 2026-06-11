import { describe, it, expect } from 'vitest';
import { createSseHub } from '../src/sse.js';

function fakeRes() {
  const calls = { writes: [], ended: false, headers: null };
  return {
    calls,
    writeHead(status, headers) { calls.headers = { status, headers }; },
    write(chunk) { calls.writes.push(chunk); return true; },
    end() { calls.ended = true; },
    on() {},
  };
}

describe('createSseHub', () => {
  it('escreve headers SSE e um comentário inicial ao subscrever', () => {
    const hub = createSseHub();
    const res = fakeRes();
    hub.subscribe('char1', res);
    expect(res.calls.headers.status).toBe(200);
    expect(res.calls.headers.headers['Content-Type']).toBe('text/event-stream');
    expect(res.calls.writes.join('')).toContain(':ok');
    expect(hub.count('char1')).toBe(1);
  });

  it('broadcast escreve um evento update só pros assinantes daquele personagem', () => {
    const hub = createSseHub();
    const a = fakeRes(), b = fakeRes(), other = fakeRes();
    hub.subscribe('char1', a);
    hub.subscribe('char1', b);
    hub.subscribe('char2', other);
    hub.broadcast('char1');
    expect(a.calls.writes.join('')).toContain('event: update');
    expect(b.calls.writes.join('')).toContain('event: update');
    expect(other.calls.writes.join('')).not.toContain('event: update');
  });

  it('unsubscribe remove a conexão e zera a contagem', () => {
    const hub = createSseHub();
    const res = fakeRes();
    const unsub = hub.subscribe('char1', res);
    unsub();
    expect(hub.count('char1')).toBe(0);
    hub.broadcast('char1'); // não deve lançar
  });
});
