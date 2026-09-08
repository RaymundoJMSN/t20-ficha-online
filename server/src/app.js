import express from 'express';
import cors from 'cors';
import { timingSafeEqual, randomBytes } from 'node:crypto';
import http from 'node:http';

// Busca um asset do Foundry (mesmo PC) para embutir no ícone PWA. SVG usado como ícone de app
// NÃO carrega imagem externa (segurança) — por isso embutimos o token em base64.
function defaultFetchAsset(baseUrl) {
  return (assetPath) => new Promise((resolve, reject) => {
    const url = baseUrl.replace(/\/+$/, '') + '/' + String(assetPath).replace(/^\/+/, '');
    http.get(url, (r) => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error('status ' + r.statusCode)); }
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => resolve(Buffer.concat(chunks)));
    }).on('error', reject);
  });
}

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
  sse = { broadcast() {}, subscribe() {}, count() { return 0; } },
  foundryAssetUrl = process.env.FOUNDRY_ASSET_URL || 'http://127.0.0.1:30000',
  fetchAsset = defaultFetchAsset(foundryAssetUrl) }) {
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

  // Ícone PWA: token centrado com padding sobre fundo escuro arredondado, em SVG. O token é
  // EMBUTIDO em base64 (ícone de app não carrega imagem externa -> senão fica preto). O padding
  // garante que a máscara redonda do iOS/Android corte o fundo, não a arte.
  app.get('/api/icon', async (req, res) => {
    const token = typeof req.query.t === 'string' ? req.query.t : getBearerToken(req);
    if (!token) return res.status(401).json({ error: 'missing token' });
    const player = db.getActivePlayerByToken(token);
    if (!player) return res.status(401).json({ error: 'invalid token' });
    const character = db.getCharacter(player.characterId);
    if (!character) return res.status(404).json({ error: 'not synced yet' });

    const data = character.data || {};
    const rawIcon = String(data?.prototypeToken?.texture?.src || data?.img || 'ui/parchment.jpg').replace(/^\/+/, '');

    let image = '';
    try {
      const buf = await fetchAsset(rawIcon);
      const ext = (rawIcon.split('.').pop() || '').toLowerCase();
      const mime = ext === 'png' ? 'image/png' : (ext === 'jpg' || ext === 'jpeg') ? 'image/jpeg' : 'image/webp';
      const dataUri = `data:${mime};base64,${buf.toString('base64')}`;
      image = `<image href="${dataUri}" x="56" y="56" width="400" height="400" preserveAspectRatio="xMidYMid slice"/>`;
    } catch (err) {
      console.warn('t20 | icon: falha ao buscar token, ícone só com fundo', err?.message);
    }

    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">'
      + '<rect width="512" height="512" rx="80" fill="#1b1b1b"/>'
      + image
      + '</svg>';
    res.type('image/svg+xml');
    res.set('Cache-Control', 'no-cache');
    res.send(svg);
  });

  // ── Criador de ficha (site /criar): personagens salvos por jogador ──────────
  // Sem senha, de propósito (como o data-rpg): o nome é a chave. Um jogador só
  // vê e mexe nos próprios; o id vem do site (aleatório, [A-Za-z0-9_-]).
  const jogadorDe = (req) => String(req.query.jogador ?? req.body?.jogador ?? '').trim().slice(0, 60);
  const idValido = (id) => /^[A-Za-z0-9_-]{4,40}$/.test(String(id));

  app.get('/api/criador/personagens', (req, res) => {
    const jogador = jogadorDe(req);
    if (!jogador) return res.status(400).json({ error: 'jogador obrigatório' });
    return res.json(db.listarCriador(jogador));
  });

  app.get('/api/criador/personagens/:id', (req, res) => {
    const p = idValido(req.params.id) ? db.getCriador(req.params.id) : null;
    if (!p || p.jogador !== jogadorDe(req)) return res.status(404).json({ error: 'não encontrado' });
    return res.json(p);
  });

  app.put('/api/criador/personagens/:id', (req, res) => {
    const jogador = jogadorDe(req);
    const id = req.params.id;
    const { nome, resumo, estado, passo, ficha } = req.body ?? {};
    if (!jogador || !estado) return res.status(400).json({ error: 'jogador e estado obrigatórios' });
    if (!idValido(id)) return res.status(400).json({ error: 'id inválido' });
    const existente = db.getCriador(id);
    if (existente && existente.jogador !== jogador) return res.status(403).json({ error: 'personagem de outro jogador' });
    const texto = (v) => (v == null ? null : typeof v === 'string' ? v : JSON.stringify(v));
    db.upsertCriador({
      id, jogador,
      nome: String(nome || 'Sem nome').slice(0, 80),
      resumo: String(resumo ?? '').slice(0, 200),
      estado: texto(estado),
      passo: passo ? String(passo).slice(0, 40) : null,
      ficha: texto(ficha),
      agora: Date.now(),
    });
    return res.json({ ok: true, id });
  });

  app.delete('/api/criador/personagens/:id', (req, res) => {
    const p = idValido(req.params.id) ? db.getCriador(req.params.id) : null;
    if (!p || p.jogador !== jogadorDe(req)) return res.status(404).json({ error: 'não encontrado' });
    db.deleteCriador(p.id);
    return res.json({ ok: true });
  });

  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });

  return app;
}
