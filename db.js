// Деректер қорын құру және бастапқы деректермен толтыру
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');

// Vercel-де тек /tmp каталогына жазуға болады
const db = new DatabaseSync(process.env.DB_FILE || (process.env.VERCEL ? '/tmp/kitaphana.db' : __dirname + '/kitaphana.db'));
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL CHECK (role IN ('reader','librarian','admin')),
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  ticket TEXT UNIQUE,
  grp TEXT,
  pass_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  year INTEGER,
  isbn TEXT UNIQUE,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  copies INTEGER NOT NULL DEFAULT 1 CHECK (copies >= 0),
  shelf TEXT
);
CREATE TABLE IF NOT EXISTS loans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  book_id INTEGER NOT NULL REFERENCES books(id),
  status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','issued','returned','cancelled')),
  reserved_at TEXT NOT NULL DEFAULT (date('now','localtime')),
  issued_at TEXT,
  due_date TEXT,
  returned_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_loans_book ON loans(book_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_loan ON loans(user_id, book_id) WHERE status IN ('reserved','issued');
`);

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256').toString('hex');
  return { hash, salt };
}

function seed() {
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) return;
  const addUser = db.prepare('INSERT INTO users (role, full_name, email, ticket, grp, pass_hash, salt) VALUES (?,?,?,?,?,?,?)');
  const user = (role, name, email, ticket, grp, pass) => {
    const { hash, salt } = hashPassword(pass);
    return Number(addUser.run(role, name, email, ticket, grp, hash, salt).lastInsertRowid);
  };
  user('admin', 'Кітапхана меңгерушісі', 'admin@kitaphana.kz', null, null, 'admin123');
  user('librarian', 'Серікова Ләззат Қанатқызы', 'librarian@kitaphana.kz', null, null, 'lib123');
  const cats = ['Бағдарламалау', 'Деректер қоры', 'Желілер', 'Математика', 'Қазақ әдебиеті', 'Тарих'];
  const addCat = db.prepare('INSERT INTO categories (name) VALUES (?)');
  cats.forEach((c) => addCat.run(c));
  const books = [
    ['JavaScript. Подробное руководство', 'Д. Флэнаган', 2021, '978-5-907203-79-2', 1, 3, 'А-12'],
    ['Python тілінде бағдарламалау', 'Ж. Қасымов', 2020, '978-601-04-5321-1', 1, 4, 'А-14'],
    ['Совершенный код', 'С. Макконнелл', 2019, '978-5-7502-0064-1', 1, 2, 'А-15'],
    ['Деректер қоры жүйелері', 'А. Мұхамедиева', 2018, '978-601-7622-11-4', 2, 3, 'Б-03'],
    ['SQL. Полное руководство', 'Дж. Грофф', 2015, '978-5-8459-1654-9', 2, 1, 'Б-05'],
    ['Компьютерные сети', 'Э. Таненбаум', 2021, '978-5-4461-1766-6', 3, 2, 'В-01'],
    ['Жоғары математика', 'Қ. Бектаев', 2017, '978-601-208-411-3', 4, 5, 'Г-10'],
    ['Абай жолы', 'М. Әуезов', 2019, '978-601-03-0412-7', 5, 4, 'Д-02'],
    ['Көшпенділер', 'І. Есенберлин', 2016, '978-601-7472-55-1', 5, 3, 'Д-04'],
    ['Қазақстан тарихы', 'М. Қозыбаев', 2020, '978-601-01-3711-9', 6, 2, 'Е-07'],
  ];
  const addBook = db.prepare('INSERT INTO books (title, author, year, isbn, category_id, copies, shelf) VALUES (?,?,?,?,?,?,?)');
  books.forEach((b) => addBook.run(...b));
  const r1 = user('reader', 'Қамидолла Бақдәулет Дәулетұлы', 'bakdaulet@tou.edu.kz', 'Б-24017', 'CS201(қ)', 'reader123');
  const r2 = user('reader', 'Ахметов Нұрсұлтан Ерланұлы', 'nursultan@tou.edu.kz', 'Б-24018', 'CS201(қ)', 'reader123');
  const r3 = user('reader', 'Жақсылықова Аружан Бекқызы', 'aruzhan@tou.edu.kz', 'Б-24031', 'IS202(қ)', 'reader123');
  const day = (n) => { const x = new Date(); x.setDate(x.getDate() + n);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const ln = db.prepare('INSERT INTO loans (user_id, book_id, status, reserved_at, issued_at, due_date, returned_at) VALUES (?,?,?,?,?,?,?)');
  ln.run(r1, 4, 'returned', day(-40), day(-39), day(-25), day(-27));
  ln.run(r1, 1, 'issued', day(-5), day(-5), day(9), null);
  ln.run(r1, 8, 'reserved', day(0), null, null, null);
  ln.run(r2, 5, 'issued', day(-20), day(-20), day(-6), null);
  ln.run(r2, 6, 'reserved', day(-1), null, null, null);
  ln.run(r3, 2, 'issued', day(-3), day(-3), day(11), null);
}
seed();

module.exports = { db, hashPassword };
