import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createDb } from '../src/db.js';

describe('createDb', () => {
  let db;
  beforeEach(() => { db = createDb(':memory:'); });
  afterEach(() => { db.close(); });

  it('retorna null para personagem inexistente', () => {
    expect(db.getCharacter('nope')).toBeNull();
  });

  it('insere e lê um personagem', () => {
    db.upsertCharacter({ id: 'a1', name: 'Arsenal', data: { lvl: 3 }, html: '<form>x</form>', updatedAt: 1000 });
    expect(db.getCharacter('a1')).toEqual({
      id: 'a1', name: 'Arsenal', data: { lvl: 3 }, html: '<form>x</form>', updatedAt: 1000,
    });
  });

  it('upsert sobrescreve o registro existente', () => {
    db.upsertCharacter({ id: 'a1', name: 'Arsenal', data: { lvl: 3 }, updatedAt: 1000 });
    db.upsertCharacter({ id: 'a1', name: 'Arsenal', data: { lvl: 4 }, updatedAt: 2000 });
    expect(db.getCharacter('a1')).toEqual({
      id: 'a1', name: 'Arsenal', data: { lvl: 4 }, html: null, updatedAt: 2000,
    });
  });

  it('html é null quando não enviado', () => {
    db.upsertCharacter({ id: 'a2', name: 'Bardo', data: {}, updatedAt: 1 });
    expect(db.getCharacter('a2').html).toBeNull();
  });
});

describe('players', () => {
  let db;
  beforeEach(() => { db = createDb(':memory:'); });
  afterEach(() => { db.close(); });

  it('retorna null para token/character desconhecidos', () => {
    expect(db.getPlayerByCharacterId('nope')).toBeNull();
    expect(db.getActivePlayerByToken('nope')).toBeNull();
  });

  it('cria e lê um player por character e por token', () => {
    db.upsertPlayer({ characterId: 'a1', name: 'Arsenal', token: 't1', createdAt: 1000 });
    expect(db.getPlayerByCharacterId('a1')).toEqual({
      characterId: 'a1', name: 'Arsenal', token: 't1', createdAt: 1000, revoked: false,
    });
    expect(db.getActivePlayerByToken('t1')).toEqual({
      characterId: 'a1', name: 'Arsenal', token: 't1', createdAt: 1000, revoked: false,
    });
  });

  it('revoga: token deixa de resolver, flag vira true', () => {
    db.upsertPlayer({ characterId: 'a1', name: 'Arsenal', token: 't1', createdAt: 1000 });
    db.revokePlayer('a1');
    expect(db.getActivePlayerByToken('t1')).toBeNull();
    expect(db.getPlayerByCharacterId('a1').revoked).toBe(true);
  });

  it('re-publicar (upsert) reativa com token novo e mata o token antigo', () => {
    db.upsertPlayer({ characterId: 'a1', name: 'Arsenal', token: 't1', createdAt: 1000 });
    db.revokePlayer('a1');
    db.upsertPlayer({ characterId: 'a1', name: 'Arsenal', token: 't2', createdAt: 2000 });
    expect(db.getActivePlayerByToken('t1')).toBeNull();
    expect(db.getActivePlayerByToken('t2')).not.toBeNull();
    expect(db.getPlayerByCharacterId('a1').revoked).toBe(false);
  });

  it('deleteCharacter remove o snapshot', () => {
    db.upsertCharacter({ id: 'a1', name: 'Arsenal', data: { lvl: 1 }, updatedAt: 1 });
    db.deleteCharacter('a1');
    expect(db.getCharacter('a1')).toBeNull();
  });

  it('revokeAndDelete revoga o token e apaga o snapshot juntos', () => {
    db.upsertPlayer({ characterId: 'a1', name: 'Arsenal', token: 't1', createdAt: 1000 });
    db.upsertCharacter({ id: 'a1', name: 'Arsenal', data: { lvl: 1 }, updatedAt: 1 });
    db.revokeAndDelete('a1');
    expect(db.getActivePlayerByToken('t1')).toBeNull();
    expect(db.getCharacter('a1')).toBeNull();
  });
});
