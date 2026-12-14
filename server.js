/* SONDEEEL — serveur de la boutique : produits, stock, commandes, paiement (PayDunya), admin */
const express = require('express'), Database = require('better-sqlite3');
const path = require('path'), fs = require('fs'), crypto = require('crypto');

const E = process.env, PORT = +E.PORT || 3000;
const BASE = (E.BASE_URL || 'http://localhost:' + PORT).replace(/\/$/, '');
const SHIP = { dakar: +E.SHIP_DAKAR || 2000, regions: +E.SHIP_REGIONS || 4000 };
const PD = E.PAYDUNYA_MODE === 'live' ? 'https://app.paydunya.com/api/v1' : 'https://app.paydunya.com/sandbox-api/v1';
const PDH = {
  'Content-Type': 'application/json',
  'PAYDUNYA-MASTER-KEY': E.PAYDUNYA_MASTER_KEY || '',
  'PAYDUNYA-PRIVATE-KEY': E.PAYDUNYA_PRIVATE_KEY || '',
  'PAYDUNYA-TOKEN': E.PAYDUNYA_TOKEN || ''
};

/* ---------- Base de données (SQLite) ---------- */
fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });
const db = new Database(path.join(__dirname, 'data', 'shop.db'));
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS products(id TEXT PRIMARY KEY, n TEXT, p INT, c TEXT, img TEXT, tag TEXT, pos TEXT, sort INT);
CREATE TABLE IF NOT EXISTS stock(pid TEXT, size TEXT, qty INT, PRIMARY KEY(pid, size));
CREATE TABLE IF NOT EXISTS orders(ref TEXT PRIMARY KEY, name TEXT, phone TEXT, city TEXT, address TEXT, method TEXT,
  items TEXT, subtotal INT, shipping INT, total INT, status TEXT, token TEXT, created INT);`);

/* Mise à niveau d'une ancienne base : ajout des colonnes « variantes de couleur » */
const have = db.prepare('PRAGMA table_info(products)').all().map(c => c.name);
for (const [c, t] of [['grp', 'TEXT'], ['color', 'TEXT'], ['hex', 'TEXT'], ['hex2', 'TEXT'], ['imgs', 'TEXT'], ['d', 'TEXT']])
  if (!have.includes(c)) db.exec(`ALTER TABLE products ADD COLUMN ${c} ${t}`);

/* Le catalogue vient de data/products.json (prix, noms, photos). Le STOCK, lui, vit dans la base. */
JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'products.json'))).forEach((x, i) => {
  const imgs = x.imgs || [x.img];
  db.prepare(`INSERT INTO products(id,n,p,c,img,tag,pos,sort,grp,color,hex,hex2,imgs,d)
    VALUES(@id,@n,@p,@c,@img,@tag,@pos,@sort,@grp,@color,@hex,@hex2,@imgs,@d)
    ON CONFLICT(id) DO UPDATE SET n=@n,p=@p,c=@c,img=@img,tag=@tag,pos=@pos,sort=@sort,grp=@grp,color=@color,hex=@hex,hex2=@hex2,imgs=@imgs,d=@d`)
    .run({ id: x.id, n: x.n, p: x.price, c: x.c, img: imgs[0], tag: x.tag || '', pos: x.pos || '50% 50%', sort: i,
      grp: x.grp || x.id, color: x.color || null, hex: x.hex || null, hex2: x.hex2 || null, imgs: JSON.stringify(imgs), d: x.d || null });
  x.sizes.forEach(s => db.prepare('INSERT OR IGNORE INTO stock VALUES(?,?,?)').run(x.id, s, x.qty ?? 10));
});
require('./make-catalogue.js')();   // régénère le catalogue de secours du site

const getOrder = ref => db.prepare('SELECT * FROM orders WHERE ref=?').get(ref);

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
  db.prepare(`INSERT INTO orders VALUES(@ref,@name,@phone,@city,@address,@method,@items,@subtotal,@shipping,@total,@status,@token,@created)`).run(o);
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
      o.status = 'paid';
      console.log('💰 PAYÉ', o.ref, o.total, 'FCFA —', o.name, o.phone);
    } else if (d.status === 'cancelled') { cancel(o.ref); o.status = 'cancelled'; }
  } catch (e) { console.error('confirm PayDunya :', e.message); }
  return o;
}

/* ---------- API publique ---------- */
const app = express();
app.use(express.json({ limit: '20kb' }));
app.use(express.urlencoded({ extended: true, limit: '50kb' }));

app.get('/api/products', (req, res) => {
  const st = db.prepare('SELECT pid,size,qty FROM stock ORDER BY rowid').all();
  res.json({
    ship: SHIP,
    products: db.prepare('SELECT * FROM products ORDER BY sort').all().map(p => ({
      id: p.id, n: p.n, p: p.p, c: p.c, tag: p.tag, pos: p.pos, grp: p.grp || p.id, color: p.color, hex: p.hex, hex2: p.hex2,
      imgs: p.imgs ? JSON.parse(p.imgs) : [p.img], d: p.d,
      s: st.filter(x => x.pid === p.id).map(x => ({ size: x.size, qty: x.qty }))
    }))
  });
});

app.post('/api/orders', async (req, res) => {
  try {
    const { customer: c = {}, items: raw = [], method } = req.body || {};
    const name = String(c.name || '').trim().slice(0, 80), address = String(c.address || '').trim().slice(0, 200);
    const phone = String(c.phone || '').replace(/[\s.\-]/g, ''), city = c.city === 'regions' ? 'regions' : 'dakar';
    if (!name || !address || !/^(\+?221)?7\d{8}$/.test(phone))
      return res.status(400).json({ error: 'Vérifie ton nom, ton numéro (ex : 77 000 00 00) et ton adresse.' });
    if (method === 'cod' && city !== 'dakar')
      return res.status(400).json({ error: 'Le paiement à la livraison est réservé à Dakar.' });

    const merged = new Map();
    for (const r of Array.isArray(raw) ? raw.slice(0, 30) : []) {
      const k = r.id + '|' + r.s, q = Math.min(10, Math.max(1, parseInt(r.q) || 1));
      merged.set(k, { id: String(r.id), s: String(r.s), q: (merged.get(k)?.q || 0) + q });
    }
    const list = [...merged.values()].map(i => {   // le prix vient TOUJOURS de la base, jamais du navigateur
      const p = db.prepare('SELECT n,p,color FROM products WHERE id=?').get(i.id);
      if (!p) throw new Error('Produit inconnu');
      return { ...i, n: p.color ? p.n + ' — ' + p.color : p.n, p: p.p };
    });
    if (!list.length) return res.status(400).json({ error: 'Ton panier est vide.' });

    const subtotal = list.reduce((a, i) => a + i.p * i.q, 0), shipping = SHIP[city], total = subtotal + shipping;
    const cod = method === 'cod';
    const o = {
      ref: 'SDL-' + crypto.randomBytes(3).toString('hex').toUpperCase(), name, phone, city, address,
      method: cod ? 'cod' : 'online', items: JSON.stringify(list), subtotal, shipping, total,
      status: cod ? 'cod_pending' : 'pending_payment', token: null, created: Date.now()
    };
    create(o, list);
    if (cod) { console.log('📦 Commande (livraison)', o.ref, total, 'FCFA'); return res.json({ ref: o.ref }); }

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
      res.status(502).json({ error: 'Le paiement en ligne est indisponible. Réessaie ou choisis le paiement à la livraison.' });
    }
  } catch (e) {
    if (String(e.message).startsWith('STOCK:')) return res.status(409).json({ error: 'Désolé, plus assez de stock pour ' + e.message.slice(6) + '.' });
    console.error(e); res.status(500).json({ error: 'Erreur serveur.' });
  }
});

/* PayDunya appelle cette adresse quand un paiement a lieu */
app.post('/api/paydunya/ipn', async (req, res) => {
  const b = req.body || {}, token = b.data?.invoice?.token || b.data?.token || b.token || req.query.token;
  if (token) await sync(db.prepare('SELECT * FROM orders WHERE token=?').get(String(token)));
  res.send('OK');
});

/* Page « merci » : statut de la commande (vérifie auprès de PayDunya si besoin) */
app.get('/api/orders/:ref', async (req, res) => {
  const o = await sync(getOrder(req.params.ref));
  if (!o) return res.status(404).json({ error: 'Commande introuvable' });
  res.json({ ref: o.ref, status: o.status, total: o.total, method: o.method });
});

/* ---------- Admin (mot de passe) ---------- */
const sha = s => crypto.createHash('sha256').update(String(s)).digest();
function auth(req, res, next) {
  if (!E.ADMIN_PASSWORD) return res.status(503).send('Définis ADMIN_PASSWORD dans .env');
  const pass = Buffer.from((req.headers.authorization || '').slice(6), 'base64').toString().split(':').slice(1).join(':');
  if (crypto.timingSafeEqual(sha(pass), sha(E.ADMIN_PASSWORD))) return next();
  res.set('WWW-Authenticate', 'Basic realm="Sondeeel admin"').status(401).send('Accès refusé');
}
app.get('/admin', auth, (req, res) => res.sendFile(path.join(__dirname, 'admin.html')));
app.get('/api/admin/data', auth, (req, res) => res.json({
  orders: db.prepare('SELECT * FROM orders ORDER BY created DESC LIMIT 200').all().map(o => ({ ...o, items: JSON.parse(o.items) })),
  stock: db.prepare('SELECT s.pid,p.n,p.color,s.size,s.qty FROM stock s JOIN products p ON p.id=s.pid ORDER BY p.sort,s.rowid').all()
}));
app.patch('/api/admin/orders/:ref', auth, (req, res) => {
  const st = req.body?.status;
  if (!['paid', 'cod_pending', 'preparing', 'shipped', 'delivered', 'cancelled'].includes(st)) return res.status(400).json({ error: 'Statut invalide' });
  if (!getOrder(req.params.ref)) return res.status(404).json({ error: 'Introuvable' });
  if (st === 'cancelled') cancel(req.params.ref); else db.prepare('UPDATE orders SET status=? WHERE ref=?').run(st, req.params.ref);
  res.json({ ok: true });
});
app.put('/api/admin/stock', auth, (req, res) => {
  const { pid, size, qty } = req.body || {}, q = parseInt(qty);
  if (!pid || !size || !(q >= 0)) return res.status(400).json({ error: 'Données invalides' });
  db.prepare('INSERT INTO stock VALUES(?,?,?) ON CONFLICT(pid,size) DO UPDATE SET qty=excluded.qty').run(pid, size, q);
  res.json({ ok: true });
});

app.use(express.static(path.join(__dirname, 'public')));

/* Commandes « en attente de paiement » abandonnées : au bout de 30 min, on annule et on remet en stock */
setInterval(async () => {
  const old = db.prepare("SELECT ref FROM orders WHERE status='pending_payment' AND created<?").all(Date.now() - 30 * 60e3);
  for (const { ref } of old) { const o = await sync(getOrder(ref)); if (o.status === 'pending_payment') cancel(ref); }
}, 5 * 60e3);

app.listen(PORT, () => console.log(`🕯️  Sondeeel → ${BASE}   (admin : ${BASE}/admin)   paiement : ${E.PAYDUNYA_MASTER_KEY ? E.PAYDUNYA_MODE || 'sandbox' : 'NON CONFIGURÉ'}`));
