import { describe, it, expect, vi } from 'vitest';
import { createPlayer, revokePlayer, buildMagicLink } from '../api-client.js';

describe('createPlayer', () => {
  it('faz POST /api/players com segredo e corpo, e retorna o json', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ characterId: 'a1', name: 'Arsenal', token: 'tok' }) });
    const out = await createPlayer('a1', 'Arsenal', { serviceUrl: 'https://x/', secret: 's3', fetchImpl });
    expect(out).toEqual({ characterId: 'a1', name: 'Arsenal', token: 'tok' });
    const [url, opts] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://x/api/players');
    expect(opts.method).toBe('POST');
    expect(opts.headers['x-sync-secret']).toBe('s3');
    expect(opts.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(opts.body)).toEqual({ characterId: 'a1', name: 'Arsenal' });
  });

  it('lança erro quando a resposta não é ok', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
    await expect(createPlayer('a1', 'Arsenal', { serviceUrl: 'https://x', secret: 'bad', fetchImpl })).rejects.toThrow('401');
  });
});

describe('revokePlayer', () => {
  it('faz DELETE /api/players/:id (id encodado) com segredo', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    const out = await revokePlayer('a 1', { serviceUrl: 'https://x', secret: 's3', fetchImpl });
    expect(out).toEqual({ ok: true });
    const [url, opts] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://x/api/players/a%201');
    expect(opts.method).toBe('DELETE');
    expect(opts.headers['x-sync-secret']).toBe('s3');
  });

  it('lança erro quando a resposta não é ok', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    await expect(revokePlayer('a1', { serviceUrl: 'https://x', secret: 's3', fetchImpl })).rejects.toThrow('500');
  });
});

describe('buildMagicLink', () => {
  it('monta o link e tira a barra final do serviceUrl', () => {
    expect(buildMagicLink('https://t20.x/', 'TKN')).toBe('https://t20.x/?t=TKN');
    expect(buildMagicLink('https://t20.x', 'TKN')).toBe('https://t20.x/?t=TKN');
  });
});
