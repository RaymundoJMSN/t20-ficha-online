import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createDb } from '../src/db.js';

describe('criador de ficha — personagens por jogador', () => {
  let app, db;
  beforeEach(() => {
    db = createDb(':memory:');
    app = createApp({ db, syncSecret: 's', allowedOrigin: '*' });
  });
  afterEach(() => { db.close(); });

  it('salva, lista, reabre, guarda a ficha e apaga; outro jogador não vê', async () => {
    await request(app).put('/api/criador/personagens/abc123')
      .send({ jogador: 'Ray', nome: 'Tharion', resumo: 'Elfo · Arcanista · nível 3', estado: { nome: 'Tharion', nivel: 3 }, passo: 'classe' })
      .expect(200);
    const lista = (await request(app).get('/api/criador/personagens?jogador=Ray').expect(200)).body;
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ id: 'abc123', nome: 'Tharion', passo: 'classe', temFicha: false });

    const um = (await request(app).get('/api/criador/personagens/abc123?jogador=Ray').expect(200)).body;
    expect(JSON.parse(um.estado)).toEqual({ nome: 'Tharion', nivel: 3 });

    // ficha final entra sem apagar o estado; salvar de novo sem ficha não a perde
    await request(app).put('/api/criador/personagens/abc123')
      .send({ jogador: 'Ray', nome: 'Tharion', estado: { nome: 'Tharion', nivel: 3 }, ficha: { name: 'Tharion', items: [] } }).expect(200);
    await request(app).put('/api/criador/personagens/abc123')
      .send({ jogador: 'Ray', nome: 'Tharion', estado: { nome: 'Tharion', nivel: 4 } }).expect(200);
    const dois = (await request(app).get('/api/criador/personagens/abc123?jogador=Ray').expect(200)).body;
    expect(JSON.parse(dois.ficha).name).toBe('Tharion');
    expect(JSON.parse(dois.estado).nivel).toBe(4);

    await request(app).get('/api/criador/personagens/abc123?jogador=Outro').expect(404);
    await request(app).put('/api/criador/personagens/abc123').send({ jogador: 'Outro', estado: {} }).expect(403);
    expect((await request(app).get('/api/criador/personagens?jogador=Outro').expect(200)).body).toEqual([]);

    await request(app).delete('/api/criador/personagens/abc123?jogador=Outro').expect(404);
    await request(app).delete('/api/criador/personagens/abc123?jogador=Ray').expect(200);
    expect((await request(app).get('/api/criador/personagens?jogador=Ray').expect(200)).body).toEqual([]);
  });

  it('valida entrada', async () => {
    await request(app).get('/api/criador/personagens').expect(400);
    await request(app).put('/api/criador/personagens/x').send({ jogador: 'Ray', estado: {} }).expect(400);
    await request(app).put('/api/criador/personagens/abc123').send({ jogador: 'Ray' }).expect(400);
  });
});
