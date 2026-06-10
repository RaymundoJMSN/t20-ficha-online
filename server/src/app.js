import express from 'express';
import cors from 'cors';

export function createApp({ db, syncSecret, allowedOrigin }) {
  const app = express();
  app.use(cors({ origin: allowedOrigin || true }));
  app.use(express.json({ limit: '5mb' }));

  app.post('/api/sync', (req, res) => {
    const secret = req.get('x-sync-secret');
    if (!syncSecret || secret !== syncSecret) {
      return res.status(401).json({ error: 'invalid secret' });
    }
    const { characterId, name, data } = req.body ?? {};
    if (!characterId || !name || data === undefined) {
      return res.status(400).json({ error: 'missing fields' });
    }
    db.upsertCharacter({ id: characterId, name, data, updatedAt: Date.now() });
    return res.json({ ok: true });
  });

  app.get('/api/characters/:id', (req, res) => {
    const character = db.getCharacter(req.params.id);
    if (!character) return res.status(404).json({ error: 'not found' });
    return res.json(character);
  });

  return app;
}
