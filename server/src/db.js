import { DatabaseSync } from 'node:sqlite';

export function createDb(path = ':memory:') {
  const sqlite = new DatabaseSync(path);
  sqlite.exec('PRAGMA journal_mode = WAL');
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS characters (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      data TEXT NOT NULL,
      html TEXT,
      updated_at INTEGER NOT NULL
    );
  `);
  try { sqlite.exec('ALTER TABLE characters ADD COLUMN html TEXT'); } catch { /* coluna já existe */ }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS players (
      character_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      token TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0
    );
  `);

  // Criador de ficha (site /criar): personagens em construção e a ficha final,
  // por jogador (nome, sem senha — mesmo padrão dos outros sites do Ray).
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS criador (
      id TEXT PRIMARY KEY,
      jogador TEXT NOT NULL,
      nome TEXT NOT NULL,
      resumo TEXT NOT NULL DEFAULT '',
      estado TEXT NOT NULL,
      passo TEXT,
      ficha TEXT,
      criado_em INTEGER NOT NULL,
      atualizado_em INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS criador_jogador ON criador (jogador);
  `);
  const listarCriadorStmt = sqlite.prepare(
    `SELECT id, nome, resumo, passo, (ficha IS NOT NULL) AS tem_ficha, atualizado_em
       FROM criador WHERE jogador = ? ORDER BY atualizado_em DESC`
  );
  const getCriadorStmt = sqlite.prepare(`SELECT * FROM criador WHERE id = ?`);
  const upsertCriadorStmt = sqlite.prepare(`
    INSERT INTO criador (id, jogador, nome, resumo, estado, passo, ficha, criado_em, atualizado_em)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      jogador = excluded.jogador,
      nome = excluded.nome,
      resumo = excluded.resumo,
      estado = excluded.estado,
      passo = excluded.passo,
      ficha = COALESCE(excluded.ficha, criador.ficha),
      atualizado_em = excluded.atualizado_em;
  `);
  const deleteCriadorStmt = sqlite.prepare(`DELETE FROM criador WHERE id = ?`);

  const upsertStmt = sqlite.prepare(`
    INSERT INTO characters (id, name, data, html, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      data = excluded.data,
      html = excluded.html,
      updated_at = excluded.updated_at;
  `);
  const getStmt = sqlite.prepare(
    `SELECT id, name, data, html, updated_at FROM characters WHERE id = ?`
  );

  const upsertPlayerStmt = sqlite.prepare(`
    INSERT INTO players (character_id, name, token, created_at, revoked)
    VALUES (?, ?, ?, ?, 0)
    ON CONFLICT(character_id) DO UPDATE SET
      name = excluded.name,
      token = excluded.token,
      revoked = 0;
  `);
  const getPlayerByCharStmt = sqlite.prepare(
    `SELECT character_id, name, token, created_at, revoked FROM players WHERE character_id = ?`
  );
  const getPlayerByTokenStmt = sqlite.prepare(
    `SELECT character_id, name, token, created_at, revoked FROM players WHERE token = ? AND revoked = 0`
  );
  const revokePlayerStmt = sqlite.prepare(`UPDATE players SET revoked = 1 WHERE character_id = ?`);
  const deleteCharStmt = sqlite.prepare(`DELETE FROM characters WHERE id = ?`);

  function mapPlayer(row) {
    if (!row) return null;
    return {
      characterId: row.character_id,
      name: row.name,
      token: row.token,
      createdAt: row.created_at,
      revoked: !!row.revoked,
    };
  }

  return {
    upsertCharacter({ id, name, data, html = null, updatedAt }) {
      upsertStmt.run(id, name, JSON.stringify(data), html, updatedAt);
    },
    getCharacter(id) {
      const row = getStmt.get(id);
      if (!row) return null;
      return {
        id: row.id,
        name: row.name,
        data: JSON.parse(row.data),
        html: row.html ?? null,
        updatedAt: row.updated_at,
      };
    },
    upsertPlayer({ characterId, name, token, createdAt }) {
      upsertPlayerStmt.run(characterId, name, token, createdAt);
    },
    getPlayerByCharacterId(characterId) {
      return mapPlayer(getPlayerByCharStmt.get(characterId));
    },
    getActivePlayerByToken(token) {
      return mapPlayer(getPlayerByTokenStmt.get(token));
    },
    revokePlayer(characterId) {
      revokePlayerStmt.run(characterId);
    },
    deleteCharacter(id) {
      deleteCharStmt.run(id);
    },
    revokeAndDelete(characterId) {
      sqlite.exec('BEGIN');
      try {
        revokePlayerStmt.run(characterId);
        deleteCharStmt.run(characterId);
        sqlite.exec('COMMIT');
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
    listarCriador(jogador) {
      return listarCriadorStmt.all(jogador).map((r) => ({
        id: r.id, nome: r.nome, resumo: r.resumo, passo: r.passo,
        temFicha: Boolean(r.tem_ficha), atualizadoEm: r.atualizado_em,
      }));
    },
    getCriador(id) {
      const r = getCriadorStmt.get(id);
      return r ? {
        id: r.id, jogador: r.jogador, nome: r.nome, resumo: r.resumo, estado: r.estado,
        passo: r.passo, ficha: r.ficha, criadoEm: r.criado_em, atualizadoEm: r.atualizado_em,
      } : null;
    },
    upsertCriador({ id, jogador, nome, resumo, estado, passo, ficha, agora }) {
      upsertCriadorStmt.run(id, jogador, nome, resumo, estado, passo ?? null, ficha ?? null, agora, agora);
    },
    deleteCriador(id) {
      deleteCriadorStmt.run(id);
    },
    close() { sqlite.close(); },
  };
}
