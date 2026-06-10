import { describe, it, expect, vi } from 'vitest';
import { buildSnapshot, pushSnapshot } from '../sync.js';

describe('buildSnapshot', () => {
  it('extrai id, name e data do ator', () => {
    const actor = {
      id: 'a1',
      name: 'Arsenal',
      toObject: () => ({ type: 'character', system: { lvl: 3 } }),
    };
    expect(buildSnapshot(actor)).toEqual({
      characterId: 'a1',
      name: 'Arsenal',
      data: { type: 'character', system: { lvl: 3 } },
    });
  });
});

describe('pushSnapshot', () => {
  const snapshot = { characterId: 'a1', name: 'Arsenal', data: { lvl: 3 } };

  it('faz POST para /api/sync com segredo e corpo', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    const result = await pushSnapshot(snapshot, {
      serviceUrl: 'https://t20.raynathus.com.br/',
      secret: 's3cr3t',
      fetchImpl,
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, opts] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://t20.raynathus.com.br/api/sync');
    expect(opts.method).toBe('POST');
    expect(opts.headers['x-sync-secret']).toBe('s3cr3t');
    expect(opts.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(opts.body)).toEqual(snapshot);
    expect(result).toEqual({ ok: true });
  });

  it('lança erro quando a resposta não é ok', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
    await expect(
      pushSnapshot(snapshot, { serviceUrl: 'https://x', secret: 'bad', fetchImpl })
    ).rejects.toThrow('401');
  });
});
