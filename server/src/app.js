import express from 'express';
import cors from 'cors';
import { timingSafeEqual, randomBytes } from 'node:crypto';

function safeCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length === 0 || b.length === 0) {
    return false;
  }
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

function defaultMakeToken() {
  return randomBytes(32).toString('hex');
}

function getBearerToken(req) {
  const header = req.get('authorization') ?? '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function createApp({ db, syncSecret, allowedOrigin, makeToken = defaultMakeToken,
  sse = { broadcast() {}, subscribe() {}, count() { return 0; } } }) {
  const app = express();
  app.use(cors({ origin: allowedOrigin || true }));
  app.use(express.json({ limit: '10mb' }));

  app.post('/api/sync', (req, res) => {
    const secret = req.get('x-sync-secret');
    if (!safeCompare(syncSecret, secret)) {
      return res.status(401).json({ error: 'invalid secret' });
    }
    const { characterId, name, data, html } = req.body ?? {};
    if (!characterId || !name || data === undefined) {
      return res.status(400).json({ error: 'missing fields' });
    }
    try {
      db.upsertCharacter({ id: characterId, name, data, html: html ?? null, updatedAt: Date.now() });
      sse.broadcast(characterId);
      return res.json({ ok: true });
    } catch (err) {
      console.error('upsertCharacter failed', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });

  app.post('/api/players', (req, res) => {
    const secret = req.get('x-sync-secret');
    if (!safeCompare(syncSecret, secret)) {
      return res.status(401).json({ error: 'invalid secret' });
    }
    const { characterId, name } = req.body ?? {};
    if (!characterId || !name) {
      return res.status(400).json({ error: 'missing fields' });
    }
    try {
      const existing = db.getPlayerByCharacterId(characterId);
      if (existing && !existing.revoked) {
        if (existing.name !== name) {
          db.upsertPlayer({ characterId, name, token: existing.token, createdAt: existing.createdAt });
        }
        return res.json({ characterId, name, token: existing.token });
      }
      const token = makeToken();
      db.upsertPlayer({ characterId, name, token, createdAt: Date.now() });
      return res.json({ characterId, name, token });
    } catch (err) {
      console.error('createPlayer failed', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });

  app.delete('/api/players/:characterId', (req, res) => {
    const secret = req.get('x-sync-secret');
    if (!safeCompare(syncSecret, secret)) {
      return res.status(401).json({ error: 'invalid secret' });
    }
    try {
      db.revokeAndDelete(req.params.characterId);
      return res.json({ ok: true });
    } catch (err) {
      console.error('deletePlayer failed', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });

  app.get('/api/sheet', (req, res) => {
    const token = getBearerToken(req);
    if (!token) return res.status(401).json({ error: 'missing token' });
    try {
      const player = db.getActivePlayerByToken(token);
      if (!player) return res.status(401).json({ error: 'invalid token' });
      const character = db.getCharacter(player.characterId);
      if (!character) return res.status(404).json({ error: 'not synced yet' });
      return res.json(character);
    } catch (err) {
      console.error('getSheet failed', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });

  app.get('/api/stream', (req, res) => {
    const token = getBearerToken(req) || (typeof req.query.t === 'string' ? req.query.t : null);
    if (!token) return res.status(401).json({ error: 'missing token' });
    const player = db.getActivePlayerByToken(token);
    if (!player) return res.status(401).json({ error: 'invalid token' });
    req.socket.setTimeout(0);
    res.setHeader('Connection', 'keep-alive');
    sse.subscribe(player.characterId, res);
    const ping = setInterval(() => { try { res.write(':ping\n\n'); } catch {} }, 25000);
    res.on('close', () => clearInterval(ping));
  });

  app.get('/api/manifest', (req, res) => {
    const token = typeof req.query.t === 'string' ? req.query.t : getBearerToken(req);
    if (!token) return res.status(401).json({ error: 'missing token' });
    const player = db.getActivePlayerByToken(token);
    if (!player) return res.status(401).json({ error: 'invalid token' });
    const character = db.getCharacter(player.characterId);
    if (!character) return res.status(404).json({ error: 'not synced yet' });

    const fullName = character.name || 'Ficha';
    const shortName = fullName.trim().split(/\s+/)[0] || 'Ficha';
    const data = character.data || {};
    const rawIcon = data?.prototypeToken?.texture?.src || data?.img || 'ui/parchment.jpg';
    const iconSrc = '/' + String(rawIcon).replace(/^\/+/, '');

    res.type('application/manifest+json');
    res.json({
      name: fullName,
      short_name: shortName,
      start_url: '/?t=' + encodeURIComponent(token),
      scope: '/',
      display: 'standalone',
      orientation: 'portrait',
      background_color: '#1b1b1b',
      theme_color: '#1b1b1b',
      // Ícone gerado com padding (/api/icon) — o recorte circular do SO corta o fundo, não a arte.
      icons: [
        { src: '/api/icon?t=' + encodeURIComponent(token), sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
      ],
    });
  });

  // Ícone PWA com padding: token centrado (safe zone ~75%) sobre fundo escuro arredondado, em SVG.
  // Evita que a máscara circular do iOS/Android corte a arte do token.
  app.get('/api/icon', (req, res) => {
    const token = typeof req.query.t === 'string' ? req.query.t : getBearerToken(req);
    if (!token) return res.status(401).json({ error: 'missing token' });
    const player = db.getActivePlayerByToken(token);
    if (!player) return res.status(401).json({ error: 'invalid token' });
    const character = db.getCharacter(player.characterId);
    if (!character) return res.status(404).json({ error: 'not synced yet' });

    const data = character.data || {};
    const rawIcon = data?.prototypeToken?.texture?.src || data?.img || 'ui/parchment.jpg';
    const iconSrc = ('/' + String(rawIcon).replace(/^\/+/, ''))
      .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">'
      + '<rect width="512" height="512" rx="80" fill="#1b1b1b"/>'
      + `<image href="${iconSrc}" x="72" y="72" width="368" height="368" preserveAspectRatio="xMidYMid meet"/>`
      + '</svg>';
    res.type('image/svg+xml');
    res.set('Cache-Control', 'no-cache');
    res.send(svg);
  });

  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });

  return app;
}
