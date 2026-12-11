// КітапханаOnline — HTTP сервері және REST API
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { db, hashPassword } = require('./db');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

const LOAN_DAYS = 14;      // кітапты беру мерзімі, күн
const HOLD_DAYS = 3;       // брондауды сақтау мерзімі, күн
const MAX_ACTIVE = 3;      // бір оқырмандағы белсенді кітаптар саны
const FINE_PER_DAY = 50;   // кешіктірілген әр күн үшін айыппұл, теңге

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 1e5) throw new HttpError(413, 'Сұраныс тым үлкен'); }
  try { return raw ? JSON.parse(raw) : {}; } catch { throw new HttpError(400, 'JSON қате'); }
}

function currentUser(req) {
  const m = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '');
  if (!m) return null;
  return db.prepare(`SELECT u.id, u.role, u.full_name, u.email, u.ticket FROM sessions s JOIN users u ON u.id = s.user_id
                     WHERE s.token = ? AND s.expires_at > datetime('now')`).get(m[1]) || null;
}

function need(user, ...roles) {
  if (!user) throw new HttpError(401, 'Жүйеге кіріңіз');
  if (roles.length && !roles.includes(user.role)) throw new HttpError(403, 'Бұл әрекетке рұқсат жоқ');
}

// Мерзімі өткен брондауларды автоматты түрде жою
function expireHolds() {
  db.prepare(`UPDATE loans SET status = 'cancelled' WHERE status = 'reserved'
              AND reserved_at < date('now','localtime','-${HOLD_DAYS} days')`).run();
}

// Кешіктірілген күндер мен айыппұлды есептеу
function withFine(l) {
  if (l.status !== 'issued' || !l.due_date) return { ...l, overdue: 0, fine: 0 };
  const days = Math.floor((Date.now() - new Date(l.due_date + 'T23:59:59').getTime()) / 86400000) + 1;
  const overdue = Math.max(0, days);
  return { ...l, overdue, fine: overdue * FINE_PER_DAY };
}

const BOOKS_SQL = `SELECT b.*, c.name AS category,
  b.copies - (SELECT COUNT(*) FROM loans l WHERE l.book_id = b.id AND l.status IN ('reserved','issued')) AS available
  FROM books b JOIN categories c ON c.id = b.category_id`;

const routes = {
  'POST /api/register': async (req) => {
    const { full_name, email, ticket, grp, password } = await readBody(req);
    if (!full_name || full_name.trim().length < 5) throw new HttpError(400, 'Аты-жөніңізді толық жазыңыз');
    if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email || '')) throw new HttpError(400, 'Электрондық пошта қате');
    if (!/^[А-ЯA-Z]-\d{5}$/.test(ticket || '')) throw new HttpError(400, 'Оқырман билеті Б-12345 форматында болуы керек');
    if (!password || password.length < 6) throw new HttpError(400, 'Құпиясөз кемінде 6 таңба');
    if (db.prepare('SELECT 1 FROM users WHERE email = ? OR ticket = ?').get(email.toLowerCase(), ticket)) throw new HttpError(409, 'Бұл пошта немесе билет тіркелген');
    const { hash, salt } = hashPassword(password);
    db.prepare(`INSERT INTO users (role, full_name, email, ticket, grp, pass_hash, salt) VALUES ('reader',?,?,?,?,?,?)`)
      .run(full_name.trim(), email.toLowerCase(), ticket, (grp || '').trim() || null, hash, salt);
    return { ok: true };
  },
  'POST /api/login': async (req, res) => {
    const { email, password } = await readBody(req);
    const u = db.prepare('SELECT * FROM users WHERE email = ?').get((email || '').toLowerCase());
    if (!u || hashPassword(password || '', u.salt).hash !== u.pass_hash) throw new HttpError(401, 'Пошта немесе құпиясөз қате');
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now','+7 days'))`).run(token, u.id);
    res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`);
    return { id: u.id, role: u.role, full_name: u.full_name };
  },
  'POST /api/logout': async (req, res) => {
    const m = /sid=([a-f0-9]{64})/.exec(req.headers.cookie || '');
    if (m) db.prepare('DELETE FROM sessions WHERE token = ?').run(m[1]);
    res.setHeader('Set-Cookie', 'sid=; Path=/; Max-Age=0');
    return { ok: true };
  },
  'GET /api/me': async (req, res, user) => user,
  'GET /api/categories': async () => db.prepare('SELECT * FROM categories ORDER BY name').all(),
  'GET /api/books': async (req, res, user, q) => {
    const cat = q.get('category');
    const text = (q.get('q') || '').trim().toLowerCase();
    const list = db.prepare(`${BOOKS_SQL} WHERE (? IS NULL OR b.category_id = ?) ORDER BY b.title`).all(cat, cat);
    // SQLite LOWER() кириллицамен жұмыс істемейді, сондықтан іздеу JavaScript-те
    return text ? list.filter((b) => (b.title + ' ' + b.author).toLowerCase().includes(text)) : list;
  },
  'POST /api/loans': async (req, res, user) => {
    need(user, 'reader');
    const { book_id } = await readBody(req);
    const book = db.prepare(`${BOOKS_SQL} WHERE b.id = ?`).get(book_id);
    if (!book) throw new HttpError(404, 'Кітап табылмады');
    if (book.available < 1) throw new HttpError(409, 'Қазір бос дана жоқ');
    const mine = db.prepare(`SELECT * FROM loans WHERE user_id = ? AND status IN ('reserved','issued')`).all(user.id).map(withFine);
    if (mine.some((l) => l.overdue > 0)) throw new HttpError(409, 'Алдымен мерзімі өткен кітапты қайтарыңыз');
    if (mine.length >= MAX_ACTIVE) throw new HttpError(409, `Бір мезгілде ${MAX_ACTIVE} кітаптан артық алуға болмайды`);
    try {
      const r = db.prepare('INSERT INTO loans (user_id, book_id) VALUES (?, ?)').run(user.id, book_id);
      return { id: Number(r.lastInsertRowid) };
    } catch { throw new HttpError(409, 'Бұл кітап сізде бар немесе брондалған'); }
  },
  'GET /api/loans/my': async (req, res, user) => {
    need(user, 'reader');
    return db.prepare(`SELECT l.*, b.title, b.author, b.shelf FROM loans l JOIN books b ON b.id = l.book_id
      WHERE l.user_id = ? ORDER BY l.id DESC`).all(user.id).map(withFine);
  },
  'POST /api/loans/cancel': async (req, res, user) => {
    need(user, 'reader');
    const { id } = await readBody(req);
    const r = db.prepare(`UPDATE loans SET status = 'cancelled' WHERE id = ? AND user_id = ? AND status = 'reserved'`).run(id, user.id);
    if (!r.changes) throw new HttpError(404, 'Брондау табылмады');
    return { ok: true };
  },
  'GET /api/lib/loans': async (req, res, user, q) => {
    need(user, 'librarian', 'admin');
    const status = q.get('status') || 'reserved';
    const text = (q.get('q') || '').trim().toLowerCase();
    const list = db.prepare(`SELECT l.*, b.title, b.author, b.shelf, u.full_name AS reader, u.ticket, u.grp
      FROM loans l JOIN books b ON b.id = l.book_id JOIN users u ON u.id = l.user_id
      WHERE l.status = ? ORDER BY COALESCE(l.due_date, l.reserved_at)`).all(status === 'overdue' ? 'issued' : status).map(withFine)
      .filter((l) => status !== 'overdue' || l.overdue > 0);
    return text ? list.filter((l) => (l.reader + ' ' + l.ticket + ' ' + l.title).toLowerCase().includes(text)) : list;
  },
  'POST /api/lib/issue': async (req, res, user) => {
    need(user, 'librarian', 'admin');
    const { id } = await readBody(req);
    const r = db.prepare(`UPDATE loans SET status = 'issued', issued_at = date('now','localtime'),
      due_date = date('now','localtime','+${LOAN_DAYS} days') WHERE id = ? AND status = 'reserved'`).run(id);
    if (!r.changes) throw new HttpError(404, 'Брондау табылмады');
    return { ok: true };
  },
  'POST /api/lib/return': async (req, res, user) => {
    need(user, 'librarian', 'admin');
    const { id } = await readBody(req);
    const loan = db.prepare(`SELECT * FROM loans WHERE id = ? AND status = 'issued'`).get(id);
    if (!loan) throw new HttpError(404, 'Берілген кітап табылмады');
    db.prepare(`UPDATE loans SET status = 'returned', returned_at = date('now','localtime') WHERE id = ?`).run(id);
    return { ok: true, fine: withFine(loan).fine };
  },
  'POST /api/lib/books': async (req, res, user) => {
    need(user, 'librarian', 'admin');
    const { title, author, year, isbn, category_id, copies, shelf } = await readBody(req);
    if (!title || !author || !category_id) throw new HttpError(400, 'Атауын, авторын және санатын толтырыңыз');
    if (!(Number(copies) >= 1)) throw new HttpError(400, 'Даналар саны кемінде 1');
    try {
      const r = db.prepare('INSERT INTO books (title, author, year, isbn, category_id, copies, shelf) VALUES (?,?,?,?,?,?,?)')
        .run(title.trim(), author.trim(), Number(year) || null, (isbn || '').trim() || null, category_id, Number(copies), (shelf || '').trim() || null);
      return { id: Number(r.lastInsertRowid) };
    } catch { throw new HttpError(409, 'Бұл ISBN бұрын енгізілген'); }
  },
  'GET /api/admin/stats': async (req, res, user) => {
    need(user, 'admin');
    const one = (sql) => db.prepare(sql).get().n;
    const issued = db.prepare(`SELECT * FROM loans WHERE status = 'issued'`).all().map(withFine);
    return {
      readers: one(`SELECT COUNT(*) n FROM users WHERE role = 'reader'`),
      books: one('SELECT COALESCE(SUM(copies), 0) n FROM books'),
      titles: one('SELECT COUNT(*) n FROM books'),
      issued: issued.length,
      overdue: issued.filter((l) => l.overdue > 0).length,
      fines: issued.reduce((s, l) => s + l.fine, 0),
      reserved: one(`SELECT COUNT(*) n FROM loans WHERE status = 'reserved'`),
      byCategory: db.prepare(`SELECT c.name, COUNT(l.id) AS n FROM categories c LEFT JOIN books b ON b.category_id = c.id
        LEFT JOIN loans l ON l.book_id = b.id AND l.status <> 'cancelled' GROUP BY c.id ORDER BY n DESC`).all(),
      top: db.prepare(`SELECT b.title, COUNT(l.id) AS n FROM loans l JOIN books b ON b.id = l.book_id
        WHERE l.status <> 'cancelled' GROUP BY b.id ORDER BY n DESC, b.title LIMIT 5`).all(),
    };
  },
};

async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    const route = routes[`${req.method} ${url.pathname}`];
    if (!route) return send(res, 404, { error: 'Табылмады' });
    try {
      expireHolds();
      send(res, 200, await route(req, res, currentUser(req), url.searchParams));
    } catch (e) {
      send(res, e.status || 500, { error: e.status ? e.message : 'Сервер қатесі' });
      if (!e.status) console.error(e);
    }
    return;
  }
  const file = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

module.exports = handler;

// Жергілікті іске қосу: node server.js
if (require.main === module) {
  http.createServer(handler).listen(PORT, () => console.log(`КітапханаOnline: http://localhost:${PORT}`));
}
