import { describe, it, expect, vi } from 'vitest';
import { buildSnapshot, pushSnapshot } from '../sync.js';

describe('buildSnapshot', () => {
  it('extrai id, name, data e html (captura injetada)', async () => {
    const actor = { id: 'a1', name: 'Arsenal', toObject: () => ({ type: 'character', system: { lvl: 3 } }) };
    const captureFn = async () => '<form>html</form>';
    expect(await buildSnapshot(actor, captureFn)).toEqual({
      characterId: 'a1',
      name: 'Arsenal',
      data: { type: 'character', system: { lvl: 3 } },
      html: '<form>html</form>',
    });
  });

  it('html fica null se a captura falhar', async () => {
    const actor = { id: 'a1', name: 'Arsenal', toObject: () => ({}) };
    const captureFn = async () => null;
    expect((await buildSnapshot(actor, captureFn)).html).toBeNull();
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
