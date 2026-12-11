// КітапханаOnline — клиенттік бөлік (бір беттік қосымша)
const app = document.getElementById('app');
const nav = document.getElementById('nav');
let me = null;

const ROLE = { reader: 'Оқырман', librarian: 'Кітапханашы', admin: 'Меңгеруші' };
const STATUS = { reserved: 'Брондалған', issued: 'Қолында', returned: 'Қайтарылды', cancelled: 'Жойылды' };
const COLORS = ['#4338ca', '#0f766e', '#b45309', '#be123c', '#7c3aed', '#0369a1'];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dmy = (s) => (s ? s.split('-').reverse().join('.') : '—');
const tg = (n) => n.toLocaleString('ru-RU') + ' ₸';

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Қате');
  return data;
}

function renderNav() {
  const links = [];
  if (!me) links.push('<a href="#/">Каталог</a>', '<a href="#/login">Кіру</a>', '<a class="btn" href="#/register">Тіркелу</a>');
  else {
    if (me.role === 'reader') links.push('<a href="#/">Каталог</a>', '<a href="#/my">Менің кітаптарым</a>');
    if (me.role === 'librarian') links.push('<a href="#/desk">Беру және қайтару</a>', '<a href="#/add">Кітап қосу</a>', '<a href="#/">Каталог</a>');
    if (me.role === 'admin') links.push('<a href="#/admin">Есептер</a>', '<a href="#/desk">Беру және қайтару</a>', '<a href="#/">Каталог</a>');
    links.push(`<span class="who">${esc(me.full_name)} · ${ROLE[me.role]}</span>`, '<a href="#" id="out">Шығу</a>');
  }
  nav.innerHTML = links.join('');
  const out = document.getElementById('out');
  if (out) out.onclick = async (e) => { e.preventDefault(); await api('POST', '/api/logout'); me = null; location.hash = '#/'; renderNav(); };
}

// Басты бет: кітаптар каталогы, іздеу және санат бойынша сүзгі
async function pageHome() {
  const p = new URLSearchParams(location.hash.split('?')[1]);
  const sel = p.get('c'); const q = p.get('q') || '';
  const cats = await api('GET', '/api/categories');
  const books = await api('GET', '/api/books?' + new URLSearchParams({ ...(sel ? { category: sel } : {}), q }));
  app.innerHTML = `
    <section class="hero"><h1>Кітапты кезексіз брондаңыз</h1>
      <p>Каталогтан қажетті кітапты тауып, бос данасы бар-жоғын бірден көріңіз. Брондалған кітап кітапханада 3 күн сақталады.</p></section>
    <form class="search" id="s"><input name="q" value="${esc(q)}" placeholder="Кітап атауы немесе автор"><button class="btn">Іздеу</button></form>
    <h2>Санаттар</h2>
    <div><a class="chip ${sel ? '' : 'on'}" href="#/">Барлығы</a>${cats.map((c) => `<a class="chip ${sel == c.id ? 'on' : ''}" href="#/?c=${c.id}">${esc(c.name)}</a>`).join('')}</div>
    <h2>Кітаптар (${books.length})</h2>
    <div class="grid">${books.map((b) => `<div class="card"><div class="cover" style="background:${COLORS[b.category_id % COLORS.length]}">${esc(b.category)}</div>
      <h3>${esc(b.title)}</h3><p class="muted">${esc(b.author)}, ${b.year || '—'} · сөре ${esc(b.shelf || '—')}</p>
      <p style="margin:10px 0">${b.available > 0 ? `<span class="st returned">Бос: ${b.available} / ${b.copies}</span>` : '<span class="st late">Бос дана жоқ</span>'}</p>
      ${b.available > 0 && (!me || me.role === 'reader') ? `<button class="btn" data-b="${b.id}">Брондау</button>` : ''}</div>`).join('') || '<p class="muted">Ештеңе табылмады</p>'}</div>`;
  document.getElementById('s').onsubmit = (e) => { e.preventDefault(); const v = new FormData(e.target).get('q'); location.hash = '#/?' + new URLSearchParams({ ...(sel ? { c: sel } : {}), q: v }); };
  app.onclick = async (e) => {
    const id = e.target.dataset.b; if (!id) return;
    if (!me) { location.hash = '#/login'; return; }
    try { await api('POST', '/api/loans', { book_id: Number(id) }); location.hash = '#/my?new=1'; } catch (x) { alert(x.message); }
  };
}

function formPage(title, fields, submitText, onSubmit, extra = '') {
  app.innerHTML = `<h1>${title}</h1><br><form class="box" id="f">${fields}<div class="err" id="err"></div><button class="btn">${submitText}</button>${extra}</form>`;
  document.getElementById('f').onsubmit = async (e) => {
    e.preventDefault();
    try { await onSubmit(Object.fromEntries(new FormData(e.target)), e.target); } catch (x) { document.getElementById('err').textContent = x.message; }
  };
}

function pageLogin() {
  formPage('Жүйеге кіру', `<label>Электрондық пошта<input name="email" type="email" placeholder="name@tou.edu.kz" required></label>
    <label>Құпиясөз<input name="password" type="password" required></label>`, 'Кіру', async (v) => {
    me = await api('POST', '/api/login', v); renderNav();
    location.hash = me.role === 'librarian' ? '#/desk' : me.role === 'admin' ? '#/admin' : '#/my';
  }, '<p class="muted">Аккаунтыңыз жоқ па? <a href="#/register">Тіркеліңіз</a></p>');
}

function pageRegister() {
  formPage('Оқырман ретінде тіркелу', `<label>Аты-жөні<input name="full_name" required></label>
    <label>Электрондық пошта<input name="email" type="email" placeholder="name@tou.edu.kz" required></label>
    <label>Оқырман билетінің нөмірі<input name="ticket" placeholder="Б-24001" required></label>
    <label>Тобы<input name="grp" placeholder="CS201(қ)"></label>
    <label>Құпиясөз<input name="password" type="password" minlength="6" required></label>`, 'Тіркелу', async (v) => {
    await api('POST', '/api/register', v);
    me = await api('POST', '/api/login', { email: v.email, password: v.password }); renderNav(); location.hash = '#/';
  });
}

function statusCell(l) {
  if (l.overdue > 0) return `<span class="st late">${l.overdue} күн кешікті</span><br><span class="muted">айыппұл ${tg(l.fine)}</span>`;
  return `<span class="st ${l.status}">${STATUS[l.status]}</span>`;
}

// Оқырманның жеке кабинеті
async function pageMy() {
  if (!me) { location.hash = '#/login'; return; }
  const list = await api('GET', '/api/loans/my');
  const fresh = location.hash.includes('new=1');
  const active = list.filter((l) => l.status === 'reserved' || l.status === 'issued');
  app.innerHTML = `<h1>Менің кітаптарым</h1>${fresh ? '<p class="ok">Кітап брондалды! Оны 3 күн ішінде кітапханадан алыңыз.</p>' : ''}
    <p class="muted">Қолыңыздағы және брондалған кітаптар: ${active.length} / 3</p><br>
    <table><tr><th>Кітап</th><th>Сөре</th><th>Брондалды</th><th>Қайтару мерзімі</th><th>Мәртебе</th><th></th></tr>
    ${list.map((l) => `<tr><td><b>${esc(l.title)}</b><br><span class="muted">${esc(l.author)}</span></td><td>${esc(l.shelf || '—')}</td>
      <td>${dmy(l.reserved_at)}</td><td>${l.status === 'returned' ? 'қайтарылды ' + dmy(l.returned_at) : dmy(l.due_date)}</td><td>${statusCell(l)}</td>
      <td>${l.status === 'reserved' ? `<button class="btn red" data-c="${l.id}">Бас тарту</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6">Әзірге кітап жоқ</td></tr>'}</table>`;
  app.onclick = async (e) => { if (e.target.dataset.c && confirm('Брондаудан бас тартасыз ба?')) { await api('POST', '/api/loans/cancel', { id: Number(e.target.dataset.c) }); pageMy(); } };
}

// Кітапханашының жұмыс орны: беру және қайтару
async function pageDesk() {
  if (!me) { location.hash = '#/login'; return; }
  const p = new URLSearchParams(location.hash.split('?')[1]);
  const tab = p.get('t') || 'reserved'; const q = p.get('q') || '';
  const list = await api('GET', `/api/lib/loans?status=${tab}&q=${encodeURIComponent(q)}`);
  const TABS = { reserved: 'Брондалғандар', issued: 'Қолындағылар', overdue: 'Мерзімі өткендер' };
  app.innerHTML = `<h1>Беру және қайтару</h1>
    <form class="search" id="s"><input name="q" value="${esc(q)}" placeholder="Оқырман, билет нөмірі немесе кітап"><button class="btn">Іздеу</button></form>
    <div class="tabs">${Object.entries(TABS).map(([k, v]) => `<a class="chip ${k === tab ? 'on' : ''}" href="#/desk?t=${k}">${v}</a>`).join('')}</div>
    <table><tr><th>Оқырман</th><th>Кітап</th><th>${tab === 'reserved' ? 'Брондалды' : 'Берілді'}</th><th>${tab === 'reserved' ? 'Сақталады' : 'Қайтару мерзімі'}</th><th>Мәртебе</th><th></th></tr>
    ${list.map((l) => `<tr><td>${esc(l.reader)}<br><span class="muted">${esc(l.ticket)} · ${esc(l.grp || '')}</span></td>
      <td><b>${esc(l.title)}</b><br><span class="muted">сөре ${esc(l.shelf || '—')}</span></td>
      <td>${dmy(tab === 'reserved' ? l.reserved_at : l.issued_at)}</td>
      <td>${tab === 'reserved' ? 'брондаудан кейін 3 күн' : dmy(l.due_date)}</td><td>${statusCell(l)}</td>
      <td>${l.status === 'reserved' ? `<button class="btn" data-i="${l.id}">Беру</button>` : `<button class="btn ghost" data-r="${l.id}">Қабылдау</button>`}</td></tr>`).join('') || '<tr><td colspan="6">Жазба жоқ</td></tr>'}</table>`;
  document.getElementById('s').onsubmit = (e) => { e.preventDefault(); location.hash = `#/desk?t=${tab}&q=${encodeURIComponent(new FormData(e.target).get('q'))}`; };
  app.onclick = async (e) => {
    try {
      if (e.target.dataset.i) { await api('POST', '/api/lib/issue', { id: Number(e.target.dataset.i) }); pageDesk(); }
      if (e.target.dataset.r) {
        const r = await api('POST', '/api/lib/return', { id: Number(e.target.dataset.r) });
        if (r.fine) alert(`Кітап қабылданды. Кешіктіру үшін айыппұл: ${tg(r.fine)}`);
        pageDesk();
      }
    } catch (x) { alert(x.message); }
  };
}

// Жаңа кітапты қорға енгізу
async function pageAdd() {
  if (!me) { location.hash = '#/login'; return; }
  const cats = await api('GET', '/api/categories');
  formPage('Кітапты қорға қосу', `<label>Атауы<input name="title" required></label><label>Авторы<input name="author" required></label>
    <label>Санаты<select name="category_id">${cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
    <label>Шыққан жылы<input name="year" type="number" min="1900" max="2030"></label><label>ISBN<input name="isbn"></label>
    <label>Даналар саны<input name="copies" type="number" min="1" value="1"></label><label>Сөре<input name="shelf" placeholder="А-12"></label>`,
  'Қосу', async (v, form) => { await api('POST', '/api/lib/books', v); form.reset(); document.getElementById('err').innerHTML = '<span class="ok">Кітап каталогқа қосылды</span>'; });
}

// Меңгерушінің есептері
async function pageAdmin() {
  if (!me) { location.hash = '#/login'; return; }
  const s = await api('GET', '/api/admin/stats');
  const max = Math.max(1, ...s.byCategory.map((x) => x.n));
  app.innerHTML = `<h1>Кітапхана есептері</h1><br>
    <div class="stats"><div class="card stat"><b>${s.readers}</b>Оқырмандар</div><div class="card stat"><b>${s.books}</b>Даналар (${s.titles} атау)</div>
    <div class="card stat"><b>${s.issued}</b>Қолдағы кітаптар</div><div class="card stat"><b style="color:#c2410c">${s.overdue}</b>Мерзімі өткен · ${tg(s.fines)}</div></div>
    <div class="row"><div style="flex:1;min-width:320px"><h2>Санаттар бойынша сұраныс</h2><div class="card">
      ${s.byCategory.map((x) => `<p>${esc(x.name)} — ${x.n}</p><div class="bar" style="width:${(x.n / max) * 100}%;min-width:4px"></div><br>`).join('')}</div></div>
    <div style="flex:1;min-width:320px"><h2>Ең көп оқылатын кітаптар</h2><table><tr><th>Кітап</th><th>Рет</th></tr>
      ${s.top.map((x) => `<tr><td>${esc(x.title)}</td><td>${x.n}</td></tr>`).join('')}</table>
      <p class="muted" style="margin-top:12px">Брондалып, алынбаған кітаптар: ${s.reserved}</p></div></div>`;
}

async function route() {
  app.onclick = null;
  const h = location.hash.slice(1).split('?')[0] || '/';
  try {
    if (h === '/login') return pageLogin();
    if (h === '/register') return pageRegister();
    if (h === '/my') return await pageMy();
    if (h === '/desk') return await pageDesk();
    if (h === '/add') return await pageAdd();
    if (h === '/admin') return await pageAdmin();
    return await pageHome();
  } catch (e) { app.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}

window.onhashchange = route;
(async () => { me = await api('GET', '/api/me'); renderNav(); route(); })();
