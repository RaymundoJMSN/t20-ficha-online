import { describe, it, expect, beforeEach } from 'vitest';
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
  let app;
  beforeEach(() => { ({ app } = makeApp()); });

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
