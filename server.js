/* SONDEEEL — serveur de la boutique : produits, stock, commandes, paiements, admin */
const express = require('express'), Database = require('better-sqlite3');
const path = require('path'), fs = require('fs'), crypto = require('crypto');

const E = process.env, PORT = +E.PORT || 3000;
const BASE = (E.BASE_URL || 'http://localhost:' + PORT).replace(/\/$/, '');
const PD = E.PAYDUNYA_MODE === 'live' ? 'https://app.paydunya.com/api/v1' : 'https://app.paydunya.com/sandbox-api/v1';
const PDH = {
  'Content-Type': 'application/json',
  'PAYDUNYA-MASTER-KEY': E.PAYDUNYA_MASTER_KEY || '',
  'PAYDUNYA-PRIVATE-KEY': E.PAYDUNYA_PRIVATE_KEY || '',
  'PAYDUNYA-TOKEN': E.PAYDUNYA_TOKEN || ''
};
const KEYS = !!(E.PAYDUNYA_MASTER_KEY && E.PAYDUNYA_PRIVATE_KEY && E.PAYDUNYA_TOKEN);

/* ---------- Base de données (SQLite) ---------- */
const DATA = path.join(__dirname, 'data'), UP = path.join(DATA, 'uploads');
fs.mkdirSync(UP, { recursive: true });
const db = new Database(path.join(DATA, 'shop.db'));
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS products(id TEXT PRIMARY KEY, n TEXT, p INT, c TEXT, img TEXT, tag TEXT, pos TEXT, sort INT);
CREATE TABLE IF NOT EXISTS stock(pid TEXT, size TEXT, qty INT, PRIMARY KEY(pid, size));
CREATE TABLE IF NOT EXISTS orders(ref TEXT PRIMARY KEY, name TEXT, phone TEXT, city TEXT, address TEXT, method TEXT,
  items TEXT, subtotal INT, shipping INT, total INT, status TEXT, token TEXT, created INT);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);`);

/* Mises à jour de la base (anciennes versions du site) */
function addCol(t, c, def) {
  if (!db.prepare(`PRAGMA table_info(${t})`).all().some(x => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`);
}
addCol('products', 'active', 'INT DEFAULT 1');
addCol('orders', 'paid_at', 'INT');
addCol('orders', 'note', "TEXT DEFAULT ''");
db.exec(`UPDATE orders SET paid_at=created WHERE paid_at IS NULL AND (status IN ('paid','delivered') OR (method='online' AND status IN ('preparing','shipped')))`);
[['tshirts', 'T-shirts'], ['pulls', 'Pulls'], ['casquettes', 'Casquettes']].forEach(([a, b]) => db.prepare('UPDATE products SET c=? WHERE c=?').run(b, a));

/* data/products.json ne sert qu'au PREMIER lancement (catalogue de départ). Ensuite tout se gère dans /admin. */
if (!db.prepare('SELECT COUNT(*) n FROM products').get().n) {
  JSON.parse(fs.readFileSync(path.join(DATA, 'products.json'))).forEach((x, i) => {
    db.prepare('INSERT INTO products(id,n,p,c,img,tag,pos,sort,active) VALUES(?,?,?,?,?,?,?,?,1)').run(x.id, x.n, x.price, x.c, x.img, x.tag, x.pos, i);
    x.sizes.forEach(s => db.prepare('INSERT OR IGNORE INTO stock VALUES(?,?,?)').run(x.id, s, x.qty ?? 10));
  });
}

/* ---------- Réglages modifiables depuis l'admin ---------- */
const DEF = Object.fromEntries(Object.entries({
  ship_dakar: E.SHIP_DAKAR || 2000, ship_regions: E.SHIP_REGIONS || 4000, free_from: 0, pay_hold_hours: 48,
  pay_online: KEYS ? 1 : 0, pay_wave: 0, wave_number: '', pay_om: 0, om_number: '', pay_cod: 1, pay_note: '',
  whatsapp: '221000000000',
  collection_name: 'Collection 01',
  collection_text: 'Coupes oversize, noir profond, broderie bougie. Produites en série limitée à Dakar.',
  drop_date: ''
}).map(([k, v]) => [k, String(v)]));
const S = () => { const o = { ...DEF }; db.prepare('SELECT k,v FROM settings').all().forEach(r => { if (r.k in DEF) o[r.k] = r.v; }); return o; };
const num = (v, d) => { v = parseInt(v); return v >= 0 ? v : d; };
const digits = v => String(v || '').replace(/\D/g, '');
const cfgFrom = s => ({
  ship: { dakar: num(s.ship_dakar, 2000), regions: num(s.ship_regions, 4000) },
  free_from: num(s.free_from, 0), hold: num(s.pay_hold_hours, 48), whatsapp: digits(s.whatsapp),
  pay: { online: s.pay_online === '1' && KEYS, wave: s.pay_wave === '1' && !!digits(s.wave_number), om: s.pay_om === '1' && !!digits(s.om_number), cod: s.pay_cod === '1' }
});
const cfg = () => cfgFrom(S());

/* ---------- Commandes ---------- */
const getOrder = ref => db.prepare('SELECT * FROM orders WHERE ref=?').get(ref);
const markPaid = ref => db.prepare('UPDATE orders SET paid_at=COALESCE(paid_at,?) WHERE ref=?').run(Date.now(), ref);

/* Remet les articles d'une commande en stock et l'annule */
const cancel = db.transaction(ref => {
  const o = getOrder(ref);
  if (!o || o.status === 'cancelled') return;
  const up = db.prepare('UPDATE stock SET qty=qty+? WHERE pid=? AND size=?');
  JSON.parse(o.items).forEach(i => up.run(i.q, i.id, i.s));
  db.prepare("UPDATE orders SET status='cancelled' WHERE ref=?").run(ref);
});

/* Crée la commande ET réserve le stock en une seule opération (tout ou rien) */
const create = db.transaction((o, list) => {
  const dec = db.prepare('UPDATE stock SET qty=qty-? WHERE pid=? AND size=? AND qty>=?');
  for (const i of list) if (dec.run(i.q, i.id, i.s, i.q).changes !== 1) throw new Error('STOCK:' + i.n + ' (' + i.s + ')');
  db.prepare(`INSERT INTO orders(ref,name,phone,city,address,method,items,subtotal,shipping,total,status,token,created,paid_at,note)
    VALUES(@ref,@name,@phone,@city,@address,@method,@items,@subtotal,@shipping,@total,@status,@token,@created,NULL,'')`).run(o);
});

/* ---------- PayDunya ---------- */
/* On ne fait JAMAIS confiance au message reçu : on redemande à PayDunya l'état réel de la facture. */
async function sync(o) {
  if (!o || o.status !== 'pending_payment' || !o.token) return o;
  try {
    const d = await (await fetch(PD + '/checkout-invoice/confirm/' + o.token, { headers: PDH })).json();
    const amountOk = !d.invoice || +d.invoice.total_amount === o.total;
    if (d.status === 'completed' && amountOk) {
      db.prepare("UPDATE orders SET status='paid' WHERE ref=? AND status='pending_payment'").run(o.ref);
      markPaid(o.ref); o.status = 'paid';
      console.log('💰 PAYÉ', o.ref, o.total, 'FCFA —', o.name, o.phone);
    } else if (d.status === 'cancelled') { cancel(o.ref); o.status = 'cancelled'; }
  } catch (e) { console.error('confirm PayDunya :', e.message); }
  return o;
}

/* ---------- Application ---------- */
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
const small = express.json({ limit: '20kb' }), big = express.json({ limit: '8mb' });
app.use((req, res, next) => req.path === '/api/admin/upload' ? next() : small(req, res, next));
app.use(express.urlencoded({ extended: true, limit: '50kb' }));

/* ---------- API publique ---------- */
app.get('/api/products', (req, res) => {
  const s = S(), C = cfgFrom(s), st = db.prepare('SELECT pid,size,qty FROM stock ORDER BY rowid').all();
  res.json({
    ship: C.ship, free_from: C.free_from, whatsapp: C.whatsapp, drop_date: s.drop_date,
    collection: { name: s.collection_name, text: s.collection_text },
    pay: Object.keys(C.pay).filter(k => C.pay[k]),
    products: db.prepare('SELECT * FROM products WHERE active=1 ORDER BY sort').all().map(p => ({
      id: p.id, n: p.n, p: p.p, c: p.c, img: p.img, tag: p.tag, pos: p.pos,
      s: st.filter(x => x.pid === p.id).map(x => ({ size: x.size, qty: x.qty }))
    }))
  });
});

const bad = m => { throw new Error('BAD:' + m); };

app.post('/api/orders', async (req, res) => {
  try {
    const C = cfg(), { customer: c = {}, items: raw = [], method: m } = req.body || {};
    const name = String(c.name || '').trim().slice(0, 80), address = String(c.address || '').trim().slice(0, 200);
    const phone = String(c.phone || '').replace(/[\s.\-]/g, ''), city = c.city === 'regions' ? 'regions' : 'dakar';
    if (!name || !address || !/^(\+?221)?7\d{8}$/.test(phone))
      return res.status(400).json({ error: 'Vérifie ton nom, ton numéro (ex : 77 000 00 00) et ton adresse.' });

    const enabled = Object.keys(C.pay).filter(k => C.pay[k]), method = m || enabled[0];
    if (!enabled.includes(method)) return res.status(400).json({ error: "Ce mode de paiement n'est pas disponible." });
    if (method === 'cod' && city !== 'dakar')
      return res.status(400).json({ error: 'Le paiement à la livraison est réservé à Dakar.' });

    const merged = new Map();
    for (const r of Array.isArray(raw) ? raw.slice(0, 30) : []) {
      const k = r.id + '|' + r.s, q = Math.min(10, Math.max(1, parseInt(r.q) || 1));
      merged.set(k, { id: String(r.id), s: String(r.s), q: (merged.get(k)?.q || 0) + q });
    }
    const list = [...merged.values()].map(i => {   // le prix vient TOUJOURS de la base, jamais du navigateur
      const p = db.prepare('SELECT n,p,active FROM products WHERE id=?').get(i.id);
      if (!p || !p.active) bad('Un produit de ton panier n\'est plus disponible. Recharge la page.');
      return { ...i, n: p.n, p: p.p };
    });
    if (!list.length) return res.status(400).json({ error: 'Ton panier est vide.' });

    const subtotal = list.reduce((a, i) => a + i.p * i.q, 0);
    const shipping = C.free_from > 0 && subtotal >= C.free_from ? 0 : C.ship[city], total = subtotal + shipping;
    const manual = method === 'wave' || method === 'om', cod = method === 'cod';
    const o = {
      ref: 'SDL-' + crypto.randomBytes(3).toString('hex').toUpperCase(), name, phone, city, address, method,
      items: JSON.stringify(list), subtotal, shipping, total,
      status: cod ? 'cod_pending' : manual ? 'pending_manual' : 'pending_payment', token: null, created: Date.now()
    };
    create(o, list);
    if (cod || manual) { console.log('📦 Commande', method, o.ref, total, 'FCFA'); return res.json({ ref: o.ref, manual }); }

    try {   // paiement en ligne : Wave / Orange Money / carte via la page PayDunya
      const r = await fetch(PD + '/checkout-invoice/create', {
        method: 'POST', headers: PDH,
        body: JSON.stringify({
          invoice: { total_amount: total, description: 'Commande Sondeeel ' + o.ref },
          store: { name: 'Sondeeel' },
          actions: { callback_url: BASE + '/api/paydunya/ipn', return_url: BASE + '/merci.html?ref=' + o.ref, cancel_url: BASE + '/?annule=' + o.ref },
          custom_data: { ref: o.ref }
        })
      });
      const d = await r.json();
      if (d.response_code !== '00') throw new Error(d.response_text || 'réponse PayDunya invalide');
      db.prepare('UPDATE orders SET token=? WHERE ref=?').run(d.token, o.ref);
      res.json({ ref: o.ref, payment_url: d.response_text });
    } catch (e) {
      cancel(o.ref); console.error('PayDunya :', e.message);
      res.status(502).json({ error: "Le paiement en ligne est indisponible. Réessaie ou choisis un autre mode de paiement." });
    }
  } catch (e) {
    const msg = String(e.message);
    if (msg.startsWith('STOCK:')) return res.status(409).json({ error: 'Désolé, plus assez de stock pour ' + msg.slice(6) + '.' });
    if (msg.startsWith('BAD:')) return res.status(400).json({ error: msg.slice(4) });
    console.error(e); res.status(500).json({ error: 'Erreur serveur.' });
  }
});

/* PayDunya appelle cette adresse quand un paiement a lieu */
app.post('/api/paydunya/ipn', async (req, res) => {
  const b = req.body || {}, token = b.data?.invoice?.token || b.data?.token || b.token || req.query.token;
  if (token) await sync(db.prepare('SELECT * FROM orders WHERE token=?').get(String(token)));
  res.send('OK');
});

/* Page « merci » : statut de la commande (+ consignes si paiement Wave / Orange Money direct) */
app.get('/api/orders/:ref', async (req, res) => {
  const o = await sync(getOrder(req.params.ref));
  if (!o) return res.status(404).json({ error: 'Commande introuvable' });
  const s = S(), out = { ref: o.ref, status: o.status, total: o.total, method: o.method, whatsapp: digits(s.whatsapp) };
  if (o.status === 'pending_manual')
    out.pay = { label: o.method === 'wave' ? 'Wave' : 'Orange Money', number: o.method === 'wave' ? s.wave_number : s.om_number, note: s.pay_note };
  res.json(out);
});

/* ---------- Admin (mot de passe) ---------- */
const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const fails = new Map();
function auth(req, res, next) {
  if (!E.ADMIN_PASSWORD) return res.status(503).send('Définis ADMIN_PASSWORD dans .env');
  const f = fails.get(req.ip) || { n: 0, t: Date.now() };
  if (Date.now() - f.t > 15 * 60e3) { f.n = 0; f.t = Date.now(); }
  if (f.n >= 10) return res.status(429).send('Trop d\'essais. Réessaie dans 15 minutes.');
  const pass = Buffer.from((req.headers.authorization || '').slice(6), 'base64').toString().split(':').slice(1).join(':');
  if (crypto.timingSafeEqual(sha(pass), sha(E.ADMIN_PASSWORD))) { fails.delete(req.ip); return next(); }
  f.n++; fails.set(req.ip, f);
  res.set('WWW-Authenticate', 'Basic realm="Sondeeel admin"').status(401).send('Accès refusé');
}
const wrap = fn => (req, res) => {
  try { fn(req, res); } catch (e) {
    const m = String(e.message);
    if (m.startsWith('BAD:')) return res.status(400).json({ error: m.slice(4) });
    console.error(e); res.status(500).json({ error: 'Erreur serveur.' });
  }
};

app.get('/admin', auth, (req, res) => res.sendFile(path.join(__dirname, 'admin.html')));

app.get('/api/admin/data', auth, (req, res) => {
  const st = db.prepare('SELECT pid,size,qty FROM stock ORDER BY rowid').all();
  res.json({
    orders: db.prepare('SELECT * FROM orders ORDER BY created DESC LIMIT 500').all().map(o => ({ ...o, items: JSON.parse(o.items) })),
    products: db.prepare('SELECT * FROM products ORDER BY sort,rowid').all().map(p => ({
      id: p.id, n: p.n, p: p.p, c: p.c, img: p.img, tag: p.tag, pos: p.pos, active: p.active,
      sizes: st.filter(x => x.pid === p.id).map(x => ({ size: x.size, qty: x.qty }))
    })),
    settings: S(),
    info: { keys: KEYS, mode: E.PAYDUNYA_MODE === 'live' ? 'live' : 'sandbox' }
  });
});

/* --- Commandes --- */
const ST_SET = ['pending_manual', 'cod_pending', 'paid', 'preparing', 'shipped', 'delivered', 'cancelled'];
app.patch('/api/admin/orders/:ref', auth, wrap((req, res) => {
  const ref = req.params.ref, o = getOrder(ref);
  if (!o) return res.status(404).json({ error: 'Introuvable' });
  const { status, note, paid } = req.body || {};
  if (note !== undefined) db.prepare('UPDATE orders SET note=? WHERE ref=?').run(String(note).slice(0, 500), ref);
  if (status !== undefined) {
    if (!ST_SET.includes(status)) bad('Statut invalide');
    if (o.status === 'cancelled' && status !== 'cancelled') bad('Une commande annulée ne peut pas être rouverte (le stock a été remis). Crée une nouvelle commande.');
    if (status === 'cancelled') cancel(ref);
    else {
      db.prepare('UPDATE orders SET status=? WHERE ref=?').run(status, ref);
      if (status === 'paid' || (status === 'delivered' && o.method === 'cod')) markPaid(ref);
      if (status === 'pending_manual' || status === 'cod_pending') db.prepare('UPDATE orders SET paid_at=NULL WHERE ref=?').run(ref);   // retour en arrière : plus considérée payée
    }
  }
  if (paid === true) {
    markPaid(ref);
    if (['pending_manual', 'pending_payment'].includes(getOrder(ref).status)) db.prepare("UPDATE orders SET status='paid' WHERE ref=?").run(ref);
  }
  if (paid === false) db.prepare('UPDATE orders SET paid_at=NULL WHERE ref=?').run(ref);
  res.json({ ok: true });
}));
app.delete('/api/admin/orders/:ref', auth, wrap((req, res) => {
  const o = getOrder(req.params.ref);
  if (!o) return res.status(404).json({ error: 'Introuvable' });
  if (o.status !== 'cancelled') bad('Annule d\'abord la commande avant de la supprimer.');
  db.prepare('DELETE FROM orders WHERE ref=?').run(o.ref);
  res.json({ ok: true });
}));

const LBL = { pending_payment: 'Attente paiement en ligne', pending_manual: 'Paiement à vérifier', cod_pending: 'À payer à la livraison', paid: 'Payée', preparing: 'En préparation', shipped: 'Expédiée', delivered: 'Livrée', cancelled: 'Annulée' };
const MET = { online: 'En ligne (PayDunya)', wave: 'Wave', om: 'Orange Money', cod: 'À la livraison' };
app.get('/api/admin/orders.csv', auth, (req, res) => {
  const cell = v => { v = String(v ?? ''); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
  const rows = [['Référence', 'Date', 'Statut', 'Payée', 'Mode de paiement', 'Client', 'Téléphone', 'Zone', 'Adresse', 'Articles', 'Sous-total', 'Livraison', 'Total', 'Note']];
  db.prepare('SELECT * FROM orders ORDER BY created DESC').all().forEach(o => rows.push([
    o.ref, new Date(o.created).toISOString().slice(0, 16).replace('T', ' '), LBL[o.status] || o.status, o.paid_at ? 'oui' : 'non', MET[o.method] || o.method,
    o.name, o.phone, o.city === 'dakar' ? 'Dakar' : 'Régions', o.address,
    JSON.parse(o.items).map(i => i.q + 'x ' + i.n + ' (' + i.s + ')').join(' | '), o.subtotal, o.shipping, o.total, o.note
  ]));
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="commandes-sondeeel.csv"' });
  res.send('\uFEFF' + rows.map(r => r.map(cell).join(';')).join('\r\n'));
});

/* --- Produits --- */
const slug = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'produit';
function cleanProduct(b) {
  b = b || {};
  const n = String(b.n || '').trim().slice(0, 80); if (!n) bad('Donne un nom au produit.');
  const p = parseInt(b.p); if (!(p >= 0)) bad('Prix invalide.');
  const c = String(b.c || '').trim().slice(0, 30); if (!c) bad('Choisis une catégorie.');
  const tag = String(b.tag || '').trim().slice(0, 30), img = String(b.img || '');
  if (!/^(uploads\/)?[\w\-][\w.\-]*$/.test(img)) bad('Ajoute une photo.');
  const file = img.startsWith('uploads/') ? path.join(UP, img.slice(8)) : path.join(__dirname, 'public', 'images', img);
  if (!fs.existsSync(file)) bad('Photo introuvable : envoie-la de nouveau.');
  const pos = /^\d{1,3}% \d{1,3}%$/.test(b.pos) ? b.pos : '50% 40%';
  const sizes = (Array.isArray(b.sizes) ? b.sizes : []).slice(0, 12).map(s => ({ size: String(s.size || '').trim().slice(0, 10), qty: parseInt(s.qty) })).filter(s => s.size);
  if (!sizes.length) bad('Ajoute au moins une taille.');
  if (sizes.some(s => !(s.qty >= 0))) bad('Quantités invalides.');
  if (new Set(sizes.map(s => s.size)).size !== sizes.length) bad('Une taille est en double.');
  return { n, p, c, tag, img, pos, active: b.active ? 1 : 0, sizes };
}
const saveSizes = db.transaction((pid, sizes) => {
  db.prepare('DELETE FROM stock WHERE pid=?').run(pid);
  sizes.forEach(s => db.prepare('INSERT INTO stock VALUES(?,?,?)').run(pid, s.size, s.qty));
});
app.post('/api/admin/products', auth, wrap((req, res) => {
  const x = cleanProduct(req.body);
  let id = slug(x.n); for (let k = 2; db.prepare('SELECT 1 FROM products WHERE id=?').get(id); k++) id = slug(x.n) + '-' + k;
  const sort = (db.prepare('SELECT MAX(sort) m FROM products').get().m ?? -1) + 1;
  db.prepare('INSERT INTO products(id,n,p,c,img,tag,pos,sort,active) VALUES(?,?,?,?,?,?,?,?,?)').run(id, x.n, x.p, x.c, x.img, x.tag, x.pos, sort, x.active);
  saveSizes(id, x.sizes); res.json({ ok: true, id });
}));
app.put('/api/admin/products/:id', auth, wrap((req, res) => {
  const id = req.params.id;
  if (!db.prepare('SELECT 1 FROM products WHERE id=?').get(id)) return res.status(404).json({ error: 'Introuvable' });
  const x = cleanProduct(req.body);
  db.prepare('UPDATE products SET n=?,p=?,c=?,img=?,tag=?,pos=?,active=? WHERE id=?').run(x.n, x.p, x.c, x.img, x.tag, x.pos, x.active, id);
  saveSizes(id, x.sizes); res.json({ ok: true });
}));
app.patch('/api/admin/products/:id', auth, wrap((req, res) => {   // afficher / masquer
  db.prepare('UPDATE products SET active=? WHERE id=?').run(req.body?.active ? 1 : 0, req.params.id); res.json({ ok: true });
}));
app.delete('/api/admin/products/:id', auth, wrap((req, res) => {
  db.transaction(id => { db.prepare('DELETE FROM stock WHERE pid=?').run(id); db.prepare('DELETE FROM products WHERE id=?').run(id); })(req.params.id);
  res.json({ ok: true });
}));
app.post('/api/admin/products/:id/move', auth, wrap((req, res) => {
  const all = db.prepare('SELECT id FROM products ORDER BY sort,rowid').all().map(x => x.id), i = all.indexOf(req.params.id);
  if (i < 0) return res.status(404).json({ error: 'Introuvable' });
  const j = i + (req.body?.dir === 'up' ? -1 : 1);
  if (j >= 0 && j < all.length) {
    [all[i], all[j]] = [all[j], all[i]];
    db.transaction(() => all.forEach((id, k) => db.prepare('UPDATE products SET sort=? WHERE id=?').run(k, id)))();
  }
  res.json({ ok: true });
}));
app.put('/api/admin/stock', auth, wrap((req, res) => {   // modification rapide d'un stock
  const { pid, size, qty } = req.body || {}, q = parseInt(qty);
  if (!pid || !size || !(q >= 0)) bad('Données invalides');
  db.prepare('INSERT INTO stock VALUES(?,?,?) ON CONFLICT(pid,size) DO UPDATE SET qty=excluded.qty').run(pid, size, q);
  res.json({ ok: true });
}));

/* Photos envoyées depuis l'admin (le navigateur les réduit avant l'envoi) */
app.post('/api/admin/upload', auth, big, wrap((req, res) => {
  const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(String(req.body?.data || ''));
  if (!m) bad('Image invalide (JPG, PNG ou WebP).');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 100 || buf.length > 6e6) bad('Image trop lourde (6 Mo maximum).');
  const ok = m[1] === 'jpeg' ? buf[0] === 0xFF && buf[1] === 0xD8
    : m[1] === 'png' ? buf.subarray(1, 4).toString() === 'PNG'
    : buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP';
  if (!ok) bad('Fichier image invalide.');
  const name = Date.now().toString(36) + crypto.randomBytes(3).toString('hex') + '.' + { jpeg: 'jpg', png: 'png', webp: 'webp' }[m[1]];
  fs.writeFileSync(path.join(UP, name), buf);
  res.json({ img: 'uploads/' + name });
}));

/* --- Réglages : paiement, livraison, boutique --- */
const FLAGS = ['pay_online', 'pay_wave', 'pay_om', 'pay_cod'];
const NUMS = ['ship_dakar', 'ship_regions', 'free_from', 'pay_hold_hours'];
const TEXTS = { wave_number: 20, om_number: 20, whatsapp: 20, pay_note: 400, collection_name: 40, collection_text: 300, drop_date: 30 };
app.put('/api/admin/settings', auth, wrap((req, res) => {
  const b = req.body || {}, next = S();
  FLAGS.forEach(k => { if (k in b) next[k] = b[k] ? '1' : '0'; });
  NUMS.forEach(k => { if (k in b) { const v = parseInt(b[k]); if (!(v >= 0)) bad('Valeur invalide pour « ' + k + ' ».'); next[k] = String(v); } });
  Object.keys(TEXTS).forEach(k => { if (k in b) next[k] = String(b[k]).trim().slice(0, TEXTS[k]); });
  ['wave_number', 'om_number'].forEach(k => { if (!/^[\d\s+]*$/.test(next[k])) bad('Numéro invalide (chiffres uniquement).'); });
  next.whatsapp = digits(next.whatsapp);
  if (next.drop_date && isNaN(new Date(next.drop_date))) bad('Date du drop invalide.');
  if (next.pay_wave === '1' && !digits(next.wave_number)) bad('Ajoute ton numéro Wave pour activer ce mode.');
  if (next.pay_om === '1' && !digits(next.om_number)) bad('Ajoute ton numéro Orange Money pour activer ce mode.');
  if (!Object.values(cfgFrom(next).pay).some(Boolean)) bad(next.pay_online === '1' && !KEYS
    ? 'Les clés PayDunya ne sont pas dans .env : active un autre mode de paiement.' : 'Garde au moins un mode de paiement actif.');
  db.transaction(() => Object.keys(DEF).forEach(k => db.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, next[k])))();
  res.json({ ok: true });
}));

app.use('/uploads', express.static(UP, { maxAge: '7d' }));
app.use(express.static(path.join(__dirname, 'public')));

app.use((err, req, res, next) => {   // erreurs (JSON trop gros, etc.) : réponse propre pour l'API
  if (req.path.startsWith('/api/')) return res.status(err.status || 500).json({ error: err.type === 'entity.too.large' ? 'Fichier trop lourd.' : 'Erreur serveur.' });
  next(err);
});

/* Nettoyage : paiement en ligne abandonné (30 min) et paiement Wave / Orange Money jamais reçu (délai réglable) */
setInterval(async () => {
  const now = Date.now(), C = cfg();
  for (const { ref } of db.prepare("SELECT ref FROM orders WHERE status='pending_payment' AND created<?").all(now - 30 * 60e3)) {
    const o = await sync(getOrder(ref)); if (o.status === 'pending_payment') cancel(ref);
  }
  if (C.hold > 0) db.prepare("SELECT ref FROM orders WHERE status='pending_manual' AND created<?").all(now - C.hold * 3600e3).forEach(({ ref }) => cancel(ref));
}, 5 * 60e3);

app.listen(PORT, () => console.log(`🕯️  Sondeeel → ${BASE}   (admin : ${BASE}/admin)   PayDunya : ${KEYS ? E.PAYDUNYA_MODE || 'sandbox' : 'non configuré'}`));
