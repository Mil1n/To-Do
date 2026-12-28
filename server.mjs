import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sanitizeData } from './tasks.js';
import { STUDIO_VERSION } from './studio-state.js';

const derive = promisify(scrypt);
const hash = value => createHash('sha256').update(value).digest('hex');
const lifetime = 60 * 60 * 24 * 14;
const bodyLimit = 4 * 1024 * 1024;
const assets = new Set([
  'index.html', 'styles.css', 'icon.svg', 'landscape.svg', 'manifest.webmanifest',
  'service-worker.js', 'main.js', 'planner.js', 'focus.js', 'tasks.js',
  'storage.js', 'render.js', 'icons.js',
  'studio-state.js', 'studio-shell.js', 'studio-shell.css',
  'studio-board.js', 'studio-board.css', 'studio-week.js', 'studio-week.css',
  'studio-projects.js', 'studio-projects.css', 'studio-templates.js', 'studio-templates.css',
  'studio-review.js', 'studio-review.css',
]);
const mime = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', svg: 'image/svg+xml', webmanifest: 'application/manifest+json',
};

function error(status, message) {
  return Object.assign(new Error(message), { status });
}

async function parseBody(req, limit) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw error(415, 'Ожидался JSON.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw error(413, 'Превышен размер запроса.');
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || typeof data !== 'object') throw new Error();
    return data;
  } catch {
    throw error(400, 'Не удалось прочитать JSON.');
  }
}

export function createApp(filename, publicOrigin = '') {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      name TEXT PRIMARY KEY, salt TEXT NOT NULL, digest BLOB NOT NULL,
      version INTEGER NOT NULL DEFAULT 0, payload TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, name TEXT NOT NULL REFERENCES users(name), expires INTEGER NOT NULL
    );
  `);
  const attempts = new Map();
  function limitAuth(ip) {
    const now = Date.now();
    for (const [key, record] of attempts) {
      if (record.until <= now) attempts.delete(key);
    }
    const record = attempts.get(ip) || { count: 0, until: now + 60000 };
    if (++record.count > 20) throw error(429, 'Слишком много попыток. Подождите минуту.');
    attempts.set(ip, record);
  }

  async function handle(req, res) {
    const path = new URL(req.url, 'http://localhost').pathname;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    if (!path.startsWith('/api/')) {
      const file = path === '/' ? 'index.html' : path.slice(1);
      if (!assets.has(file) || !['GET', 'HEAD'].includes(req.method)) throw error(404, 'Нет такой страницы.');
      const bytes = await readFile(new URL(file, import.meta.url));
      res.setHeader('Content-Type', mime[file.split('.').at(-1)]);
      res.setHeader('Cache-Control', 'no-cache');
      return res.end(bytes);
    }

    const reply = data => {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(data));
    };
    const origin = publicOrigin || 'http://' + req.headers.host;
    if ((req.headers.origin && req.headers.origin !== origin)
        || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')
        || req.headers['x-todo'] !== '1') throw error(403, 'Запрос с другого сайта запрещён.');
    const cookie = (token, age) => {
      const secure = origin.startsWith('https://') ? '; Secure' : '';
      res.setHeader('Set-Cookie', 'todo_session=' + token + '; Path=/api; Max-Age=' + age +
        '; HttpOnly; SameSite=Strict' + secure);
    };
    const token = req.headers.cookie?.match(/(?:^|;\s*)todo_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    const previous = hash(token || '');
    const route = req.method + ' ' + path;
    if (route === 'POST /api/login' || route === 'POST /api/register') {
      limitAuth(req.socket.remoteAddress);
      const { name, password } = await parseBody(req, 2048);
      if (typeof name !== 'string' || !/^[a-z0-9_-]{3,32}$/.test(name)
        || typeof password !== 'string' || password.length < 10 || password.length > 128) {
        throw error(400, 'Логин от 3 до 32 символов (a–z, цифры, _ и -), пароль от 10 до 128 символов.');
      }
      const user = db.prepare('SELECT salt, digest FROM users WHERE name = ?').get(name);
      const salt = user?.salt || randomBytes(16).toString('hex');
      const digest = await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
      if (route === 'POST /api/register') {
        const created = db.prepare('INSERT OR IGNORE INTO users (name, salt, digest) VALUES (?, ?, ?)')
          .run(name, salt, digest);
        if (!created.changes) throw error(409, 'Такой логин уже занят.');
      } else if (!user || !timingSafeEqual(digest, user.digest)) {
        throw error(401, 'Неверный логин или пароль.');
      }
      db.prepare('DELETE FROM sessions WHERE token = ? OR expires <= ?').run(previous, Date.now());
      const session = randomBytes(32).toString('hex');
      db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hash(session), name, Date.now() + lifetime * 1000);
      cookie(session, lifetime);
      return reply({ name });
    }
    if (route === 'POST /api/logout') {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(previous);
      cookie('', 0);
      return reply({ ok: true });
    }
    const session = db.prepare('SELECT name FROM sessions WHERE token = ? AND expires > ?').get(previous, Date.now());
    if (!session) throw error(401, 'Войдите в аккаунт ещё раз.');
    if (route === 'GET /api/data') {
      const { name, version, payload } = db.prepare('SELECT name, version, payload FROM users WHERE name = ?')
        .get(session.name);
      return reply({ name, version, data: JSON.parse(payload), studioVersion: STUDIO_VERSION });
    }
    if (route === 'PUT /api/data') {
      const { name, version, data } = await parseBody(req, bodyLimit);
      if (name !== session.name) throw error(403, 'Аккаунт изменился. Войдите заново.');
      if (!Number.isSafeInteger(version) || version < 0 || !Array.isArray(data?.tasks)) {
        throw error(400, 'Некорректная версия или список задач.');
      }
      let payload;
      try {
        let candidate = data;
        // An older client can still edit tasks. It must not erase newly
        // introduced Studio metadata just because it never received that field.
        // The conditional revision update below still rejects stale writes.
        if (!Object.hasOwn(data, 'studio')) {
          const prior = db.prepare('SELECT version,payload FROM users WHERE name=?').get(name);
          if (prior?.version === version && prior.payload) {
            const previous = JSON.parse(prior.payload);
            if (previous?.studio !== undefined) candidate = { ...data, studio: previous.studio };
          }
        }
        payload = JSON.stringify(sanitizeData(candidate));
      } catch {
        throw error(400, 'Некорректный формат данных.');
      }
      if (Buffer.byteLength(payload) > bodyLimit - 1024) throw error(413, 'Максимальный размер списка — 4 МБ.');
      const updated = db.prepare('UPDATE users SET payload = ?, version = version + 1 WHERE name = ? AND version = ?')
        .run(payload, name, version);
      if (!updated.changes) throw error(409, 'Список изменился на другом устройстве.');
      return reply({ version: version + 1, studioVersion: STUDIO_VERSION });
    }
    throw error(404, 'Нет такого запроса.');
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(err => {
      if (res.headersSent) return res.destroy();
      res.writeHead(err.status || 500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.status ? err.message : 'Ошибка сервера.' }));
    });
  });
  server.on('close', () => db.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.env.TODO_DIR || join(homedir(), '.local', 'share', 'milin-todo');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const port = Number(process.env.PORT || 4173);
  const host = process.env.HOST || '127.0.0.1';
  const origin = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN).origin : '';
  createApp(join(dir, 'todo.sqlite'), origin).listen(port, host, () => {
    console.log('To-Do · ' + (origin || 'http://' + host + ':' + port));
  });
}
