import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb } from './db.js';
import { createApp } from './app.js';
import { createSseHub } from './sse.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

if (!process.env.SYNC_SECRET) {
  console.error('SYNC_SECRET não definido — recusando iniciar. Configure o .env.');
  process.exit(1);
}

const parsedPort = Number.parseInt(process.env.PORT ?? '', 10);
const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 8731;

// Liga só no loopback: apenas o Caddy (mesmo PC) acessa. Sobrescreva com
// BIND_HOST=0.0.0.0 se algum dia precisar expor na LAN.
const host = process.env.BIND_HOST || '127.0.0.1';

const db = createDb(process.env.DB_PATH || path.join(__dirname, '..', 'data.sqlite'));
const sse = createSseHub();
const app = createApp({
  db,
  syncSecret: process.env.SYNC_SECRET,
  allowedOrigin: process.env.ALLOWED_ORIGIN,
  sse,
});

app.use(express.static(path.join(__dirname, '..', 'public')));

app.listen(port, host, () => {
  console.log(`t20-ficha-online | serviço ouvindo em ${host}:${port}`);
});
