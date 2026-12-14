/* Génère public/js/catalogue.js (catalogue de secours) depuis data/products.json */
const fs = require('fs'), path = require('path');
module.exports = function () {
  const src = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'products.json')));
  const out = src.map(x => ({ id: x.id, n: x.n, p: x.price, c: x.c, tag: x.tag || '', pos: x.pos || '50% 50%', s: x.sizes,
    grp: x.grp || x.id, color: x.color || null, hex: x.hex || null, hex2: x.hex2 || null, imgs: x.imgs || [x.img], d: x.d || null }));
  fs.writeFileSync(path.join(__dirname, 'public', 'js', 'catalogue.js'),
    '/* Catalogue de secours, généré depuis data/products.json */\nwindow.CATALOGUE = ' + JSON.stringify(out, null, 1) + ';\n');
};
if (require.main === module) module.exports();
