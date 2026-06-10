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
    db.upsertCharacter({ id: 'a1', name: 'Arsenal', data: { lvl: 3 }, updatedAt: 1000 });
    expect(db.getCharacter('a1')).toEqual({
      id: 'a1', name: 'Arsenal', data: { lvl: 3 }, updatedAt: 1000,
    });
  });

  it('upsert sobrescreve o registro existente', () => {
    db.upsertCharacter({ id: 'a1', name: 'Arsenal', data: { lvl: 3 }, updatedAt: 1000 });
    db.upsertCharacter({ id: 'a1', name: 'Arsenal', data: { lvl: 4 }, updatedAt: 2000 });
    expect(db.getCharacter('a1')).toEqual({
      id: 'a1', name: 'Arsenal', data: { lvl: 4 }, updatedAt: 2000,
    });
  });
});
