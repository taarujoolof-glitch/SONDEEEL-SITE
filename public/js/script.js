/* SONDEEEL — comportement du site (relié au serveur : stock, commande, paiement) */
var $ = function (s) { return document.querySelector(s); };
var fmt = function (n) { return n.toLocaleString("fr-FR"); };
var WHATSAPP = "221768812807";           // numéro principal, format international sans +
var WHATSAPP2 = "221784261794";          // second numéro
var DROP_DATE = "2026-11-21T18:00:00Z";  // date du prochain drop
var SHIP = { dakar: 2000, regions: 4000 };

/* ===== Catalogue =====
   Chaque coloris est un produit (une « variante ») ; les variantes d'un même modèle partagent le même `grp`.
   Le vrai catalogue et le stock viennent du serveur ; js/catalogue.js sert de secours si le serveur est éteint. */
function norm(a) {
  return a.map(function (x) {
    x.s = x.s.map(function (s) { return typeof s === "string" ? { size: s, qty: 99 } : s; });
    x.grp = x.grp || x.id;
    x.imgs = x.imgs && x.imgs.length ? x.imgs : [x.img];
    return x;
  });
}
var P = norm(window.CATALOGUE || []);
var cart = [], favs = [], sz = {}, gv = {}, gi = {}, mode = "cart", isOpen = 0, cat = "all";

function imgSrc(n) { return (window.IMG && window.IMG[n]) || "images/" + n; }
function label(x) { return x.n + (x.color ? " — " + x.color : ""); }
function groups() {
  var g = [], m = {};
  P.forEach(function (x) {
    if (!m[x.grp]) { m[x.grp] = { id: x.grp, v: [] }; g.push(m[x.grp]); }
    m[x.grp].v.push(x);
  });
  return g;
}
function byGrp(id) { return groups().filter(function (g) { return g.id === id; })[0]; }
function curVar(g) { return g.v[gv[g.id] || 0] || g.v[0]; }
function pick(x) {   // taille choisie par défaut : une taille en stock (de préférence la 2e : M)
  var ok = x.s.filter(function (s) { return s.qty > 0; });
  if (!ok.length) return null;
  return (ok.length > 1 ? ok[1] : ok[0]).size;
}
function swatch(x) {
  return x.hex2 ? "linear-gradient(135deg,#" + x.hex + " 50%,#" + x.hex2 + " 50%)" : "#" + (x.hex || "888888");
}

/* ===== Accueil ===== */
$("#big").innerHTML = "SONDEEEL".split("").map(function (c, i) {
  return '<span style="animation-delay:' + (.15 + i * .07) + 's">' + c + '</span>';
}).join("");
$("#mq").innerHTML = Array(12).join('<span>Streetwear</span><i>✦</i><span>Dakar</span><i>✦</i><span>Édition limitée</span><i>✦</i>');
$(".hero").addEventListener("mousemove", function (e) {
  var r = this.getBoundingClientRect();
  this.style.setProperty("--mx", e.clientX - r.left + "px");
  this.style.setProperty("--my", e.clientY - r.top + "px");
});

/* ===== Cartes produits ===== */
function renderGrid() {
  var g = $("#grid");
  g.innerHTML = "";
  groups().forEach(function (gr) {
    if (cat !== "all" && gr.v[0].c !== cat) return;
    var x = curVar(gr), multi = gr.v.length > 1;
    var cur = x.s.filter(function (s) { return s.size === sz[x.id] && s.qty > 0; });
    if (!cur.length) sz[x.id] = pick(x);
    var im = Math.min(gi[x.id] || 0, x.imgs.length - 1);
    var fav = favs.indexOf(gr.id) > -1, out = !sz[x.id];
    var d = document.createElement("div");
    d.className = "card";
    d.innerHTML =
      '<div class="ph"' + (x.imgs.length > 1 ? ' data-multi="1"' : '') + '>' +
        '<button class="hrt' + (fav ? ' on' : '') + '" data-f="' + gr.id + '" aria-label="Favori">' + (fav ? '♥' : '♡') + '</button>' +
        '<small>' + (out ? 'ÉPUISÉ' : x.tag) + '</small>' +
        '<img src="' + imgSrc(x.imgs[im]) + '" alt="' + label(x) + '" loading="lazy" style="object-position:' + x.pos + '"' + (x.imgs.length > 1 ? ' data-nav="' + x.id + '"' : '') + '>' +
        (x.imgs.length > 1 ? '<div class="dots">' + x.imgs.map(function (_, k) {
          return '<button data-d="' + k + '" data-x="' + x.id + '" class="' + (k === im ? 'on' : '') + '" aria-label="Photo ' + (k + 1) + '"></button>';
        }).join("") + '</div>' : '') +
      '</div>' +
      '<div class="meta">' +
        '<div class="t"><h3 class="serif">' + x.n + '</h3><span>' + fmt(x.p) + ' F</span></div>' +
        (x.d ? '<p class="dsc">' + x.d + '</p>' : '') +
        (multi ? '<div class="sw" role="group" aria-label="Coloris">' + gr.v.map(function (v, k) {
          var sold = !v.s.some(function (s) { return s.qty > 0; });
          return '<button data-g="' + gr.id + '" data-v="' + k + '" class="' + (v === x ? 'on' : '') + (sold ? ' out' : '') + '" style="background:' + swatch(v) + '" title="' + v.color + '" aria-label="' + v.color + '"></button>';
        }).join("") + '</div><p class="cn">' + x.color + '</p>' : '') +
        '<div class="chips">' + x.s.map(function (s) {
          return '<button data-x="' + x.id + '" data-s="' + s.size + '" class="' + (s.size === sz[x.id] ? 'on' : '') + (s.qty < 1 ? ' out' : '') + '"' + (s.qty < 1 ? ' disabled' : '') + '>' + s.size + '</button>';
        }).join("") + '</div>' +
        '<button class="add" data-a="' + gr.id + '"' + (out ? ' disabled' : '') + '>' + (out ? 'Épuisé' : 'Ajouter au panier') + '</button>' +
      '</div>';
    d.addEventListener("mousemove", function (e) {
      var r = d.getBoundingClientRect();
      d.style.setProperty("--cx", e.clientX - r.left + "px");
      d.style.setProperty("--cy", e.clientY - r.top + "px");
    });
    g.appendChild(d);
  });
}
renderGrid();

/* Catalogue et stock réels, depuis le serveur */
function load() {
  return fetch("/api/products").then(function (r) { return r.ok ? r.json() : Promise.reject(); }).then(function (d) {
    P = norm(d.products); SHIP = d.ship;
    cart = cart.filter(function (c) { return P.some(function (x) { return x.id === c.id; }); });
    renderGrid(); draw();
  }).catch(function () {});
}
load();

$("#filters").addEventListener("click", function (e) {
  var c = e.target.dataset.cat;
  if (!c) return;
  cat = c;
  [].forEach.call(this.children, function (b) { b.classList.toggle("on", b === e.target); });
  renderGrid();
});

$("#grid").addEventListener("click", function (e) {
  var t = e.target, el;
  if ((el = t.closest("[data-f]"))) {              // favori
    var id = el.dataset.f, k = favs.indexOf(id);
    if (k < 0) favs.push(id); else favs.splice(k, 1);
    el.textContent = k < 0 ? "♥" : "♡";
    el.classList.toggle("on", k < 0);
    draw();
    return;
  }
  if ((el = t.closest("[data-v]"))) { gv[el.dataset.g] = +el.dataset.v; renderGrid(); return; }   // coloris
  if ((el = t.closest("[data-d]"))) { gi[el.dataset.x] = +el.dataset.d; renderGrid(); return; }   // point de galerie
  if ((el = t.closest("[data-nav]"))) {                                                            // photo suivante
    var x = P.filter(function (v) { return v.id === el.dataset.nav; })[0];
    gi[x.id] = ((gi[x.id] || 0) + 1) % x.imgs.length; renderGrid(); return;
  }
  if (t.dataset.s) {                                                                               // taille
    sz[t.dataset.x] = t.dataset.s;
    [].forEach.call(t.parentNode.children, function (b) { b.classList.toggle("on", b === t); });
    return;
  }
  if (t.dataset.a) {                                                                               // ajouter
    var v = curVar(byGrp(t.dataset.a));
    if (!sz[v.id]) return;
    cart.push({ id: v.id, n: label(v), s: sz[v.id], p: v.p });
    mode = "cart"; draw(); open(1);
  }
});

/* ===== Panier, favoris, commande ===== */
function totals() {
  var sub = cart.reduce(function (a, b) { return a + b.p; }, 0);
  var ship = cart.length ? SHIP[$("#co").elements.ville.value] : 0;
  return { sub: sub, ship: ship, total: sub + ship };
}
function mark() {
  $("#bcart").classList.toggle("on", !!isOpen && mode === "cart");
  $("#bfav").classList.toggle("on", !!isOpen && mode === "fav");
}
function draw() {
  var c = mode === "cart", f = $("#co").elements;
  $("#bc").textContent = cart.length; $("#bc").hidden = !cart.length;
  $("#bf").textContent = favs.length; $("#bf").hidden = !favs.length;
  $("#dt").textContent = c ? "Votre panier" : "Vos favoris";
  $("#co").style.display = $("#wa").style.display = (c && cart.length) ? "" : "none";
  if (c) {
    $("#it").innerHTML = cart.length
      ? cart.map(function (x, n) { return '<div class="li"><span>' + x.n + ' — ' + x.s + '</span><span>' + fmt(x.p) + ' F <button class="mb" data-rm="' + n + '" aria-label="Retirer">✕</button></span></div>'; }).join("")
      : '<p style="color:var(--mut)">Votre panier est vide.</p>';
    var T = totals(), cod = f.method.value === "cod", dakar = f.ville.value === "dakar";
    $("#codlabel").classList.toggle("off", !dakar);
    if (!dakar && cod) { f.method.value = "online"; cod = false; }
    $("#sum").innerHTML = '<div><span>Sous-total</span><span>' + fmt(T.sub) + ' F</span></div><div><span>Livraison</span><span>' + fmt(T.ship) + ' F</span></div><div class="t"><span>Total</span><b>' + fmt(T.total) + ' FCFA</b></div>';
    $("#go").textContent = cod ? "Commander · payer à la livraison" : "Payer " + fmt(T.total) + " FCFA";
    $("#wa").href = "https://wa.me/" + WHATSAPP + "?text=" + encodeURIComponent(
      "Bonjour Sondeeel, je commande : " + cart.map(function (x) { return x.n + " (" + x.s + ")"; }).join(", ") + ". Total " + T.total + " FCFA.");
  } else {
    $("#it").innerHTML = favs.length
      ? favs.map(function (id) { var g = byGrp(id); return g ? '<div class="li"><span>' + g.v[0].n + '</span><button class="mb" data-ad="' + id + '">+ Panier</button></div>' : ''; }).join("")
      : '<p style="color:var(--mut)">Aucun favori. Touchez ♡ sur un produit.</p>';
  }
  mark();
}
function open(v) {
  isOpen = v;
  $("#dr").classList.toggle("on", v);
  $("#veil").classList.toggle("on", v);
  mark();
}
function msg(t) { $("#msg").textContent = t || ""; }

$("#it").addEventListener("click", function (e) {
  var d = e.target.dataset;
  if (d.rm !== undefined) { cart.splice(+d.rm, 1); draw(); }
  if (d.ad !== undefined) {
    var g = byGrp(d.ad), v = curVar(g), s = pick(v);
    if (s) { cart.push({ id: v.id, n: label(v), s: s, p: v.p }); mode = "cart"; draw(); }
  }
});
$("#co").addEventListener("change", draw);
$("#bcart").onclick = function () { mode = "cart"; draw(); open(1); };
$("#bfav").onclick = function () { mode = "fav"; draw(); open(1); };
$("#veil").onclick = $("#x").onclick = function () { open(0); };

$("#co").addEventListener("submit", function (e) {
  e.preventDefault();
  if (!cart.length) return msg("Votre panier est vide.");
  var f = this.elements, b = $("#go");
  b.disabled = true; msg("Un instant…");
  fetch("/api/orders", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      customer: { name: f.nom.value, phone: f.tel.value, city: f.ville.value, address: f.adresse.value },
      method: f.method.value,
      items: cart.map(function (c) { return { id: c.id, s: c.s, q: 1 }; })
    })
  }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
    .then(function (x) {
      if (!x.ok) throw new Error(x.d.error || "Erreur, réessayez.");
      if (x.d.payment_url) { location.href = x.d.payment_url; return; }   // → page de paiement Wave / Orange Money / carte
      cart = []; location.href = "merci.html?ref=" + x.d.ref;
    })
    .catch(function (err) {
      msg(err instanceof TypeError ? "Serveur injoignable. Vous pouvez commander par WhatsApp ci-dessous." : err.message);
      b.disabled = false; load();   // recharge le stock au cas où
    });
});
draw();

if (/annule=/.test(location.search)) { open(1); msg("Paiement annulé. Votre commande n'a pas été débitée."); }

/* ===== Navigation : onglet actif selon le scroll ===== */
function spy() {
  var c = $("#collection").getBoundingClientRect();
  var k = (c.top < innerHeight * .5 && c.bottom > innerHeight * .3) ? "collection" : "top";
  document.querySelectorAll("[data-sp]").forEach(function (a) { a.classList.toggle("on", a.dataset.sp === k); });
}
addEventListener("scroll", spy, { passive: true }); spy();

/* ===== Histoire : le texte s'allume mot par mot ===== */
$("#st").innerHTML = $("#st").textContent.split(" ").map(function (w) { return '<span class="w">' + w + '</span>'; }).join(" ");
var W = document.querySelectorAll(".w");
function sc() {
  var r = $("#st").getBoundingClientRect(), h = innerHeight;
  var p = Math.min(1, Math.max(0, (h * .85 - r.top) / (r.height + h * .3)));
  W.forEach(function (w, i) { w.classList.toggle("on", i / W.length < p); });
}
addEventListener("scroll", sc, { passive: true }); sc();

/* ===== Apparition au scroll ===== */
var io = new IntersectionObserver(function (es) {
  es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } });
}, { threshold: .15 });
document.querySelectorAll(".rev").forEach(function (e) { io.observe(e); });

/* ===== Compte à rebours du drop ===== */
function tick() {
  var s = Math.max(0, (new Date(DROP_DATE) - new Date()) / 1000 | 0);
  var v = [s / 86400 | 0, s % 86400 / 3600 | 0, s % 3600 / 60 | 0, s % 60], l = ["JOURS", "HEURES", "MIN", "SEC"];
  $("#cd").innerHTML = v.map(function (x, i) { return '<div>' + String(x).padStart(2, "0") + '<small>' + l[i] + '</small></div>'; }).join("");
}
tick(); setInterval(tick, 1000);
