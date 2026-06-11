import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createDb } from '../src/db.js';
import { createSseHub } from '../src/sse.js';

const SECRET = 'test-secret';

function makeApp() {
  const db = createDb(':memory:');
  const app = createApp({ db, syncSecret: SECRET, allowedOrigin: '*' });
  return { app, db };
}

describe('POST /api/sync', () => {
  let app, db;
  beforeEach(() => { ({ app, db } = makeApp()); });
  afterEach(() => { db.close(); });

  it('rejeita sem segredo (401)', async () => {
    await request(app)
      .post('/api/sync')
      .send({ characterId: 'a1', name: 'Arsenal', data: {} })
      .expect(401);
  });

  it('rejeita segredo errado (401)', async () => {
    await request(app)
      .post('/api/sync')
      .set('x-sync-secret', 'wrong')
      .send({ characterId: 'a1', name: 'Arsenal', data: {} })
      .expect(401);
  });

  it('rejeita corpo incompleto (400)', async () => {
    await request(app)
      .post('/api/sync')
      .set('x-sync-secret', SECRET)
      .send({ name: 'Arsenal' })
      .expect(400);
  });

  it('aceita e persiste com segredo correto (200)', async () => {
    await request(app)
      .post('/api/sync')
      .set('x-sync-secret', SECRET)
      .send({ characterId: 'a1', name: 'Arsenal', data: { lvl: 3 } })
      .expect(200)
      .expect((res) => { expect(res.body.ok).toBe(true); });
  });
});

describe('GET /api/characters/:id removido (segurança)', () => {
  const dbs = [];
  afterEach(() => { dbs.forEach((d) => d.close()); dbs.length = 0; });

  it('não existe mais leitura aberta por id -> 404', async () => {
    const db = createDb(':memory:');
    dbs.push(db);
    const app = createApp({ db, syncSecret: SECRET, allowedOrigin: '*' });
    await request(app).post('/api/sync').set('x-sync-secret', SECRET).send({ characterId: 'a1', name: 'Arsenal', data: { lvl: 3 } }).expect(200);
    await request(app).get('/api/characters/a1').expect(404);
  });
});

describe('POST /api/players', () => {
  const dbs = [];
  afterEach(() => { dbs.forEach((d) => d.close()); dbs.length = 0; });

  function appWith(makeToken) {
    const db = createDb(':memory:');
    dbs.push(db);
    const app = createApp({ db, syncSecret: SECRET, allowedOrigin: '*', makeToken });
    return { app, db };
  }

  it('rejeita sem segredo (401)', async () => {
    const { app } = appWith(() => 'tok');
    await request(app).post('/api/players').send({ characterId: 'a1', name: 'Arsenal' }).expect(401);
  });

  it('rejeita corpo incompleto (400)', async () => {
    const { app } = appWith(() => 'tok');
    await request(app).post('/api/players').set('x-sync-secret', SECRET).send({ name: 'Arsenal' }).expect(400);
  });

  it('cria player e retorna token', async () => {
    const { app } = appWith(() => 'tok-1');
    await request(app)
      .post('/api/players').set('x-sync-secret', SECRET)
      .send({ characterId: 'a1', name: 'Arsenal' })
      .expect(200)
      .expect((res) => {
        expect(res.body).toEqual({ characterId: 'a1', name: 'Arsenal', token: 'tok-1' });
      });
  });

  it('é idempotente: 2ª chamada no mesmo character devolve o MESMO token', async () => {
    let n = 0;
    const { app } = appWith(() => `tok-${++n}`);
    const first = await request(app).post('/api/players').set('x-sync-secret', SECRET).send({ characterId: 'a1', name: 'Arsenal' });
    const second = await request(app).post('/api/players').set('x-sync-secret', SECRET).send({ characterId: 'a1', name: 'Arsenal' });
    expect(first.body.token).toBe('tok-1');
    expect(second.body.token).toBe('tok-1');
  });

  it('atualiza o nome em re-publish mantendo o mesmo token', async () => {
    let n = 0;
    const { app } = appWith(() => `tok-${++n}`);
    const first = await request(app).post('/api/players').set('x-sync-secret', SECRET).send({ characterId: 'a1', name: 'Velho' });
    const second = await request(app).post('/api/players').set('x-sync-secret', SECRET).send({ characterId: 'a1', name: 'Novo' });
    expect(second.body.token).toBe(first.body.token);
    expect(second.body.name).toBe('Novo');
  });
});

describe('GET /api/sheet', () => {
  const dbs = [];
  afterEach(() => { dbs.forEach((d) => d.close()); dbs.length = 0; });

  function appWith(makeToken) {
    const db = createDb(':memory:');
    dbs.push(db);
    const app = createApp({ db, syncSecret: SECRET, allowedOrigin: '*', makeToken });
    return { app, db };
  }

  async function publish(app, characterId, name) {
    const res = await request(app).post('/api/players').set('x-sync-secret', SECRET).send({ characterId, name });
    return res.body.token;
  }
  async function sync(app, characterId, name, data) {
    await request(app).post('/api/sync').set('x-sync-secret', SECRET).send({ characterId, name, data }).expect(200);
  }

  it('sem token -> 401', async () => {
    const { app } = appWith(() => 'tok-1');
    await request(app).get('/api/sheet').expect(401);
  });

  it('token inválido -> 401', async () => {
    const { app } = appWith(() => 'tok-1');
    await request(app).get('/api/sheet').set('Authorization', 'Bearer naoexiste').expect(401);
  });

  it('token válido mas ainda não sincronizado -> 404', async () => {
    const { app } = appWith(() => 'tok-1');
    const token = await publish(app, 'a1', 'Arsenal');
    await request(app).get('/api/sheet').set('Authorization', `Bearer ${token}`).expect(404);
  });

  it('token válido após sync -> 200 com a ficha do dono', async () => {
    const { app } = appWith(() => 'tok-1');
    const token = await publish(app, 'a1', 'Arsenal');
    await sync(app, 'a1', 'Arsenal', { lvl: 3 });
    await request(app)
      .get('/api/sheet').set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect((res) => {
        expect(res.body.id).toBe('a1');
        expect(res.body.data).toEqual({ lvl: 3 });
      });
  });

  it('um token nunca lê a ficha de outro personagem', async () => {
    let n = 0;
    const { app } = appWith(() => `tok-${++n}`);
    const tokenA = await publish(app, 'a1', 'Arsenal');
    await publish(app, 'b2', 'Bardo');
    await sync(app, 'a1', 'Arsenal', { who: 'A' });
    await sync(app, 'b2', 'Bardo', { who: 'B' });
    const res = await request(app).get('/api/sheet').set('Authorization', `Bearer ${tokenA}`).expect(200);
    expect(res.body.data).toEqual({ who: 'A' });
  });
});

describe('DELETE /api/players/:characterId', () => {
  const dbs = [];
  afterEach(() => { dbs.forEach((d) => d.close()); dbs.length = 0; });

  function appWith(makeToken) {
    const db = createDb(':memory:');
    dbs.push(db);
    const app = createApp({ db, syncSecret: SECRET, allowedOrigin: '*', makeToken });
    return { app, db };
  }

  it('rejeita sem segredo (401)', async () => {
    const { app } = appWith(() => 'tok-1');
    await request(app).delete('/api/players/a1').expect(401);
  });

  it('revoga o token e apaga o snapshot', async () => {
    const { app } = appWith(() => 'tok-1');
    const token = (await request(app).post('/api/players').set('x-sync-secret', SECRET).send({ characterId: 'a1', name: 'Arsenal' })).body.token;
    await request(app).post('/api/sync').set('x-sync-secret', SECRET).send({ characterId: 'a1', name: 'Arsenal', data: { lvl: 3 } }).expect(200);

    await request(app).delete('/api/players/a1').set('x-sync-secret', SECRET).expect(200).expect((res) => {
      expect(res.body.ok).toBe(true);
    });

    // token morto
    await request(app).get('/api/sheet').set('Authorization', `Bearer ${token}`).expect(401);
  });
});

describe('html no fluxo sync->sheet', () => {
  function appWith(makeToken) {
    const db = createDb(':memory:');
    const app = createApp({ db, syncSecret: SECRET, allowedOrigin: '*', makeToken });
    return { app, db };
  }
  it('sync com html -> /api/sheet devolve o html', async () => {
    const { app } = appWith(() => 'tok-1');
    const token = (await request(app).post('/api/players').set('x-sync-secret', SECRET).send({ characterId: 'a1', name: 'Arsenal' })).body.token;
    await request(app).post('/api/sync').set('x-sync-secret', SECRET)
      .send({ characterId: 'a1', name: 'Arsenal', data: { lvl: 3 }, html: '<form>oi</form>' }).expect(200);
    const res = await request(app).get('/api/sheet').set('Authorization', `Bearer ${token}`).expect(200);
    expect(res.body.html).toBe('<form>oi</form>');
  });
});

describe('GET /api/stream', () => {
  it('GET /api/stream sem token responde 401', async () => {
    const db = createDb(':memory:');
    const app = createApp({ db, syncSecret: SECRET, sse: createSseHub() });
    const res = await request(app).get('/api/stream');
    expect(res.status).toBe(401);
    db.close();
  });

  it('POST /api/sync dispara broadcast pro personagem', async () => {
    const db = createDb(':memory:');
    const hub = createSseHub();
    let broadcasted = null;
    const spyHub = { ...hub, broadcast: (id) => { broadcasted = id; } };
    const app = createApp({ db, syncSecret: SECRET, sse: spyHub });
    await request(app).post('/api/sync')
      .set('x-sync-secret', SECRET)
      .send({ characterId: 'c1', name: 'Foo', data: { a: 1 } });
    expect(broadcasted).toBe('c1');
    db.close();
  });
});

describe('GET /api/manifest', () => {
  it('GET /api/manifest devolve nome curto e ícone do token', async () => {
    const db = createDb(':memory:');
    const app = createApp({ db, syncSecret: SECRET, sse: createSseHub() });
    const token = 'tok-manifest-1';
    db.upsertPlayer({ characterId: 'c9', name: 'Behrtio Osteon', token, createdAt: Date.now() });
    db.upsertCharacter({ id: 'c9', name: 'Behrtio Osteon',
      data: { img: 'a.webp', prototypeToken: { texture: { src: 'tokenizer/pc-images/behrtio.webp' } } },
      html: '<div></div>', updatedAt: Date.now() });
    const res = await request(app).get('/api/manifest?t=' + token);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('manifest');
    expect(res.body.short_name).toBe('Behrtio');
    expect(res.body.name).toBe('Behrtio Osteon');
    expect(res.body.display).toBe('standalone');
    expect(res.body.start_url).toBe('/?t=' + token);
    expect(res.body.icons[0].src).toBe('/api/icon?t=' + token);
    db.close();
  });

  it('GET /api/icon devolve SVG com o token embutido em base64', async () => {
    const db = createDb(':memory:');
    const app = createApp({ db, syncSecret: SECRET, sse: createSseHub(),
      fetchAsset: async () => Buffer.from('FAKEIMG') });
    const token = 'tok-icon-1';
    db.upsertPlayer({ characterId: 'ci', name: 'Behrtio', token, createdAt: Date.now() });
    db.upsertCharacter({ id: 'ci', name: 'Behrtio',
      data: { prototypeToken: { texture: { src: 'tokenizer/pc-images/behrtio.webp' } } },
      html: '<div></div>', updatedAt: Date.now() });
    const res = await request(app).get('/api/icon?t=' + token);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('image/svg+xml');
    const svg = res.text || (res.body && res.body.toString ? res.body.toString() : '');
    expect(svg).toContain('<svg');
    expect(svg).toContain('data:image/webp;base64,' + Buffer.from('FAKEIMG').toString('base64'));
    db.close();
  });

  it('GET /api/icon com token inválido responde 401', async () => {
    const db = createDb(':memory:');
    const app = createApp({ db, syncSecret: SECRET, sse: createSseHub() });
    const res = await request(app).get('/api/icon?t=nope');
    expect(res.status).toBe(401);
    db.close();
  });

  it('GET /api/manifest com token inválido responde 401', async () => {
    const db = createDb(':memory:');
    const app = createApp({ db, syncSecret: SECRET, sse: createSseHub() });
    const res = await request(app).get('/api/manifest?t=nope');
    expect(res.status).toBe(401);
    db.close();
  });
});

describe('CORS', () => {
  it('reflete a origem permitida no preflight OPTIONS', async () => {
    const db = createDb(':memory:');
    const app = createApp({ db, syncSecret: SECRET, allowedOrigin: 'https://foundry.raynathus.com.br' });
    await request(app)
      .options('/api/sync')
      .set('Origin', 'https://foundry.raynathus.com.br')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'x-sync-secret,content-type')
      .expect(204)
      .expect('access-control-allow-origin', 'https://foundry.raynathus.com.br');
    db.close();
  });
});
