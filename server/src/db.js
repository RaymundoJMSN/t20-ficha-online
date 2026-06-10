import { DatabaseSync } from 'node:sqlite';

export function createDb(path = ':memory:') {
  const sqlite = new DatabaseSync(path);
  sqlite.exec('PRAGMA journal_mode = WAL');
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS characters (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      data TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  const upsertStmt = sqlite.prepare(`
    INSERT INTO characters (id, name, data, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      data = excluded.data,
      updated_at = excluded.updated_at;
  `);
  const getStmt = sqlite.prepare(
    `SELECT id, name, data, updated_at FROM characters WHERE id = ?`
  );

  return {
    upsertCharacter({ id, name, data, updatedAt }) {
      upsertStmt.run(id, name, JSON.stringify(data), updatedAt);
    },
    getCharacter(id) {
      const row = getStmt.get(id);
      if (!row) return null;
      return {
        id: row.id,
        name: row.name,
        data: JSON.parse(row.data),
        updatedAt: row.updated_at,
      };
    },
    close() { sqlite.close(); },
    raw: sqlite,
  };
}
