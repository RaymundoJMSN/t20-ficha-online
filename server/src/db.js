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
    close() { sqlite.close(); },
  };
}
