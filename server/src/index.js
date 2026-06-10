import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb } from './db.js';
import { createApp } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const db = createDb(process.env.DB_PATH || path.join(__dirname, '..', 'data.sqlite'));
const app = createApp({
  db,
  syncSecret: process.env.SYNC_SECRET,
  allowedOrigin: process.env.ALLOWED_ORIGIN,
});

app.use(express.static(path.join(__dirname, '..', 'public')));

const port = Number(process.env.PORT || 8731);
app.listen(port, () => {
  console.log(`t20-ficha-online | serviço ouvindo na porta ${port}`);
});
