import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createDb } from '../src/db.js';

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

describe('GET /api/characters/:id', () => {
  let app, db;
  beforeEach(() => { ({ app, db } = makeApp()); });
  afterEach(() => { db.close(); });

  it('retorna 404 para id desconhecido', async () => {
    await request(app).get('/api/characters/nope').expect(404);
  });

  it('retorna o personagem após sync', async () => {
    await request(app)
      .post('/api/sync')
      .set('x-sync-secret', SECRET)
      .send({ characterId: 'a1', name: 'Arsenal', data: { lvl: 3 } })
      .expect(200);

    await request(app)
      .get('/api/characters/a1')
      .expect(200)
      .expect((res) => {
        expect(res.body.id).toBe('a1');
        expect(res.body.name).toBe('Arsenal');
        expect(res.body.data).toEqual({ lvl: 3 });
        expect(typeof res.body.updatedAt).toBe('number');
      });
  });
});

describe('POST /api/players', () => {
  function appWith(makeToken) {
    const db = createDb(':memory:');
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
