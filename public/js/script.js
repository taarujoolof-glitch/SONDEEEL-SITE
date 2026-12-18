/* SONDEEEL — comportement du site (relié au serveur : stock, commande, paiement, réglages de l'admin) */
var $ = function (s) { return document.querySelector(s); };
var fmt = function (n) { return n.toLocaleString("fr-FR"); };
var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };

/* Réglages de secours (si le serveur n'est pas lancé). Les vrais viennent de /admin > Réglages */
var CFG = {
  whatsapp: "221000000000",       // ton numéro, format international sans +
  drop_date: "",                  // date du prochain drop (vide = « Très bientôt »)
  free_from: 0,
  pay: ["online", "cod"],
  collection: { name: "Collection 01", text: "Coupes oversize, noir profond, broderie bougie. Produites en série limitée à Dakar." }
};
var PAYL = {
  online: "Payer en ligne · Wave · Orange Money · Carte",
  wave: "Wave · envoi direct",
  om: "Orange Money · envoi direct",
  cod: "Payer à la livraison (Dakar)"
};

/* Liste de secours. Le vrai catalogue et le stock viennent du serveur (gérés dans /admin > Produits) */
var P = [
  { id: "tee-noir", n: "Tee Oversize Noir", p: 12000, c: "T-shirts", img: "tee-noir.jpg", tag: "BRODERIE CRÈME", s: ["S", "M", "L", "XL"], pos: "50% 30%" },
  { id: "tee-lin", n: "Tee en Lin Crème", p: 16000, c: "T-shirts", img: "tee-lin.jpg", tag: "EN LIN", s: ["S", "M", "L", "XL"], pos: "50% 50%" },
  { id: "hoodie-velours", n: "Hoodie Velours Vert", p: 28000, c: "Pulls", img: "hoodie-velours.jpg", tag: "VELOURS", s: ["S", "M", "L", "XL"], pos: "50% 40%" },
  { id: "casquette", n: "Casquette Noire", p: 8000, c: "Casquettes", img: "casquette.jpg", tag: "BRODÉE", s: ["Unique"], pos: "50% 45%" }
];
var SHIP = { dakar: 2000, regions: 4000 };
function norm(a) {
  return a.map(function (x) {
    x.s = x.s.map(function (s) { return typeof s === "string" ? { size: s, qty: 99 } : s; });
    return x;
  });
}
P = norm(P);
function byId(id) { return P.filter(function (x) { return x.id === id; })[0]; }
function src(img) { return /^uploads\//.test(img) ? img : "images/" + img; }

var cart = [], favs = [], sz = {}, mode = "cart", isOpen = 0, cat = "all";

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

/* ===== Réglages venus de l'admin ===== */
function renderPay() {
  var cur = (document.querySelector("#pay input:checked") || {}).value;
  if (CFG.pay.indexOf(cur) < 0) cur = CFG.pay[0];
  $("#pay").innerHTML = CFG.pay.map(function (k) {
    return '<label data-m="' + k + '"><input type="radio" name="method" value="' + k + '"' + (k === cur ? " checked" : "") + "> " + PAYL[k] + "</label>";
  }).join("");
}
function applyCfg() {
  $("#tagr").innerHTML = esc(CFG.collection.name) + "<br>Édition limitée";
  $("#coltext").textContent = CFG.collection.text;
  var w = "https://wa.me/" + CFG.whatsapp;
  $("#wa-contact").href = w;
  $("#wa-drop").href = w + "?text=" + encodeURIComponent("Je veux être prévenu du drop Sondeeel");
  renderPay();
  tick();
}
function dropDate() { var d = CFG.drop_date ? new Date(CFG.drop_date) : null; return d && !isNaN(d) && d > new Date() ? d : null; }

/* ===== Catalogue ===== */
function pick(x) {   // taille choisie par défaut : une taille en stock (de préférence la 2e : M)
  var ok = x.s.filter(function (s) { return s.qty > 0; });
  if (!ok.length) return null;
  return (ok.length > 1 ? ok[1] : ok[0]).size;
}
function renderFilters() {
  var cats = [];
  P.forEach(function (x) { if (cats.indexOf(x.c) < 0) cats.push(x.c); });
  if (cat !== "all" && cats.indexOf(cat) < 0) cat = "all";
  $("#filters").innerHTML = cats.length < 2 ? "" :
    ['<button data-cat="all" class="' + (cat === "all" ? "on" : "") + '">Tout</button>'].concat(cats.map(function (c) {
      return '<button data-cat="' + esc(c) + '" class="' + (cat === c ? "on" : "") + '">' + esc(c) + "</button>";
    })).join("");
}
function renderGrid() {
  var g = $("#grid");
  g.innerHTML = "";
  if (!P.length) g.innerHTML = '<p style="color:var(--mut)">Les nouvelles pièces arrivent très bientôt.</p>';
  P.forEach(function (x) {
    if (cat !== "all" && x.c !== cat) return;
    var cur = x.s.filter(function (s) { return s.size === sz[x.id] && s.qty > 0; });
    if (!cur.length) sz[x.id] = pick(x);
    var fav = favs.indexOf(x.id) > -1, out = !sz[x.id];
    var d = document.createElement("div");
    d.className = "card";
    d.innerHTML =
      '<div class="ph">' +
        '<button class="hrt' + (fav ? ' on' : '') + '" data-f="' + esc(x.id) + '" aria-label="Favori">' + (fav ? '♥' : '♡') + '</button>' +
        '<small>' + (out ? 'ÉPUISÉ' : esc(x.tag || "")) + '</small>' +
        '<img src="' + esc(src(x.img)) + '" alt="' + esc(x.n) + '" loading="lazy" style="object-position:' + esc(x.pos) + '">' +
      '</div>' +
      '<div class="meta">' +
        '<div class="t"><h3 class="serif">' + esc(x.n) + '</h3><span>' + fmt(x.p) + ' F</span></div>' +
        '<div class="chips">' + x.s.map(function (s) {
          return '<button data-i="' + esc(x.id) + '" data-s="' + esc(s.size) + '" class="' + (s.size === sz[x.id] ? 'on' : '') + (s.qty < 1 ? ' out' : '') + '"' + (s.qty < 1 ? ' disabled' : '') + '>' + esc(s.size) + '</button>';
        }).join("") + '</div>' +
        '<button class="add" data-a="' + esc(x.id) + '"' + (out ? ' disabled' : '') + '>' + (out ? 'Épuisé' : 'Ajouter au panier') + '</button>' +
      '</div>';
    d.addEventListener("mousemove", function (e) {
      var r = d.getBoundingClientRect();
      d.style.setProperty("--cx", e.clientX - r.left + "px");
      d.style.setProperty("--cy", e.clientY - r.top + "px");
    });
    g.appendChild(d);
  });
}
renderFilters(); renderGrid(); renderPay();

/* Catalogue, stock et réglages réels, depuis le serveur */
function load() {
  return fetch("/api/products").then(function (r) { return r.ok ? r.json() : Promise.reject(); }).then(function (d) {
    P = norm(d.products); SHIP = d.ship;
    CFG = { whatsapp: d.whatsapp || CFG.whatsapp, drop_date: d.drop_date, free_from: d.free_from || 0, pay: d.pay, collection: d.collection };
    cart = cart.filter(function (c) { return byId(c.id); });
    favs = favs.filter(function (id) { return byId(id); });
    applyCfg(); renderFilters(); renderGrid(); draw();
  }).catch(function () {});
}

$("#filters").addEventListener("click", function (e) {
  var c = e.target.dataset.cat;
  if (c === undefined) return;
  cat = c;
  [].forEach.call(this.children, function (b) { b.classList.toggle("on", b === e.target); });
  renderGrid();
});

$("#grid").addEventListener("click", function (e) {
  var t = e.target, f = t.closest("[data-f]");
  if (f) {
    var j = f.dataset.f, k = favs.indexOf(j);
    if (k < 0) favs.push(j); else favs.splice(k, 1);
    f.textContent = k < 0 ? "♥" : "♡";
    f.classList.toggle("on", k < 0);
    draw();
    return;
  }
  if (t.dataset.s) {
    sz[t.dataset.i] = t.dataset.s;
    [].forEach.call(t.parentNode.children, function (b) { b.classList.toggle("on", b === t); });
  }
  if (t.dataset.a) {
    var x = byId(t.dataset.a);
    if (!x || !sz[x.id]) return;
    cart.push({ id: x.id, n: x.n, s: sz[x.id], p: x.p });
    mode = "cart"; draw(); open(1);
  }
});

/* ===== Panier, favoris, commande ===== */
function totals() {
  var sub = cart.reduce(function (a, b) { return a + b.p; }, 0);
  var free = CFG.free_from > 0 && sub >= CFG.free_from;
  var ship = cart.length && !free ? SHIP[$("#co").elements.ville.value] : 0;
  return { sub: sub, ship: ship, total: sub + ship, free: free };
}
function mark() {
  $("#bcart").classList.toggle("on", !!isOpen && mode === "cart");
  $("#bfav").classList.toggle("on", !!isOpen && mode === "fav");
}
function draw() {
  var c = mode === "cart", f = $("#co").elements;
  var favP = favs.map(byId).filter(Boolean);
  $("#bc").textContent = cart.length; $("#bc").hidden = !cart.length;
  $("#bf").textContent = favP.length; $("#bf").hidden = !favP.length;
  $("#dt").textContent = c ? "Votre panier" : "Vos favoris";
  $("#co").style.display = $("#wa").style.display = (c && cart.length) ? "" : "none";
  if (c) {
    $("#it").innerHTML = cart.length
      ? cart.map(function (x, n) { return '<div class="li"><span>' + esc(x.n) + ' — ' + esc(x.s) + '</span><span>' + fmt(x.p) + ' F <button class="mb" data-rm="' + n + '" aria-label="Retirer">✕</button></span></div>'; }).join("")
      : '<p style="color:var(--mut)">Votre panier est vide.</p>';
    var T = totals(), dakar = f.ville.value === "dakar";
    var cod = $("#pay label[data-m=cod]");
    if (cod) {
      cod.classList.toggle("off", !dakar);
      var sel = document.querySelector("#pay input:checked");
      if (!dakar && sel && sel.value === "cod") { var o = document.querySelector("#pay input:not([value=cod])"); if (o) o.checked = true; }
    }
    var m = (document.querySelector("#pay input:checked") || {}).value;
    var hint = CFG.free_from > 0 && cart.length && !T.free ? '<div><span>Livraison offerte dès ' + fmt(CFG.free_from) + ' F</span><span></span></div>' : "";
    $("#sum").innerHTML = '<div><span>Sous-total</span><span>' + fmt(T.sub) + ' F</span></div><div><span>Livraison</span><span>' + (cart.length && !T.ship ? "Offerte" : fmt(T.ship) + " F") + '</span></div>' + hint + '<div class="t"><span>Total</span><b>' + fmt(T.total) + ' FCFA</b></div>';
    $("#go").textContent = m === "cod" ? "Commander · payer à la livraison"
      : m === "wave" ? "Commander · payer par Wave"
      : m === "om" ? "Commander · payer par Orange Money"
      : "Payer " + fmt(T.total) + " FCFA";
    $("#go").disabled = !m;
    $("#wa").href = "https://wa.me/" + CFG.whatsapp + "?text=" + encodeURIComponent(
      "Bonjour Sondeeel, je commande : " + cart.map(function (x) { return x.n + " (" + x.s + ")"; }).join(", ") + ". Total " + T.total + " FCFA.");
  } else {
    $("#it").innerHTML = favP.length
      ? favP.map(function (x) { return '<div class="li"><span>' + esc(x.n) + '</span><button class="mb" data-ad="' + esc(x.id) + '">+ Panier</button></div>'; }).join("")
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
    var x = byId(d.ad), s = x && pick(x);
    if (s) { cart.push({ id: x.id, n: x.n, s: s, p: x.p }); mode = "cart"; draw(); }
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

/* ===== Compte à rebours du drop (remplacé par « Très bientôt » s'il n'y a pas de date à venir) ===== */
function tick() {
  var d = dropDate();
  if (!d) { $("#cd").innerHTML = "<div>Très bientôt</div>"; return; }
  var s = Math.max(0, (d - new Date()) / 1000 | 0);
  var v = [s / 86400 | 0, s % 86400 / 3600 | 0, s % 3600 / 60 | 0, s % 60], l = ["JOURS", "HEURES", "MIN", "SEC"];
  $("#cd").innerHTML = v.map(function (x, i) { return '<div>' + String(x).padStart(2, "0") + '<small>' + l[i] + '</small></div>'; }).join("");
}
applyCfg(); setInterval(tick, 1000);
load();
