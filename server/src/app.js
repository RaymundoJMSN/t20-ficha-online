import express from 'express';
import cors from 'cors';
import { timingSafeEqual } from 'node:crypto';

function safeCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length === 0 || b.length === 0) {
    return false;
  }
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function createApp({ db, syncSecret, allowedOrigin }) {
  const app = express();
  app.use(cors({ origin: allowedOrigin || true }));
  app.use(express.json({ limit: '5mb' }));

  app.post('/api/sync', (req, res) => {
    const secret = req.get('x-sync-secret');
    if (!safeCompare(syncSecret, secret)) {
      return res.status(401).json({ error: 'invalid secret' });
    }
    const { characterId, name, data } = req.body ?? {};
    if (!characterId || !name || data === undefined) {
      return res.status(400).json({ error: 'missing fields' });
    }
    try {
      db.upsertCharacter({ id: characterId, name, data, updatedAt: Date.now() });
      return res.json({ ok: true });
    } catch (err) {
      console.error('upsertCharacter failed', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });

  app.get('/api/characters/:id', (req, res) => {
    try {
      const character = db.getCharacter(req.params.id);
      if (!character) return res.status(404).json({ error: 'not found' });
      return res.json(character);
    } catch (err) {
      console.error('getCharacter failed', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });

  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });

  return app;
}
